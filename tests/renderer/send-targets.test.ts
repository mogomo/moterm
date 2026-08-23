import { describe, expect, it } from 'vitest'
import {
  UNKNOWN_DIRECTORY_LABEL,
  buildSendMenu,
  buildSendTargets,
  destinationChoices,
  resolveTargetDirectory,
  sendMenuTitle,
  targetFor,
  type TargetSnapshot
} from '../../src/renderer/src/lib/send-targets.js'
import { LOCAL_CONNECTION_ID as LOCAL } from '../../src/shared/types.js'
import type { ShellFacts } from '../../src/renderer/src/state/shell-state.js'
import {
  LOCAL_CONNECTION_ID,
  type ConnectionState,
  type ServerProfile,
  type SessionState
} from '../../src/shared/types.js'

/**
 * The list of places a file can be sent is the one answer the drop overlay, the
 * confirmation panel and the "Send to…" menu all read. If it were built three
 * times it could disagree with itself, and the app would show one destination
 * while using another — so it is built once, here, and this is where it is held
 * to what it promises: nothing guessed, nothing hidden, nothing closed.
 */

function profile(id: string, name: string, host: string): ServerProfile {
  return {
    id,
    name,
    host,
    port: 22,
    username: 'someone',
    auth: 'password',
    hasStoredSecret: true,
    groupId: null,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString()
  }
}

function session(
  id: string,
  connectionId: string,
  profileId: string,
  title: string,
  extra: Partial<SessionState> = {}
): SessionState {
  return { id, connectionId, profileId, title, status: 'connected', ...extra }
}

function connection(id: string, profileId: string, status: ConnectionState['status']): ConnectionState {
  return { id, profileId, status, sessionCount: 1 }
}

function shell(cwd: string | null, source: ShellFacts['cwdSource'] = 'shell'): ShellFacts {
  return { cwd, cwdSource: cwd ? source : null, activity: 'unknown' }
}

/** Two servers and this Mac: an alpha tab, two beta tabs, one local shell. */
function snapshot(overrides: Partial<TargetSnapshot> = {}): TargetSnapshot {
  return {
    profiles: [profile('p-alpha', 'Alpha', 'alpha.example'), profile('p-beta', 'Beta', 'beta.example')],
    sessions: [
      session('s1', 'c-alpha', 'p-alpha', 'Alpha'),
      session('s2', 'c-beta', 'p-beta', 'Beta'),
      session('s3', 'c-beta', 'p-beta', 'Beta 2'),
      session('s4', LOCAL_CONNECTION_ID, LOCAL_CONNECTION_ID, 'This Mac', { kind: 'local' })
    ],
    connections: {
      'c-alpha': connection('c-alpha', 'p-alpha', 'connected'),
      'c-beta': connection('c-beta', 'p-beta', 'connected'),
      [LOCAL_CONNECTION_ID]: connection(LOCAL_CONNECTION_ID, LOCAL_CONNECTION_ID, 'connected')
    },
    shells: {
      s1: shell('/srv/app'),
      s2: shell(null),
      s4: shell('/Users/mo/Desktop', 'os')
    },
    ...overrides
  }
}

describe('resolving where a file would land', () => {
  it('reports the folder a shell has said it is in', () => {
    const directory = resolveTargetDirectory(snapshot(), 's1')
    expect(directory).toEqual({ known: true, path: '/srv/app', label: '/srv/app', source: 'shell' })
  })

  it('says the folder is unknown rather than guessing one', () => {
    const directory = resolveTargetDirectory(snapshot(), 's2')
    expect(directory.known).toBe(false)
    expect(directory.path).toBeNull()
    expect(directory.label).toBe(UNKNOWN_DIRECTORY_LABEL)
  })

  it('keeps the two apart even when a sibling on the same server knows', () => {
    // s2 and s3 are shells on one connection. One of them reporting where it
    // is says nothing whatsoever about the other.
    const snap = snapshot({ shells: { s2: shell('/var/log') } })
    expect(resolveTargetDirectory(snap, 's2').path).toBe('/var/log')
    expect(resolveTargetDirectory(snap, 's3').known).toBe(false)
  })

  it('refuses a reported directory that is not a plain absolute path', () => {
    // Whatever runs in a shell chooses what it reports. A relative path, a
    // traversal, or a name carrying an escape sequence is not shown as a folder.
    for (const hostile of ['relative/path', '/etc/../root', '/tmp/\u001b[31mred', '']) {
      const snap = snapshot({ shells: { s1: { cwd: hostile, cwdSource: 'shell', activity: 'unknown' } } })
      expect(resolveTargetDirectory(snap, 's1').label, hostile).toBe(UNKNOWN_DIRECTORY_LABEL)
    }
  })

  it('says which of the shell and the operating system answered', () => {
    expect(resolveTargetDirectory(snapshot(), 's4').source).toBe('os')
  })
})

describe('describing one terminal as a target', () => {
  it('names the session, the host and the folder', () => {
    const target = targetFor(snapshot(), 's1')
    expect(target).toMatchObject({
      sessionId: 's1',
      title: 'Alpha',
      host: 'alpha.example',
      local: false,
      usable: true,
      reason: null
    })
    expect(target?.directory.label).toBe('/srv/app')
  })

  it('calls this Mac this Mac', () => {
    expect(targetFor(snapshot(), 's4')?.host).toBe('This Mac')
  })

  it('is unusable, with a reason, while its connection is coming back', () => {
    const snap = snapshot({
      connections: {
        ...snapshot().connections,
        'c-alpha': connection('c-alpha', 'p-alpha', 'reconnecting')
      }
    })
    const target = targetFor(snap, 's1')
    expect(target?.usable).toBe(false)
    expect(target?.reason).toMatch(/reconnecting to alpha\.example/i)
  })

  it('is unusable when the shell in it has exited', () => {
    const snap = snapshot({
      sessions: [session('s1', 'c-alpha', 'p-alpha', 'Alpha', { exitCode: 0 })]
    })
    expect(targetFor(snap, 's1')?.usable).toBe(false)
    expect(targetFor(snap, 's1')?.reason).toMatch(/exited/i)
  })

  it('is nothing at all when the session is not there', () => {
    expect(targetFor(snapshot(), 'gone')).toBeNull()
  })
})

describe('the list of targets', () => {
  it('offers every open terminal', () => {
    expect(buildSendTargets(snapshot()).map((t) => t.sessionId)).toEqual(['s1', 's2', 's3', 's4'])
  })

  it("leaves out the file's own tab", () => {
    const ids = buildSendTargets(snapshot(), { excludeSessionId: 's2' }).map((t) => t.sessionId)
    expect(ids).toEqual(['s1', 's3', 's4'])
  })

  it('never offers a closed tab', () => {
    const snap = snapshot({
      sessions: [
        session('s1', 'c-alpha', 'p-alpha', 'Alpha'),
        session('s2', 'c-beta', 'p-beta', 'Beta', { status: 'closed' })
      ]
    })
    expect(buildSendTargets(snap).map((t) => t.sessionId)).toEqual(['s1'])
  })

  it('shows an unreachable terminal rather than hiding it', () => {
    const snap = snapshot({
      connections: {
        ...snapshot().connections,
        'c-beta': connection('c-beta', 'p-beta', 'error')
      }
    })
    const beta = buildSendTargets(snap).filter((t) => t.host === 'beta.example')
    expect(beta).toHaveLength(2)
    expect(beta.every((t) => !t.usable && t.reason !== null)).toBe(true)
  })
})

describe('the Send to… menu', () => {
  it('groups terminals by the machine they are on, this Mac last of the live ones', () => {
    const sections = buildSendMenu(snapshot())
    // Every saved server is connected here, so there is no fourth group: a
    // session that is already open is offered as the tab it is, not as
    // something to connect to a second time.
    expect(sections.map((s) => s.heading)).toEqual(['alpha.example', 'beta.example', 'This Mac'])
    expect(sections[1]!.items.map((i) => i.label)).toEqual(['Beta', 'Beta 2'])
  })

  it('shows the folder a terminal is in, and says nothing when it has not said', () => {
    // Which folder the files go into is settled in the panel that follows, and
    // "where that terminal is" is always one of the answers there — so a line
    // that repeated "folder not reported" was noise about a question this menu
    // does not ask.
    const sections = buildSendMenu(snapshot())
    expect(sections[0]!.items[0]!.detail).toBe('/srv/app')
    expect(sections[1]!.items[0]!.detail).toBe('')
  })

  it('offers to open a terminal on this Mac when none is open', () => {
    const snap = snapshot()
    const sections = buildSendMenu({ ...snap, sessions: snap.sessions.filter((s) => s.id !== 's4') })
    const mac = sections.find((s) => s.heading === 'This Mac')!
    expect(mac.items).toHaveLength(1)
    expect(mac.items[0]!.choice).toEqual({ kind: 'open-local' })
  })

  it('offers saved sessions that are not connected, to connect on demand', () => {
    const snap = snapshot()
    const sections = buildSendMenu({
      ...snap,
      sessions: snap.sessions.filter((s) => s.connectionId !== 'c-beta')
    })
    const saved = sections.find((s) => s.heading === 'Saved sessions')!
    expect(saved.items.map((i) => i.label)).toEqual(['Beta'])
    expect(saved.items[0]!.choice).toEqual({ kind: 'connect', profileId: 'p-beta' })
  })

  it('does not offer to connect to a server that is already connected', () => {
    const sections = buildSendMenu(snapshot())
    expect(sections.find((s) => s.heading === 'Saved sessions')).toBeUndefined()
  })

  it('disables a terminal it cannot use, and says why in its place', () => {
    const snap = snapshot({
      connections: {
        ...snapshot().connections,
        'c-alpha': connection('c-alpha', 'p-alpha', 'connecting')
      }
    })
    const item = buildSendMenu(snap)[0]!.items[0]!
    expect(item.enabled).toBe(false)
    expect(item.reason).toMatch(/still connecting/i)
  })

  it('names one file and counts several', () => {
    expect(sendMenuTitle(['notes.txt'])).toBe('Send “notes.txt” to')
    expect(sendMenuTitle(['a', 'b', 'c'])).toBe('Send 3 files to')
  })
})


describe('which folder the files go into', () => {
  const alpha = () => targetFor(snapshot(), 's1')!
  const beta = () => targetFor(snapshot(), 's2')!

  it('offers the three folders in the order they are usually wanted', () => {
    const choices = destinationChoices(beta(), { connectionId: 'c-alpha', folder: '/srv/app' })
    expect(choices.map((choice) => choice.id)).toEqual(['source', 'shell', 'folder'])
  })

  it("always offers the terminal's own folder, whatever is or is not known", () => {
    // This one needs nothing to be known. It is `.`, resolved by the shell, so
    // it is right even for a shell that has never said a word about itself —
    // which is why nothing here has to fall back on "not reported".
    const shell = destinationChoices(beta(), { connectionId: 'c-alpha', folder: '/srv/app' }).find(
      (choice) => choice.id === 'shell'
    )!
    expect(shell).toMatchObject({ available: true, reason: null })
    expect(shell.destination).toEqual({ kind: 'shell' })
    expect(shell.detail).toBe('wherever that shell is now')
  })

  it('names that folder when the shell has said what it is', () => {
    const shell = destinationChoices(alpha(), { connectionId: LOCAL, folder: '/Users/mo' }).find(
      (choice) => choice.id === 'shell'
    )!
    expect(shell.detail).toBe('/srv/app')
  })

  it("offers the source's own folder, as the path the panel is showing", () => {
    const choices = destinationChoices(beta(), { connectionId: 'c-alpha', folder: '/srv/app' })
    const source = choices.find((choice) => choice.id === 'source')!
    expect(source.available).toBe(true)
    expect(source.detail).toBe('/srv/app')
    expect(source.destination).toEqual({ kind: 'folder', path: '/srv/app' })
  })

  it('refuses to copy files into the folder they are already in', () => {
    // Same machine, same folder: the shell would answer "are identical" a
    // moment later, so the option is shown greyed with the reason instead.
    const choices = destinationChoices(alpha(), { connectionId: 'c-alpha', folder: '/srv/app' })
    const source = choices.find((choice) => choice.id === 'source')!
    expect(source.available).toBe(false)
    expect(source.reason).toMatch(/already in that folder/i)
  })

  it('leaves the source option out when the files came from more than one folder', () => {
    const choices = destinationChoices(alpha(), { connectionId: 'c-beta', folder: null })
    expect(choices.map((choice) => choice.id)).toEqual(['shell', 'folder'])
  })

  it('starts on the terminal\'s own folder, so choosing nothing changes nothing', () => {
    // A drop on a terminal has always meant "put it where I am working", and
    // hitting Copy without reading must not quietly relocate anything.
    const snap = snapshot()
    const plan = destinationChoices(beta(), { connectionId: 'c-alpha', folder: '/srv/app' })
    expect(plan.find((choice) => choice.id === 'shell')!.destination).toEqual({ kind: 'shell' })
    expect(resolveTargetDirectory(snap, 's2').known).toBe(false)
  })

  it('never offers a source folder that is not a plain absolute path', () => {
    const choices = destinationChoices(alpha(), { connectionId: 'c-beta', folder: '/srv/../etc' })
    expect(choices.some((choice) => choice.id === 'source')).toBe(false)
  })

  it('offers browsing for a folder, and says which machine would be browsed', () => {
    const choices = destinationChoices(beta(), { connectionId: 'c-alpha', folder: null })
    const browse = choices.find((choice) => choice.id === 'folder')!
    expect(browse.available).toBe(true)
    expect(browse.detail).toBe('browse beta.example')
  })

  it('cannot browse a machine that is not reachable, and says why', () => {
    const snap = snapshot({
      connections: {
        ...snapshot().connections,
        'c-beta': connection('c-beta', 'p-beta', 'error')
      }
    })
    const browse = destinationChoices(targetFor(snap, 's2')!, { connectionId: 'c-alpha' }).find(
      (choice) => choice.id === 'folder'
    )!
    expect(browse.available).toBe(false)
    expect(browse.reason).toMatch(/failed/i)
  })
})
