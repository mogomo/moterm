/**
 * The one way files are sent to a terminal.
 *
 * A drop on a pane, a drop on a tab, a drag out of the file panel and a choice
 * in the "Send to…" menu all arrive here. Each of them names a source and a
 * destination; this turns that into a plan, and hands the plan to the
 * confirmation panel — which is the only thing that can start a transfer.
 *
 * Choosing a destination that is not open yet is part of the journey rather
 * than a special case: a saved session is connected to first, a terminal on
 * this Mac is opened first, and if either fails nothing at all is sent.
 */

import { LOCAL_CONNECTION_ID, isLocalConnection } from '../../../shared/types.js'
import { useDropConfirm } from '../state/drop-confirm.js'
import { useProfiles } from '../state/profiles.js'
import { useSessions } from '../state/sessions.js'
import { useShellState } from '../state/shell-state.js'
import {
  SHELL_DESTINATION,
  crossesNetwork,
  newPlanId,
  planFiles,
  type DeliveryPlan,
  type DeliverySource
} from './delivery.js'
import {
  buildSendMenu,
  targetFor,
  type SendChoice,
  type SendMenuSection,
  type SendTarget,
  type TargetSnapshot
} from './send-targets.js'

/** Everything the target list is worked out from, as it stands right now. */
export function targetSnapshot(): TargetSnapshot {
  return {
    sessions: useSessions.getState().sessions,
    connections: useSessions.getState().connections,
    profiles: useProfiles.getState().profiles,
    shells: useShellState.getState().shells
  }
}

/**
 * How long the menu waits for this Mac's shells to say where they are.
 *
 * A menu that has to open now is worth more than a folder name: past this the
 * list is built with whatever has come back, and a shell that has not answered
 * is shown as one whose folder is not reported — which is exactly what it is.
 */
const PROBE_GRACE = 400

/**
 * The menu, freshly built, with this Mac's shells asked where they are first.
 *
 * A shell on a server can only be taken at its word and most say nothing; a
 * shell here can be asked, and the asking costs a few tens of milliseconds. So
 * it is asked, briefly, and the answer names the folder in the menu.
 */
export async function sendMenuSections(
  excludeSessionId: string | null
): Promise<SendMenuSection[]> {
  const locals = useSessions
    .getState()
    .sessions.filter((s) => isLocalConnection(s.connectionId))
    .map((s) => s.id)

  await Promise.race([
    useShellState.getState().probeAll(locals),
    new Promise((resolve) => setTimeout(resolve, PROBE_GRACE))
  ])

  // Taken *after* the wait, so it holds whatever came back.
  return buildSendMenu(targetSnapshot(), { excludeSessionId })
}

/** What a machine is called, for the "from" line of the confirmation panel. */
export function machineLabelFor(connectionId: string): string {
  if (isLocalConnection(connectionId)) return 'this Mac'
  const snapshot = targetSnapshot()
  const session = snapshot.sessions.find((s) => s.connectionId === connectionId)
  if (!session) return 'the server it came from'
  const profile = snapshot.profiles.find((p) => p.id === session.profileId)
  return profile?.host ?? 'the server it came from'
}

/**
 * Send files to a terminal that is already open.
 *
 * Nothing runs here: a plan is built and handed over to be agreed to. When the
 * confirmation has been turned off, that is where it is acted on immediately —
 * still in one place, still the same plan.
 */
export async function sendToSession(source: DeliverySource, sessionId: string): Promise<void> {
  const target = targetFor(targetSnapshot(), sessionId)
  if (!target) {
    fail('That terminal is no longer open', 'Nothing was sent.')
    return
  }

  const plan: DeliveryPlan = {
    id: newPlanId(),
    files: planFiles(source.paths),
    source,
    target,
    // The folder that terminal is in, to begin with: it is what a drop on a
    // terminal has always meant, and it is right without anything being known.
    destination: SHELL_DESTINATION,
    action: 'copy',
    crossesNetwork: crossesNetwork(source, target)
  }

  useDropConfirm.getState().request(plan)
}

/**
 * Send files to whatever was chosen in the menu, opening or connecting first
 * when what was chosen is not open yet.
 */
export async function sendToChoice(source: DeliverySource, choice: SendChoice): Promise<void> {
  const sessionId = await sessionForChoice(choice)
  if (!sessionId) return
  await sendToSession(source, sessionId)
}

/**
 * The terminal a choice means, ready to be aimed at — connecting or opening one
 * first when that is what the choice was. Null when it could not be had, having
 * already said why.
 */
export async function targetForChoice(choice: SendChoice): Promise<SendTarget | null> {
  const sessionId = await sessionForChoice(choice)
  if (!sessionId) return null
  return targetFor(targetSnapshot(), sessionId)
}

/**
 * The session a choice means, opening one if it does not exist yet.
 *
 * Returns null when the terminal could not be had — a connection that failed,
 * an authentication that was cancelled — having already said so. A failure here
 * means no transfer at all: nothing has been copied, uploaded or staged, and
 * nothing is left behind.
 */
async function sessionForChoice(choice: SendChoice): Promise<string | null> {
  if (choice.kind === 'session') return choice.sessionId

  if (choice.kind === 'open-local') {
    try {
      await useSessions.getState().openLocal()
      const opened = useSessions.getState().activeId
      if (!opened) throw new Error('No terminal was opened.')
      return await waitForSession(opened)
    } catch (err) {
      fail('Could not open a terminal on this Mac', detailOf(err))
      return null
    }
  }

  const profile = useProfiles.getState().profiles.find((p) => p.id === choice.profileId)
  if (!profile) {
    fail('That saved session no longer exists', 'Nothing was sent.')
    return null
  }

  say(`Connecting to ${profile.name}…`, 'Nothing is sent until it answers.')
  try {
    const { sessionId } = await window.moterm.ssh.connect(profile.id)
    return await waitForSession(sessionId)
  } catch (err) {
    // A refused connection, a wrong password, a cancelled prompt: all the same
    // here. The files have not moved and nothing was left half-done.
    fail(`Could not connect to ${profile.name} — nothing was sent`, detailOf(err))
    return null
  }
}

/**
 * Wait for a session that has just been opened to be known here.
 *
 * The main process announces a new session and answers the call that asked for
 * it on the same channel, so it is normally already in the list by the time
 * this runs. This is the guard for when it is not.
 */
async function waitForSession(sessionId: string, timeoutMs = 4000): Promise<string | null> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (useSessions.getState().sessions.some((s) => s.id === sessionId)) return sessionId
    if (Date.now() > deadline) {
      fail('That terminal did not open in time', 'Nothing was sent.')
      return null
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

/** A source that is a machine MOTERM is browsing, or Finder. */
export function sourceFromPaths(
  connectionId: string,
  paths: string[],
  options: {
    staging?: DeliverySource['staging']
    label?: string
    /** The terminal these came from, so its own tab is never a target. */
    sessionId?: string | null
    /** The folder they are in now, offered as somewhere to put them. */
    folder?: string | null
  } = {}
): DeliverySource {
  const source: DeliverySource = {
    connectionId,
    paths,
    label:
      options.label ??
      (connectionId === LOCAL_CONNECTION_ID ? 'this Mac' : machineLabelFor(connectionId))
  }
  if (options.staging) source.staging = options.staging
  if (options.sessionId) source.sessionId = options.sessionId
  source.folder = options.folder ?? folderOf(paths)
  return source
}

/**
 * The folder a set of paths came out of, when they all came out of one.
 *
 * A selection spanning several folders has no single source folder, and saying
 * it did would put files somewhere none of them were.
 */
function folderOf(paths: string[]): string | null {
  const folders = new Set(paths.map((path) => path.slice(0, path.lastIndexOf('/')) || '/'))
  const only = [...folders]
  return only.length === 1 ? (only[0] ?? null) : null
}

function say(message: string, detail: string): void {
  useSessions.setState({ notice: { level: 'info', message, detail } })
}

function fail(message: string, detail: string): void {
  useSessions.setState({ notice: { level: 'error', message, detail } })
}

function detailOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
