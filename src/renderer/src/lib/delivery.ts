/**
 * Putting files in a terminal's folder.
 *
 * Every route into this — a drop on a pane, a drop on a tab, a choice in the
 * "Send to…" menu — ends in `performDelivery`, and `performDelivery` ends in a
 * real `cp` or `mv` typed into the shell that was chosen. That has not changed
 * and is not negotiable: the shell is the only thing that knows which folder it
 * is in, and the command stays in the scrollback afterwards, so nothing moves
 * on a machine without a line saying so.
 *
 * What is new is that the command is now the *last* step of a plan that was
 * shown to the user first, rather than the immediate consequence of letting go
 * of a mouse button.
 *
 * The routes, unchanged:
 *
 *   same machine        one line typed into the shell; nothing travels at all
 *   Finder → a server   uploaded to a staging folder, then moved into place
 *   a server → this Mac downloaded once, then moved into place
 *   server → server     downloaded once, uploaded once — never twice
 */

import type { DragStaging } from '../../../shared/ipc.js'
import { basename, displayName } from '../../../shared/names.js'
import { LOCAL_CONNECTION_ID, isLocalConnection } from '../../../shared/types.js'
import {
  copyFilesCommand,
  moveFilesCommand,
  moveFromStagingCommand,
  normalizeRemotePath
} from './remote-path.js'
import type { SendTarget } from './send-targets.js'
import { stringToBase64 } from './terminal-bus.js'

/** Where uploads are parked on the server on their way into a shell's folder. */
const REMOTE_STAGING_ROOT = '/tmp'

export type DeliveryAction = 'copy' | 'move'

/**
 * The folder files are going into.
 *
 * `shell` is not "we could not work out a folder" — it is a destination in its
 * own right, the one that says "wherever I am working", and the only one that
 * is still right if the shell moves between the drop and the command landing.
 * It is written as `.` and resolved by the shell.
 */
export type Destination =
  | { kind: 'shell' }
  | { kind: 'folder'; path: string }

export const SHELL_DESTINATION: Destination = { kind: 'shell' }

/** The folder as a shell command wants it: a path, or null for `.`. */
export function destinationPath(destination: Destination): string | null {
  return destination.kind === 'folder' ? destination.path : null
}

/** Where the files being sent are now. */
export interface DeliverySource {
  /** The machine holding the originals; the local id for Finder and this Mac. */
  connectionId: string
  /** Absolute paths on that machine. */
  paths: string[]
  /** What to call it in the confirmation panel. */
  label: string
  /** The folder the files are in now, when they came from one MOTERM knows. */
  folder?: string | null
  /**
   * The terminal the files came from, when they came from one.
   *
   * Its own tab is never offered as somewhere to send them: a file already in
   * that folder has nowhere to go, and offering it invites a `cp` of a file
   * onto itself.
   */
  sessionId?: string | null
  /**
   * A download that is already running for these files.
   *
   * A drag out of the file panel starts staging the moment it begins, so that a
   * drop onto Finder is instant. If that same drag ends on a terminal on
   * another machine, the download that is already in flight is the one that is
   * used — the files are never fetched twice.
   */
  staging?: Promise<DragStaging> | null
}

/** One transfer, fully decided, waiting only to be agreed to. */
export interface DeliveryPlan {
  id: string
  /** The names being sent, already safe to print. */
  files: string[]
  source: DeliverySource
  target: SendTarget
  destination: Destination
  action: DeliveryAction
  /** True when the bytes have to go over a link to get there. */
  crossesNetwork: boolean
}

/** Does getting these files to that terminal mean sending them anywhere? */
export function crossesNetwork(source: DeliverySource, target: SendTarget): boolean {
  return source.connectionId !== target.connectionId
}

/**
 * Why Move is not on offer for this plan, or null when it is.
 *
 * A move across machines is a copy followed by a delete on the far side, and
 * the far side is where the originals are. MOTERM will not delete somebody's
 * files as the second half of a drag: the panel says so and offers Copy, which
 * leaves the originals exactly where they were.
 */
export function moveRefusedReason(plan: DeliveryPlan): string | null {
  if (!plan.crossesNetwork) return null
  return `Moving would mean deleting the originals on ${plan.source.label} once the copy arrived. Copy them instead, and remove them yourself when you are sure.`
}

export function planFiles(paths: string[]): string[] {
  return paths.map((path) => displayName(basename(path)))
}

let counter = 0

export function newPlanId(): string {
  counter += 1
  return `plan-${counter}`
}

/** What a copy is doing at this moment, for the queue to show. */
export type DeliveryPhase = 'preparing' | 'sending' | 'finishing'

/**
 * The handle a running copy is given.
 *
 * It reports what it is doing and asks, at every point where stopping is still
 * clean, whether it should. Nothing here polls or interrupts: a copy is a short
 * series of steps, and the gaps between them are where it can be stopped
 * without leaving half a file somewhere.
 */
export interface DeliveryControl {
  /** Ties every file of this copy together, for the queue and for cancelling. */
  jobId: string
  cancelled: () => boolean
  phase: (phase: DeliveryPhase) => void
}

export interface DeliveryResult {
  /** True when it stopped early because it was asked to. */
  cancelled: boolean
}

/**
 * Carry out a plan.
 *
 * Throws on failure, so the caller decides how it is reported.
 *
 * Cancelling is honoured between steps, and what has already happened is undone
 * where it can be: files that were uploaded sit in a staging folder until the
 * very last moment, so stopping means taking that folder away and never typing
 * the command. From where the user is sitting the copy did not happen — no file
 * appears anywhere, and nothing is left behind on either machine.
 */
export async function performDelivery(
  plan: DeliveryPlan,
  control: DeliveryControl
): Promise<DeliveryResult> {
  const { source, target, action } = plan
  if (source.paths.length === 0) return { cancelled: false }
  if (control.cancelled()) return { cancelled: true }

  const into = destinationPath(plan.destination)

  // Both ends on one machine: nothing travels, and the whole transfer is the
  // one line the shell is about to run.
  if (source.connectionId === target.connectionId) {
    control.phase('finishing')
    const command =
      action === 'move'
        ? moveFilesCommand(source.paths, into)
        : copyFilesCommand(source.paths, into)
    await write(target.sessionId, command)
    return { cancelled: false }
  }

  if (action === 'move') {
    // The panel does not offer this, so reaching it means something built a
    // plan by hand. Refuse rather than delete anything.
    throw new Error(moveRefusedReason(plan) ?? 'That move is not possible.')
  }

  // Everything else needs the files on this Mac first. They are already here
  // if that is where they came from; otherwise they are downloaded once.
  control.phase('preparing')
  const local = await localCopiesOf(source, control.jobId)

  if (control.cancelled()) {
    await discard(LOCAL_CONNECTION_ID, local.stagingDir)
    return { cancelled: true }
  }

  if (isLocalConnection(target.connectionId)) {
    // Landing on this Mac. Copies MOTERM made for the journey are moved into
    // place and the staging folder goes with them; the user's own files are
    // copied, because moving them would take them out of Finder.
    control.phase('finishing')
    const command = local.stagingDir
      ? moveFromStagingCommand(local.localPaths, local.stagingDir, into)
      : copyFilesCommand(local.localPaths, into)
    await write(target.sessionId, command)
    return { cancelled: false }
  }

  // Onto a server: uploaded once into a staging folder, then moved into place.
  control.phase('sending')
  const stagingDir = normalizeRemotePath(`${REMOTE_STAGING_ROOT}/moterm-drop-${randomTag()}`)
  await window.moterm.sftp.mkdir(target.connectionId, stagingDir)
  await window.moterm.sftp.upload(
    target.connectionId,
    local.localPaths,
    stagingDir,
    control.jobId
  )

  /*
   * The last chance to stop, and the reason the staging folder exists at all:
   * up to here nothing has appeared anywhere the user was looking. Taking the
   * folder away undoes the whole copy, however many bytes went over the link.
   */
  if (control.cancelled()) {
    await discard(target.connectionId, stagingDir)
    await discard(LOCAL_CONNECTION_ID, local.stagingDir)
    return { cancelled: true }
  }

  control.phase('finishing')
  const uploaded = local.localPaths.map((path) =>
    normalizeRemotePath(`${stagingDir}/${basename(path)}`)
  )
  await write(target.sessionId, moveFromStagingCommand(uploaded, stagingDir, into))
  return { cancelled: false }
}

/**
 * Take a staging folder away, and say nothing if it is already gone.
 *
 * This runs when a copy has been stopped, which is not a moment to fail loudly
 * about a temporary folder: the thing the user asked for — that nothing be
 * copied — has already happened.
 */
async function discard(connectionId: string, dir: string): Promise<void> {
  if (!dir) return
  try {
    await window.moterm.sftp.remove(connectionId, dir, true)
  } catch {
    // A folder under /tmp that could not be removed is the operating system's
    // problem now, not the user's.
  }
}

/** The files on this Mac, downloading them first if they are not here yet. */
async function localCopiesOf(source: DeliverySource, jobId: string): Promise<DragStaging> {
  if (isLocalConnection(source.connectionId)) {
    return { stagingDir: '', localPaths: source.paths }
  }
  // A download that is already running for exactly these files is the one that
  // is used: this is what keeps a server-to-server send to one download.
  if (source.staging) return source.staging
  return window.moterm.shell.stageForDrag(source.connectionId, source.paths, jobId)
}

function write(sessionId: string, command: string): Promise<void> {
  return window.moterm.ssh.write(sessionId, stringToBase64(command))
}

/** Short, unique, and made only of characters a shell never looks twice at. */
function randomTag(): string {
  return crypto.randomUUID().slice(0, 8)
}
