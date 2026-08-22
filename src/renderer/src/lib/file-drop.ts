/**
 * Dragging files between the file panel, the terminals, and Finder.
 *
 * Four journeys, one set of rules:
 *
 *   panel → Finder      the files are downloaded to a temporary folder and
 *                       handed to the OS as a real drag
 *   Finder → panel      uploaded into the folder the panel is showing
 *   panel → terminal    copied *on the server*, into whatever folder that
 *                       terminal is in — nothing travels over the wire twice
 *   Finder → terminal   uploaded to a staging folder, then moved into place
 *
 * The third one is why a drag to Finder is staged before it starts rather than
 * in one step: a drop that lands back inside MOTERM can then tell its own
 * staged copies from a genuine drag out of Finder, and copy the originals that
 * are already on the server instead of sending the copies back up.
 */

import { isLocalConnection } from '../../../shared/types.js'
import { useSessions } from '../state/sessions.js'
import {
  basenameOf,
  copyIntoCwdCommand,
  moveIntoCwdCommand,
  normalizeRemotePath
} from './remote-path.js'
import { stringToBase64 } from './terminal-bus.js'

/** Where uploads are parked on the server on their way into a shell's folder. */
const REMOTE_STAGING_ROOT = '/tmp'

/**
 * A drag out of the file panel that has not been dropped yet.
 *
 * A native drag gives nothing back when it ends outside the window, so this is
 * also allowed to go stale on its own rather than waiting to be cleared.
 */
interface RemoteDrag {
  connectionId: string
  remotePaths: string[]
  /** Local copies the drag is carrying; empty until staging finishes. */
  staged: string[]
  startedAt: number
}

/** After this long a record is assumed to belong to a drag that ended. */
const DRAG_MEMORY = 120_000

let inFlight: RemoteDrag | null = null

export function beginRemoteDrag(connectionId: string, remotePaths: string[]): void {
  inFlight = { connectionId, remotePaths, staged: [], startedAt: Date.now() }
}

/** Called once the local copies exist, before the native drag starts. */
export function noteStagedFiles(staged: string[]): void {
  if (inFlight) inFlight.staged = staged
}

export function endRemoteDrag(): void {
  inFlight = null
}

/** The live drag out of the panel, if there is one and it is still fresh. */
export function remoteDragInFlight(): RemoteDrag | null {
  if (!inFlight) return null
  if (Date.now() - inFlight.startedAt > DRAG_MEMORY) inFlight = null
  return inFlight
}

/** Where the files in a drop live on this Mac. */
export function localPathsFrom(transfer: DataTransfer): string[] {
  return [...transfer.files].map((file) => window.motermFiles.pathFor(file)).filter(Boolean)
}

/**
 * True when a drop is carrying exactly the files MOTERM staged for the drag
 * that is still in flight — which means it started in the file panel and came
 * back into the window instead of going to Finder.
 */
function isOwnStagedDrop(drag: RemoteDrag, localPaths: string[]): boolean {
  if (drag.staged.length === 0 || localPaths.length === 0) return false
  return localPaths.every((path) => drag.staged.includes(path))
}

/**
 * True when this drop is MOTERM's own drag, out of the given server's panel.
 * The originals are already on that server, so there is nothing to upload.
 */
export function isOwnDropFrom(connectionId: string, localPaths: string[]): boolean {
  const drag = remoteDragInFlight()
  return drag !== null && drag.connectionId === connectionId && isOwnStagedDrop(drag, localPaths)
}

/** Does this drag carry files at all? Used to light up a drop target. */
export function carriesFiles(transfer: DataTransfer | null): boolean {
  if (!transfer) return false
  if (remoteDragInFlight()) return true
  return [...transfer.items].some((item) => item.kind === 'file')
}

/**
 * Move files that were staged on this Mac into a terminal's folder, taking the
 * staging folder away after them. Used when a drag crosses machines.
 */
export async function moveIntoTerminal(
  sessionId: string,
  paths: string[],
  stagingDir: string
): Promise<void> {
  if (paths.length === 0) return
  await write(sessionId, moveIntoCwdCommand(paths, stagingDir))
}

/**
 * Copy files that are already on a server into the folder one of its own
 * terminals is sitting in.
 *
 * Nothing travels: both ends of the copy are on the same machine, so this is
 * one line typed into the shell and no bytes over the link at all. It is what
 * a drag from the panel onto a terminal on the same server comes down to.
 */
export async function copyRemoteIntoTerminal(
  sessionId: string,
  remotePaths: string[]
): Promise<void> {
  if (remotePaths.length === 0) return
  await write(sessionId, copyIntoCwdCommand(remotePaths))
}

/**
 * Drop files onto a terminal: they end up in the folder that terminal is in.
 *
 * The last step is always a command typed into the shell, because the shell is
 * the only thing that knows where it is — there is no way to ask a live
 * interactive session what it has been `cd`-ed to. That is the same bargain the
 * "cd to…" button makes, and the command stays in the scrollback afterwards,
 * which is the point: nothing moves on the server without a line saying so.
 */
export async function dropOntoTerminal(sessionId: string, localPaths: string[]): Promise<void> {
  const session = useSessions.getState().sessions.find((s) => s.id === sessionId)
  if (!session) return

  const drag = remoteDragInFlight()
  endRemoteDrag()

  try {
    // Same server, and these are our own staged copies: the originals are
    // already there, so the server copies them to itself and nothing has to
    // travel over the network a second time.
    if (drag && drag.connectionId === session.connectionId && isOwnStagedDrop(drag, localPaths)) {
      await write(sessionId, copyIntoCwdCommand(drag.remotePaths))
      return
    }

    if (localPaths.length === 0) return

    // A shell on this Mac can reach these files itself: they are already here,
    // wherever they came from, so there is nothing to send anywhere.
    if (isLocalConnection(session.connectionId)) {
      await write(sessionId, copyIntoCwdCommand(localPaths))
      return
    }

    // Everything else — files from Finder, or files dragged from a different
    // server — has to be uploaded before the shell can put them anywhere.
    const stagingDir = normalizeRemotePath(`${REMOTE_STAGING_ROOT}/moterm-drop-${randomTag()}`)
    await window.moterm.sftp.mkdir(session.connectionId, stagingDir)
    await window.moterm.sftp.upload(session.connectionId, localPaths, stagingDir)

    const staged = localPaths.map((path) =>
      normalizeRemotePath(`${stagingDir}/${basenameOf(path)}`)
    )
    await write(sessionId, moveIntoCwdCommand(staged, stagingDir))
  } catch (err) {
    useSessions.setState({
      notice: {
        level: 'error',
        message: 'Could not put those files in that terminal',
        detail: err instanceof Error ? err.message : String(err)
      }
    })
  }
}

function write(sessionId: string, command: string): Promise<void> {
  return window.moterm.ssh.write(sessionId, stringToBase64(command))
}

/** Short, unique, and made only of characters a shell never looks twice at. */
function randomTag(): string {
  return crypto.randomUUID().slice(0, 8)
}
