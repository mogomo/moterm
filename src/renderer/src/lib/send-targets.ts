/**
 * Where a file can be sent, and where it would land.
 *
 * Three things ask this question — the overlay a drag paints on every pane, the
 * panel that asks before anything runs, and the "Send to…" menu — and if they
 * ever answered it differently, the app would be showing one destination and
 * using another. So they all come here, and the answer has exactly one shape.
 *
 * Two rules hold throughout:
 *
 *   nothing is guessed        a shell that has not said where it is has an
 *                             unknown directory, and unknown is printed in
 *                             those words. The file panel's folder is *not*
 *                             the shell's folder and is never borrowed for it
 *   nothing is hidden         a target that cannot take a drop is listed with
 *                             the reason, rather than quietly left out — the
 *                             one exception being a tab that no longer exists
 *
 * Everything here is a pure function of a snapshot, so the same code answers
 * for the live window and for a test.
 */

import { displayText, isSafeRemotePath } from '../../../shared/names.js'
import {
  LOCAL_CONNECTION_ID,
  isLocalConnection,
  type ConnectionState,
  type ServerProfile,
  type SessionState
} from '../../../shared/types.js'
import type { ShellActivity } from '../../../shared/shell-report.js'
import { SHELL_DESTINATION, type Destination } from './delivery.js'
import { UNKNOWN_SHELL, type ShellFacts } from '../state/shell-state.js'

/** What the app knows, at one moment, about everywhere a file could go. */
export interface TargetSnapshot {
  sessions: SessionState[]
  connections: Record<string, ConnectionState>
  profiles: ServerProfile[]
  shells: Record<string, ShellFacts>
}

/** The folder a drop would land in, as far as anyone can honestly say. */
export interface TargetDirectory {
  /** False when no shell has reported where it is. */
  known: boolean
  path: string | null
  /** Ready to print, whether or not it is known. */
  label: string
  /** Who said so: the shell itself, or the operating system under it. */
  source: 'shell' | 'os' | null
}

/** One terminal, as somewhere files can be sent. */
export interface SendTarget {
  sessionId: string
  /** The tab's name. */
  title: string
  /** The machine it is on: a host, or this Mac. */
  host: string
  connectionId: string
  local: boolean
  directory: TargetDirectory
  activity: ShellActivity
  usable: boolean
  /** Why it cannot take a drop. Always set when `usable` is false. */
  reason: string | null
}

/** What the file panel calls a directory nobody has reported. */
export const UNKNOWN_DIRECTORY_LABEL = 'the folder this shell is in — not reported'

/** The short form, for a menu line where the long one will not fit. */
export const UNKNOWN_DIRECTORY_SHORT = 'folder not reported'

const UNKNOWN_DIRECTORY: TargetDirectory = {
  known: false,
  path: null,
  label: UNKNOWN_DIRECTORY_LABEL,
  source: null
}

/**
 * The folder a shell is in — the single answer the whole feature is built on.
 *
 * What comes back is only ever shown. The transfer itself still ends as a `cp`
 * typed into that shell with `.` for its destination, so the shell resolves the
 * folder itself and a directory MOTERM has not been told about costs nothing
 * but a less specific line on screen.
 */
export function resolveTargetDirectory(
  snapshot: TargetSnapshot,
  sessionId: string
): TargetDirectory {
  const facts = snapshot.shells[sessionId] ?? UNKNOWN_SHELL

  /*
   * The path came from a server, or from a process on this Mac. Either way it
   * is somebody else's string, and it is checked here — the last gate before
   * it is printed — as well as where it was read. A directory that cannot be
   * shown honestly is not shown at all: it is unknown, which is what it is.
   */
  if (!facts.cwd || !isSafeRemotePath(facts.cwd)) return UNKNOWN_DIRECTORY

  return { known: true, path: facts.cwd, label: facts.cwd, source: facts.cwdSource }
}

/** The machine a session is on, named the way the user would name it. */
export function hostLabelFor(snapshot: TargetSnapshot, session: SessionState): string {
  if (isLocalConnection(session.connectionId)) return 'This Mac'
  const profile = snapshot.profiles.find((p) => p.id === session.profileId)
  return profile ? displayText(profile.host, 60) : 'an unknown host'
}

/**
 * Why this terminal cannot take a drop right now, or null when it can.
 *
 * The reason is written to be read by the person who is holding a file over a
 * pane and wondering why nothing is lighting up.
 */
function unusableReason(snapshot: TargetSnapshot, session: SessionState, host: string): string | null {
  if (session.status === 'closed') return 'This terminal has closed.'
  if (session.exitCode !== undefined) return 'The shell in this terminal has exited.'

  if (isLocalConnection(session.connectionId)) return null

  const connection = snapshot.connections[session.connectionId]
  if (!connection) return `There is no live connection to ${host}.`

  switch (connection.status) {
    case 'connected':
      return null
    case 'reconnecting':
      return `Reconnecting to ${host} — nothing can be sent until it is back.`
    case 'connecting':
    case 'authenticating':
      return `Still connecting to ${host}.`
    case 'error':
      return connection.message
        ? `The connection to ${host} failed: ${displayText(connection.message, 80)}`
        : `The connection to ${host} failed.`
    default:
      return `${host} is not connected.`
  }
}

/** One terminal described in full, or null when there is no such session. */
export function targetFor(snapshot: TargetSnapshot, sessionId: string): SendTarget | null {
  const session = snapshot.sessions.find((s) => s.id === sessionId)
  if (!session) return null

  const host = hostLabelFor(snapshot, session)
  const reason = unusableReason(snapshot, session, host)

  return {
    sessionId: session.id,
    title: displayText(session.title, 60),
    host,
    connectionId: session.connectionId,
    local: isLocalConnection(session.connectionId),
    directory: resolveTargetDirectory(snapshot, sessionId),
    activity: (snapshot.shells[sessionId] ?? UNKNOWN_SHELL).activity,
    usable: reason === null,
    reason
  }
}

/**
 * Every open terminal, in tab order, as somewhere a file could be sent.
 *
 * A closed session is not here because it is not anywhere: it has no shell to
 * type into. Everything else is, usable or not.
 */
export function buildSendTargets(
  snapshot: TargetSnapshot,
  options: { excludeSessionId?: string | null } = {}
): SendTarget[] {
  const excluded = options.excludeSessionId ?? null
  return snapshot.sessions
    .filter((session) => session.id !== excluded && session.status !== 'closed')
    .map((session) => targetFor(snapshot, session.id))
    .filter((target): target is SendTarget => target !== null)
}

/* ------------------------------------------------------------------ */
/* Which folder the files go into                                      */
/* ------------------------------------------------------------------ */

/** One of the folders on offer, ready to be listed and picked. */
export interface DestinationChoice {
  id: 'shell' | 'source' | 'folder'
  label: string
  /** The folder itself, or what stands in for one. */
  detail: string
  destination: Destination
  available: boolean
  /** Why it cannot be picked. Always set when `available` is false. */
  reason: string | null
}

/**
 * Where the files could go on the machine that terminal is on.
 *
 * Three answers, in the order they are usually wanted: the folder the files are
 * in now — which is what a copy between two machines at the same path means —
 * then the folder that terminal is sitting in, then any folder at all.
 *
 * The middle one is the one selected to begin with, and it is the reason none
 * of this ever has to say "not reported". It is `.`, resolved by the shell, so
 * it needs nothing to be known and stays right even if the shell moves between
 * the drop and the command landing; the folder it names is extra detail, not a
 * precondition. It is also what a drop on a terminal has always meant, which is
 * why choosing nothing changes nothing.
 */
export function destinationChoices(
  target: SendTarget,
  source: { connectionId: string; folder?: string | null }
): DestinationChoice[] {
  const choices: DestinationChoice[] = []

  const folder = source.folder ?? null
  if (folder && isSafeRemotePath(folder)) {
    // Copying a file into the folder it is already in is not a copy; it is an
    // error the shell would report a second later.
    const sameSpot = source.connectionId === target.connectionId
    choices.push({
      id: 'source',
      label: 'Same path as the source',
      detail: folder,
      destination: { kind: 'folder', path: folder },
      available: !sameSpot,
      reason: sameSpot ? 'The files are already in that folder.' : null
    })
  }

  choices.push({
    id: 'shell',
    label: "That terminal's folder",
    detail: target.directory.known ? target.directory.label : 'wherever that shell is now',
    destination: SHELL_DESTINATION,
    available: true,
    reason: null
  })

  choices.push({
    id: 'folder',
    label: 'Choose a folder…',
    detail: target.local ? 'browse this Mac' : `browse ${target.host}`,
    // Replaced by the folder that gets picked; until then it stands for the
    // act of picking one.
    destination: SHELL_DESTINATION,
    available: target.usable,
    reason: target.usable ? null : target.reason
  })

  return choices
}

/** How a destination reads once it has been settled on. */
export function destinationLabel(destination: Destination): string {
  return destination.kind === 'folder' ? destination.path : 'wherever that shell is'
}

/* ------------------------------------------------------------------ */
/* The "Send to…" menu                                                 */
/* ------------------------------------------------------------------ */

/** What choosing a line in the menu means. */
export type SendChoice =
  | { kind: 'session'; sessionId: string }
  /** A saved session that is not connected: connect first, then send. */
  | { kind: 'connect'; profileId: string }
  /** No local terminal is open; open one and send to it. */
  | { kind: 'open-local' }

export interface SendMenuItem {
  id: string
  label: string
  /** The second line: where in that machine the file would land. */
  detail: string
  enabled: boolean
  /** Why not, when it is not. Shown rather than hiding the line. */
  reason: string | null
  choice: SendChoice
}

export interface SendMenuSection {
  id: string
  heading: string
  items: SendMenuItem[]
}

/**
 * The submenu, built from scratch every time it is opened.
 *
 * Nothing here is cached. A tab can close, a connection can drop and a shell
 * can move to another folder between one right-click and the next, and a menu
 * offering last time's answer would be offering to put a file somewhere that no
 * longer exists.
 */
export function buildSendMenu(
  snapshot: TargetSnapshot,
  options: { excludeSessionId?: string | null } = {}
): SendMenuSection[] {
  const targets = buildSendTargets(snapshot, options)
  const sections: SendMenuSection[] = []

  // Servers first, each host once, in the order their tabs were opened.
  const hosts: string[] = []
  for (const target of targets) {
    if (target.local) continue
    if (!hosts.includes(target.host)) hosts.push(target.host)
  }

  for (const host of hosts) {
    sections.push({
      id: `host:${host}`,
      heading: host,
      items: targets.filter((t) => !t.local && t.host === host).map(sessionItem)
    })
  }

  // Then this Mac, which is always available even when no local tab is open.
  const localTargets = targets.filter((target) => target.local)
  sections.push({
    id: 'host:local',
    heading: 'This Mac',
    items:
      localTargets.length > 0
        ? localTargets.map(sessionItem)
        : [
            {
              id: 'open-local',
              label: 'New terminal on this Mac',
              detail: 'opens a shell in your home folder',
              enabled: true,
              reason: null,
              choice: { kind: 'open-local' }
            }
          ]
  })

  // Finally the saved sessions that are not connected. Connecting is offered
  // rather than assumed: it can ask for a password, and it can fail.
  const liveProfileIds = new Set(
    snapshot.sessions
      .filter((session) => !isLocalConnection(session.connectionId))
      .map((session) => session.profileId)
  )
  const offline = snapshot.profiles.filter((profile) => !liveProfileIds.has(profile.id))

  if (offline.length > 0) {
    sections.push({
      id: 'saved',
      heading: 'Saved sessions',
      items: offline.map((profile) => ({
        id: `connect:${profile.id}`,
        label: displayText(profile.name, 60),
        detail: `connect to ${displayText(profile.host, 60)} first`,
        enabled: true,
        reason: null,
        choice: { kind: 'connect', profileId: profile.id } as SendChoice
      }))
    })
  }

  return sections
}

/**
 * One terminal, as a line in the menu.
 *
 * The folder is shown when the shell has said what it is, and nothing is shown
 * when it has not. Saying "folder not reported" against every line was noise
 * about a question the menu does not settle anyway: which folder the files go
 * into is chosen in the panel that follows, and "where that terminal is" is
 * always one of the answers.
 */
function sessionItem(target: SendTarget): SendMenuItem {
  return {
    id: `session:${target.sessionId}`,
    label: target.title,
    detail: target.directory.known ? target.directory.label : '',
    enabled: target.usable,
    reason: target.reason,
    choice: { kind: 'session', sessionId: target.sessionId }
  }
}

/**
 * What the menu's own line is called.
 *
 * One file is named; several are counted, because a menu that lists them is a
 * menu nobody can read.
 */
export function sendMenuTitle(fileNames: string[]): string {
  if (fileNames.length === 1) return `Send “${displayText(fileNames[0]!, 40)}” to`
  return `Send ${fileNames.length} files to`
}

/** The fixed connection id every local terminal shares. */
export { LOCAL_CONNECTION_ID }
