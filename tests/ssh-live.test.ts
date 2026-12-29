import { EventEmitter } from 'node:events'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { SshConnection } from '../src/main/ssh/connection.js'
import { BroadcastController } from '../src/main/multiexec/broadcast.js'
import { fromSshChannel } from '../src/main/terminal/adapters.js'
import { TerminalSession } from '../src/main/terminal/session.js'
import { PromptBroker } from '../src/main/ssh/prompts.js'
import type { CredentialVault } from '../src/main/store/credentials.js'
import { loadTestHost, noKeys, testProfile } from './helpers/test-host.js'

/**
 * Live tests against the SSH host configured in test-host.env.
 *
 * These are the ones that actually prove the app works: everything else can
 * pass while the app still fails to open a shell. Skipped automatically when
 * no credentials file is present.
 */
const target = loadTestHost()
const describeLive = target ? describe : describe.skip
/**
 * Stands in for the host when there is none.
 *
 * A skipped `describe` still has its body evaluated while tests are collected,
 * so reaching into a null host here fails the whole file on any machine with no
 * test server — which is precisely the machine the suite is meant to skip on.
 */
const liveHost = target ?? { host: 'unconfigured', port: 22, username: 'nobody', password: '' }


describeLive('SSH connection (live host)', () => {
  const profile = testProfile(liveHost)
  let connection: SshConnection
  let knownHosts: string

  /** Vault stand-in that hands back the test password. */
  const vault = {
    get: (id: string) => (id === profile.id ? liveHost.password : undefined),
    set: async () => {},
    clear: async () => {},
    has: () => true,
    ids: () => new Set([profile.id]),
    isAvailable: () => true
  } as unknown as CredentialVault

  beforeAll(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'moterm-live-'))
    knownHosts = join(dir, 'known_hosts')
    await writeFile(knownHosts, '')

    // Auto-accept the host key, standing in for the user clicking Accept.
    const broker: PromptBroker = new PromptBroker((_channel, payload) => {
      const { requestId } = payload as { requestId: string }
      queueMicrotask(() => broker.resolveHostKey(requestId, true))
    })

    connection = new SshConnection(profile, vault, broker, 0, knownHosts, noKeys)
    await connection.connect()
  }, 45_000)

  afterAll(() => connection?.disconnect())

  it('authenticates with a password and reports connected', () => {
    expect(connection.status).toBe('connected')
    expect(connection.isConnected).toBe(true)
  })

  it('records the accepted host key so the next connect is silent', async () => {
    const { readFile } = await import('node:fs/promises')
    const recorded = await readFile(knownHosts, 'utf8')
    expect(recorded).toContain(liveHost.host)
    expect(recorded.trim().split(/\s+/)).toHaveLength(3)
  })

  it('opens a shell with a PTY and runs a command', async () => {
    const channel = await connection.openShell({ cols: 100, rows: 30, term: 'xterm-256color' })

    const output = await new Promise<string>((resolve, reject) => {
      let buffer = ''
      const timer = setTimeout(() => reject(new Error(`timed out; saw: ${buffer}`)), 20_000)
      channel.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8')
        if (buffer.includes('MOTERM_SHELL_OK')) {
          clearTimeout(timer)
          resolve(buffer)
        }
      })
      channel.write('echo MOTERM_SHELL_OK\n')
    })

    expect(output).toContain('MOTERM_SHELL_OK')
    channel.end()
  }, 30_000)

  it('reports the PTY size it was given', async () => {
    const channel = await connection.openShell({ cols: 123, rows: 45, term: 'xterm-256color' })

    const output = await new Promise<string>((resolve, reject) => {
      let buffer = ''
      const timer = setTimeout(() => reject(new Error(`timed out; saw: ${buffer}`)), 20_000)
      channel.on('data', (chunk: Buffer) => {
        buffer += chunk.toString('utf8')
        if (/COLS=\d+/.test(buffer) && /LINES=\d+/.test(buffer)) {
          clearTimeout(timer)
          resolve(buffer)
        }
      })
      channel.write('echo COLS=$(tput cols) LINES=$(tput lines)\n')
    })

    expect(output).toMatch(/COLS=123/)
    expect(output).toMatch(/LINES=45/)
    channel.end()
  }, 30_000)

  it('carries several shells at once on the one authenticated connection', async () => {
    const channels = await Promise.all([
      connection.openShell({ cols: 80, rows: 24, term: 'xterm-256color' }),
      connection.openShell({ cols: 80, rows: 24, term: 'xterm-256color' }),
      connection.openShell({ cols: 80, rows: 24, term: 'xterm-256color' })
    ])

    const results = await Promise.all(
      channels.map(
        (channel, index) =>
          new Promise<string>((resolve, reject) => {
            let buffer = ''
            const marker = `MULTI_${index}_OK`
            const timer = setTimeout(() => reject(new Error(`timed out; saw: ${buffer}`)), 20_000)
            channel.on('data', (chunk: Buffer) => {
              buffer += chunk.toString('utf8')
              if (buffer.includes(marker)) {
                clearTimeout(timer)
                resolve(buffer)
              }
            })
            channel.write(`echo ${marker}\n`)
          })
      )
    )

    results.forEach((output, index) => expect(output).toContain(`MULTI_${index}_OK`))
    for (const channel of channels) channel.end()
  }, 40_000)

  it('Multi-Exec delivers the same keystrokes to every selected session', async () => {
    const transcripts = new Map<string, string>()

    const sessions = await Promise.all(
      [0, 1, 2].map(async (index) => {
        const channel = await connection.openShell({ cols: 80, rows: 24, term: 'xterm-256color' })
        return new TerminalSession(connection.id, profile.id, `tab-${index}`, fromSshChannel(channel), {
          onData: (sessionId, base64) => {
            const text = Buffer.from(base64, 'base64').toString('utf8')
            transcripts.set(sessionId, (transcripts.get(sessionId) ?? '') + text)
          },
          onState: () => {}
        })
      })
    )

    const byId = new Map<string, TerminalSession>(sessions.map((s) => [s.id, s]))
    const controller = new BroadcastController((id) => byId.get(id))
    controller.set({ enabled: true, targets: sessions.map((s) => s.id) })

    // Let each shell settle so its prompt is not interleaved with our input.
    await new Promise((resolve) => setTimeout(resolve, 1500))

    const delivered = controller.send(
      Buffer.from('echo MULTIEXEC_OK_$$\n', 'utf8').toString('base64')
    )
    expect(delivered).toBe(3)

    await vi.waitFor(
      () => {
        for (const session of sessions) {
          expect(transcripts.get(session.id) ?? '').toMatch(/MULTIEXEC_OK_\d+/)
        }
      },
      { timeout: 20_000, interval: 250 }
    )

    // Each server kept its own output: three distinct shell PIDs, one per session.
    const pids = sessions.map(
      (s) => /MULTIEXEC_OK_(\d+)/.exec(transcripts.get(s.id) ?? '')?.[1] ?? ''
    )
    expect(new Set(pids).size).toBe(3)

    // Disarming stops delivery.
    controller.set({ enabled: false, targets: sessions.map((s) => s.id) })
    expect(controller.send(Buffer.from('echo NOPE\n').toString('base64'))).toBe(0)

    for (const session of sessions) session.close()
  }, 60_000)

  it('opens SFTP on the same connection without authenticating again', async () => {
    const sftp = await connection.sftp()

    const entries = await new Promise<{ filename: string }[]>((resolve, reject) => {
      sftp.readdir('.', (err, list) => (err ? reject(err) : resolve(list)))
    })

    expect(Array.isArray(entries)).toBe(true)
    // The same wrapper is reused rather than a second channel being opened.
    expect(await connection.sftp()).toBe(sftp)
  }, 30_000)

  /*
   * The failure this guards against is a crash, not a bug in a feature.
   *
   * ssh2 re-emits socket failures as 'error' on the client, and an emitter with
   * no 'error' listener throws. A connection idle for hours whose link goes
   * away — a sleeping Mac, a dropped VPN — used to take the main process down
   * with it: "A JavaScript error occurred in the main process".
   */
  it('survives the network going away under a live connection', async () => {
    const broker: PromptBroker = new PromptBroker((_channel, payload) => {
      const { requestId } = payload as { requestId: string }
      queueMicrotask(() => broker.resolveHostKey(requestId, true))
    })

    // Its own connection, so the shared one above stays usable.
    const doomed = new SshConnection(profile, vault, broker, 0, knownHosts, noKeys)
    await doomed.connect()
    expect(doomed.isConnected).toBe(true)

    const closed = new Promise<void>((resolve) => doomed.once('closed', () => resolve()))
    const socket = (doomed as unknown as { client: { _sock: EventEmitter } }).client._sock

    // Exactly what a vanished local address produces, arriving while nothing is
    // being asked of the connection.
    expect(() =>
      socket.emit('error', Object.assign(new Error('read EADDRNOTAVAIL'), {
        code: 'EADDRNOTAVAIL'
      }))
    ).not.toThrow()

    await closed
    expect(doomed.status).toBe('error')
    expect(doomed.message).toMatch(/network went away/i)
    expect(doomed.isConnected).toBe(false)
  }, 45_000)
})

describe('SSH connection (offline behaviour)', () => {
  it('reports a friendly error for a refused connection', async () => {
    const broker = new PromptBroker(() => {})
    const vault = {
      get: () => 'irrelevant',
      set: async () => {},
      has: () => true,
      ids: () => new Set<string>(),
      isAvailable: () => true
    } as unknown as CredentialVault

    const profile = testProfile({
      host: '127.0.0.1',
      port: 1, // nothing listens here
      username: 'nobody',
      password: 'nobody'
    })

    const connection = new SshConnection(profile, vault, broker, 0, '/dev/null', noKeys)
    await expect(connection.connect()).rejects.toThrow()
    expect(connection.status).toBe('error')
    expect(connection.message).toBeTruthy()
  }, 30_000)
})
