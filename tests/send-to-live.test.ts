import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SftpService } from '../src/main/sftp/service.js'
import { TransferQueue } from '../src/main/sftp/transfers.js'
import { SshConnection } from '../src/main/ssh/connection.js'
import { PromptBroker } from '../src/main/ssh/prompts.js'
import { fromSshChannel } from '../src/main/terminal/adapters.js'
import { TerminalSession } from '../src/main/terminal/session.js'
import type { CredentialVault } from '../src/main/store/credentials.js'
import type { TransferState } from '../src/shared/types.js'
import {
  cdCommandFor,
  copyFilesCommand,
  moveFromStagingCommand
} from '../src/shared/shell-commands.js'
import { scanShellReports } from '../src/shared/shell-report.js'
import { loadTestHost, noKeys, testProfile } from './helpers/test-host.js'

/**
 * "Send to…" a saved session that is not connected, end to end, against a real
 * server.
 *
 * This is the journey the menu offers and nothing else proves: a profile with
 * no live connection is chosen, MOTERM connects, opens a shell, and only then
 * does the transfer happen — one upload, followed by a real `mv` typed into
 * that shell, landing the file in whatever folder the shell is actually in.
 *
 * The last step is the part worth testing against a live host rather than a
 * stub, because it is the part that depends on something MOTERM does not
 * control: the shell's own idea of where it is. Everything is confined to
 * ~/moterm-send-test and removed afterwards.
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


/** Wait for a shell's transcript to show something, or give up saying what it did show. */
async function waitFor(read: () => string, needle: RegExp, timeoutMs = 25_000): Promise<string> {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const seen = read()
    if (needle.test(seen)) return seen
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${needle}; saw: ${seen}`)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
}

describeLive('Send to a saved session that is not connected (live host)', () => {
  const profile = testProfile(liveHost)
  let connection: SshConnection
  let sftp: SftpService
  let workDir: string
  let localDir: string
  let knownHosts: string

  const vault = {
    get: () => liveHost.password,
    set: async () => {},
    clear: async () => {},
    has: () => true,
    ids: () => new Set([profile.id]),
    isAvailable: () => true
  } as unknown as CredentialVault

  const broker = (): PromptBroker => {
    const made: PromptBroker = new PromptBroker((_channel, payload) => {
      const { requestId } = payload as { requestId: string }
      queueMicrotask(() => made.resolveHostKey(requestId, true))
    })
    return made
  }

  beforeAll(async () => {
    localDir = await mkdtemp(join(tmpdir(), 'moterm-send-'))
    knownHosts = join(localDir, 'known_hosts')
    await writeFile(knownHosts, '')
  }, 20_000)

  // Removing the tree is several round trips on a link that may be slow; the
  // default hook timeout is not enough to promise the server is left tidy.
  afterAll(async () => {
    if (sftp && workDir) await sftp.remove(workDir, true).catch(() => {})
    connection?.disconnect()
  }, 30_000)

  it('connects on demand, then puts the file in the folder the shell is in', async () => {
    // Where the menu starts: a saved session with nothing open on it. Choosing
    // it has to connect first, and nothing may be sent until that succeeds.
    connection = new SshConnection(profile, vault, broker(), 0, knownHosts, noKeys)
    expect(connection.isConnected).toBe(false)

    await connection.connect()
    expect(connection.isConnected).toBe(true)

    sftp = new SftpService(await connection.sftp())
    const home = await sftp.realpath('.')
    workDir = `${home}/moterm-send-test`
    await sftp.remove(workDir, true).catch(() => {})
    await sftp.mkdir(workDir)

    // The terminal that connecting opened, with its output collected exactly
    // as the app collects it.
    let transcript = ''
    const channel = await connection.openShell({ cols: 100, rows: 30, term: 'xterm-256color' })
    const session = new TerminalSession(
      connection.id,
      profile.id,
      'Send target',
      fromSshChannel(channel),
      {
        onData: (_id, base64) => {
          transcript += Buffer.from(base64, 'base64').toString('utf8')
        },
        onState: () => {}
      }
    )

    const type = (command: string): void => session.write(Buffer.from(command, 'utf8'))

    // Put the shell somewhere of its own choosing. MOTERM is not told where
    // that is and does not need to be — which is the whole point of the last
    // step being a command the shell resolves itself.
    type(cdCommandFor(workDir))
    type('echo READY_$$\n')
    await waitFor(() => transcript, /READY_\d+/)

    // One upload into a staging folder — the pipeline the drop and the menu
    // both use for files that have to cross the network.
    const localFile = join(localDir, 'delivered.txt')
    await writeFile(localFile, 'sent by MOTERM\n')

    const stagingDir = `${workDir}/.staging`
    await sftp.mkdir(stagingDir)
    const transfers = new TransferQueue(() => {})
    const uploaded = await transfers.upload(connection.id, sftp, [localFile], stagingDir)
    expect(uploaded).toHaveLength(1)

    // …and the real `mv`, typed into that shell, which is what decides the
    // folder. The staging folder goes with it.
    type(moveFromStagingCommand(uploaded, stagingDir))
    type('echo MOVED_OK\n')
    await waitFor(() => transcript, /MOVED_OK/)

    const landed = await sftp.list(workDir)
    expect(landed.map((entry) => entry.name)).toContain('delivered.txt')
    // The staging folder was cleaned up behind it.
    expect(landed.map((entry) => entry.name)).not.toContain('.staging')

    // The command is still on screen: nothing moved on that server without a
    // line in the scrollback saying so.
    expect(transcript).toMatch(/mv -- /)

    session.close()
  }, 90_000)

  it('copies within the server without sending anything over the link', async () => {
    // The same menu, aimed at a terminal on the machine the file is already on.
    // This is the case that must never turn into a download and an upload.
    let transcript = ''
    const channel = await connection.openShell({ cols: 100, rows: 30, term: 'xterm-256color' })
    const session = new TerminalSession(
      connection.id,
      profile.id,
      'Same server',
      fromSshChannel(channel),
      {
        onData: (_id, base64) => {
          transcript += Buffer.from(base64, 'base64').toString('utf8')
        },
        onState: () => {}
      }
    )

    const nested = `${workDir}/nested`
    await sftp.mkdir(nested)

    session.write(Buffer.from(cdCommandFor(nested), 'utf8'))
    session.write(Buffer.from('echo HERE_$$\n', 'utf8'))
    await waitFor(() => transcript, /HERE_\d+/)

    session.write(Buffer.from(copyFilesCommand([`${workDir}/delivered.txt`]), 'utf8'))
    session.write(Buffer.from('echo COPIED_OK\n', 'utf8'))
    await waitFor(() => transcript, /COPIED_OK/)

    expect((await sftp.list(nested)).map((entry) => entry.name)).toContain('delivered.txt')
    session.close()
  }, 60_000)

  it('puts the files in a folder that was chosen, not the one the shell is in', async () => {
    /*
     * The other destination the panel offers: a folder picked out of a listing,
     * or the path the source came from. The shell is deliberately left standing
     * somewhere else, so the only thing that can put the file in the right
     * place is the folder being named in the command.
     */
    let transcript = ''
    const channel = await connection.openShell({ cols: 100, rows: 30, term: 'xterm-256color' })
    const session = new TerminalSession(
      connection.id,
      profile.id,
      'Chosen folder',
      fromSshChannel(channel),
      {
        onData: (_id, base64) => {
          transcript += Buffer.from(base64, 'base64').toString('utf8')
        },
        onState: () => {}
      }
    )

    const chosen = `${workDir}/chosen`
    await sftp.mkdir(chosen)

    // The shell sits in the work directory; the files are going one level down.
    session.write(Buffer.from(cdCommandFor(workDir), 'utf8'))
    session.write(Buffer.from('echo STANDING_$$\n', 'utf8'))
    await waitFor(() => transcript, /STANDING_\d+/)

    session.write(Buffer.from(copyFilesCommand([`${workDir}/delivered.txt`], chosen), 'utf8'))
    session.write(Buffer.from('echo CHOSEN_OK\n', 'utf8'))
    await waitFor(() => transcript, /CHOSEN_OK/)

    expect((await sftp.list(chosen)).map((entry) => entry.name)).toContain('delivered.txt')
    // That it is a `cp` is worth asserting; the rest of the line is not. A
    // shell redraws its own echo when a command runs past the terminal width,
    // so the transcript is a picture of a line editor at work rather than a
    // copy of what was sent — the file landing where it was aimed is the
    // assertion that means something.
    expect(transcript).toContain('cp -R --')

    session.close()
  }, 60_000)

  it('empties the staging folder into a chosen folder too', async () => {
    let transcript = ''
    const channel = await connection.openShell({ cols: 100, rows: 30, term: 'xterm-256color' })
    const session = new TerminalSession(
      connection.id,
      profile.id,
      'Staged into a folder',
      fromSshChannel(channel),
      {
        onData: (_id, base64) => {
          transcript += Buffer.from(base64, 'base64').toString('utf8')
        },
        onState: () => {}
      }
    )

    const landing = `${workDir}/landing`
    const staging = `${workDir}/.staging2`
    await sftp.mkdir(landing)
    await sftp.mkdir(staging)

    const localFile = join(localDir, 'staged.txt')
    await writeFile(localFile, 'uploaded then moved\n')
    const transfers = new TransferQueue(() => {})
    const uploaded = await transfers.upload(connection.id, sftp, [localFile], staging)

    session.write(Buffer.from('echo STAGED_READY\n', 'utf8'))
    await waitFor(() => transcript, /STAGED_READY/)

    session.write(Buffer.from(moveFromStagingCommand(uploaded, staging, landing), 'utf8'))
    session.write(Buffer.from('echo LANDED_OK\n', 'utf8'))
    await waitFor(() => transcript, /LANDED_OK/)

    expect((await sftp.list(landing)).map((entry) => entry.name)).toContain('staged.txt')
    // And the staging folder went with it, wherever the files were sent.
    expect((await sftp.list(workDir)).map((entry) => entry.name)).not.toContain('.staging2')

    session.close()
  }, 60_000)

  it('reports which copy each file belongs to, and how fast it is going', async () => {
    /*
     * What the queue at the foot of the file panel is made of. Every file of a
     * copy is tagged with it, so one row can stand for the whole thing; and the
     * speed is measured over the last few seconds rather than averaged, so the
     * number on screen is about now.
     */
    const seen: TransferState[] = []
    const transfers = new TransferQueue((state) => seen.push({ ...state }))

    const uploadDir = `${workDir}/rate`
    await sftp.mkdir(uploadDir)

    // Big enough that the transfer lasts long enough to have a speed at all.
    const chunk = Buffer.alloc(2 * 1024 * 1024, 'm')
    const files: string[] = []
    for (const name of ['rate-a.bin', 'rate-b.bin']) {
      const path = join(localDir, name)
      await writeFile(path, chunk)
      files.push(path)
    }

    await transfers.upload(connection.id, sftp, files, uploadDir, 'copy-live-1')

    expect(seen.length).toBeGreaterThan(0)
    expect(seen.every((state) => state.jobId === 'copy-live-1')).toBe(true)

    const moving = seen.filter(
      (state) => state.status === 'active' && (state.bytesPerSecond ?? 0) > 0
    )
    expect(moving.length).toBeGreaterThan(0)

    // A finished file has no speed left on it: a done row must not sit there
    // claiming to be moving at the rate it last managed.
    for (const state of seen.filter((entry) => entry.status === 'done')) {
      expect(state.bytesPerSecond).toBeUndefined()
    }

    expect((await sftp.list(uploadDir)).map((entry) => entry.name).sort()).toEqual([
      'rate-a.bin',
      'rate-b.bin'
    ])
  }, 90_000)

  it('stops the files of a copy that have not started yet', async () => {
    /*
     * Cancelling. The file on the wire finishes its bytes — ssh2's fast paths
     * cannot be stopped part-way, and the alternative is an order of magnitude
     * slower — but nothing after it is sent. In the app the ones that did land
     * are in a staging folder that goes away with the cancel, so from where the
     * user is sitting the copy simply did not happen.
     */
    const seen: TransferState[] = []
    const transfers = new TransferQueue((state) => seen.push({ ...state }))

    const uploadDir = `${workDir}/cancelled`
    await sftp.mkdir(uploadDir)

    const chunk = Buffer.alloc(3 * 1024 * 1024, 'c')
    const files: string[] = []
    for (const name of ['stop-a.bin', 'stop-b.bin', 'stop-c.bin', 'stop-d.bin']) {
      const path = join(localDir, name)
      await writeFile(path, chunk)
      files.push(path)
    }

    const running = transfers.upload(connection.id, sftp, files, uploadDir, 'copy-live-2')
    // Once the first file is under way, drop everything still waiting.
    await new Promise((resolve) => setTimeout(resolve, 400))
    const stopped = transfers.cancelJob('copy-live-2')
    await running

    expect(stopped).toBeGreaterThan(0)
    expect(seen.some((state) => state.status === 'cancelled')).toBe(true)

    // Fewer files arrived than were asked for, and none of the cancelled ones.
    const landed = (await sftp.list(uploadDir)).map((entry) => entry.name)
    expect(landed.length).toBeLessThan(files.length)
  }, 120_000)

  it('reads the folder back when the shell is willing to report it', async () => {
    /*
     * What the drop overlay and the confirmation panel show as the destination.
     * A shell that announces its directory is believed; the announcement here is
     * made by hand, because whether the login shell on any given server sends
     * one is exactly the thing MOTERM cannot assume — and where it does not,
     * the folder stays unknown and is shown as unknown.
     */
    let transcript = ''
    const channel = await connection.openShell({ cols: 100, rows: 30, term: 'xterm-256color' })
    const session = new TerminalSession(
      connection.id,
      profile.id,
      'Reporting shell',
      fromSshChannel(channel),
      {
        onData: (_id, base64) => {
          transcript += Buffer.from(base64, 'base64').toString('utf8')
        },
        onState: () => {}
      }
    )

    session.write(Buffer.from(cdCommandFor(workDir), 'utf8'))
    session.write(Buffer.from(`printf '\\033]7;file://%s%s\\a' "$(hostname)" "$PWD"\n`, 'utf8'))
    session.write(Buffer.from('echo REPORTED_OK\n', 'utf8'))
    await waitFor(() => transcript, /REPORTED_OK/)

    const { reports } = scanShellReports('', transcript)
    expect(reports).toContainEqual({ cwd: workDir })

    session.close()
  }, 60_000)
})
