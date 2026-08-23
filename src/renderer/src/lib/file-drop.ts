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
 *
 * What this file decides is *where the files are*. Where they are going, and
 * whether that is agreed to, belongs to send-files.ts and the confirmation
 * panel; what actually happens on the wire belongs to delivery.ts.
 */

import type { DragStaging } from '../../../shared/ipc.js'
import { LOCAL_CONNECTION_ID } from '../../../shared/types.js'
import { sendToSession, sourceFromPaths } from './send-files.js'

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
  staged: DragStaging | null
  startedAt: number
}

/** After this long a record is assumed to belong to a drag that ended. */
const DRAG_MEMORY = 120_000

let inFlight: RemoteDrag | null = null

export function beginRemoteDrag(connectionId: string, remotePaths: string[]): void {
  inFlight = { connectionId, remotePaths, staged: null, startedAt: Date.now() }
}

/**
 * Called once the local copies exist, before the native drag starts.
 *
 * Where they landed is kept along with what they are: a drag that comes back
 * into the window and is dropped on a terminal on *another* machine should send
 * the copies that have already been downloaded, not fetch the originals a
 * second time.
 */
export function noteStagedFiles(staged: DragStaging): void {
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
  const staged = drag.staged?.localPaths ?? []
  if (staged.length === 0 || localPaths.length === 0) return false
  return localPaths.every((path) => staged.includes(path))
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
 * Drop files onto a terminal.
 *
 * Nothing happens here beyond working out which machine the files are actually
 * on. That is the one thing a drop knows and a menu does not: a drag can be
 * carrying MOTERM's own temporary copies of files that never left a server, in
 * which case the originals are what should be copied and the copies should be
 * forgotten about.
 *
 * From there it is an ordinary send, confirmed like any other, and it still
 * finishes as a `cp` or `mv` typed into that shell.
 */
export async function dropOntoTerminal(sessionId: string, localPaths: string[]): Promise<void> {
  const drag = remoteDragInFlight()
  endRemoteDrag()

  // Our own staged copies came back into the window: the originals are still on
  // the machine they were dragged from, so that is the source, and a drop onto
  // one of its own terminals costs nothing at all. Onto any other machine, the
  // copies already downloaded are the ones that go — never a second download.
  if (drag && drag.staged && isOwnStagedDrop(drag, localPaths)) {
    const staged = drag.staged
    await sendToSession(
      sourceFromPaths(drag.connectionId, drag.remotePaths, {
        staging: Promise.resolve(staged)
      }),
      sessionId
    )
    return
  }

  if (localPaths.length === 0) return
  await sendToSession(
    sourceFromPaths(LOCAL_CONNECTION_ID, localPaths, { label: 'this Mac' }),
    sessionId
  )
}
