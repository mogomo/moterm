import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SshConnection } from '../src/main/ssh/connection.js'
import { PromptBroker } from '../src/main/ssh/prompts.js'
import { SftpService } from '../src/main/sftp/service.js'
import { TransferQueue } from '../src/main/sftp/transfers.js'
import type { CredentialVault } from '../src/main/store/credentials.js'
import type { TransferState } from '../src/shared/types.js'
import { loadTestHost, noKeys, testProfile } from './helpers/test-host.js'

/**
 * Live SFTP tests. Everything is confined to ~/moterm-test on the remote host
 * and removed afterwards; nothing else on the server is touched.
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


describeLive('SFTP (live host)', () => {
  const profile = testProfile(liveHost)
  let connection: SshConnection
  let sftp: SftpService
  let remoteRoot: string
  let localDir: string

  const vault = {
    get: () => liveHost.password,
    set: async () => {},
    clear: async () => {},
    has: () => true,
    ids: () => new Set([profile.id]),
    isAvailable: () => true
  } as unknown as CredentialVault

  beforeAll(async () => {
    const dir = await mkdtemp(join(tmpdir(), 'moterm-sftp-'))
    localDir = dir
    const knownHosts = join(dir, 'known_hosts')
    await writeFile(knownHosts, '')

    const broker: PromptBroker = new PromptBroker((_channel, payload) => {
      const { requestId } = payload as { requestId: string }
      queueMicrotask(() => broker.resolveHostKey(requestId, true))
    })

    connection = new SshConnection(profile, vault, broker, 0, knownHosts, noKeys)
    await connection.connect()
    sftp = new SftpService(await connection.sftp())

    const home = await sftp.realpath('.')
    remoteRoot = `${home}/moterm-test`
    await sftp.remove(remoteRoot, true).catch(() => {})
    await sftp.mkdir(remoteRoot)
  }, 45_000)

  afterAll(async () => {
    // Leave the server exactly as we found it.
    if (sftp && remoteRoot) await sftp.remove(remoteRoot, true).catch(() => {})
    connection?.disconnect()
  }, 30_000)

  it('resolves the home directory and lists it', async () => {
    const home = await sftp.realpath('.')
    expect(home.startsWith('/')).toBe(true)

    const entries = await sftp.list(home)
    expect(entries.some((e) => e.name === 'moterm-test' && e.kind === 'directory')).toBe(true)
  })

  it('sorts directories first, then by name', async () => {
    await sftp.mkdir(`${remoteRoot}/zdir`)
    await sftp.mkdir(`${remoteRoot}/adir`)
    const queue = new TransferQueue(() => {})
    const file = join(localDir, 'bfile.txt')
    await writeFile(file, 'x')
    await queue.upload(connection.id, sftp, [file], remoteRoot)

    const names = (await sftp.list(remoteRoot)).map((e) => e.name)
    expect(names).toEqual(['adir', 'zdir', 'bfile.txt'])
  }, 30_000)

  it('uploads a file and reports progress, then downloads it back byte-identical', async () => {
    const updates: TransferState[] = []
    const queue = new TransferQueue((state) => updates.push(state))

    // Large enough to produce several progress events.
    const payload = Buffer.alloc(3 * 1024 * 1024)
    for (let i = 0; i < payload.length; i += 1) payload[i] = i % 251
    const localFile = join(localDir, 'payload.bin')
    await writeFile(localFile, payload)

    await queue.upload(connection.id, sftp, [localFile], remoteRoot)

    const uploads = updates.filter((u) => u.direction === 'upload')
    expect(uploads.at(-1)?.status).toBe('done')
    expect(uploads.at(-1)?.bytesTransferred).toBe(payload.length)
    expect(uploads.at(-1)?.totalBytes).toBe(payload.length)

    const remoteFile = `${remoteRoot}/payload.bin`
    const remoteStats = await sftp.stat(remoteFile)
    expect(remoteStats.size).toBe(payload.length)

    const downloadDir = await mkdtemp(join(tmpdir(), 'moterm-dl-'))
    await queue.download(connection.id, sftp, [remoteFile], downloadDir)

    const roundTripped = await readFile(join(downloadDir, 'payload.bin'))
    expect(roundTripped.length).toBe(payload.length)
    expect(roundTripped.equals(payload)).toBe(true)

    const downloads = updates.filter((u) => u.direction === 'download')
    expect(downloads.at(-1)?.status).toBe('done')
  }, 120_000)

  it('creates, renames and deletes directories', async () => {
    await sftp.mkdir(`${remoteRoot}/before`)
    expect((await sftp.list(remoteRoot)).some((e) => e.name === 'before')).toBe(true)

    await sftp.rename(`${remoteRoot}/before`, `${remoteRoot}/after`)
    const names = (await sftp.list(remoteRoot)).map((e) => e.name)
    expect(names).toContain('after')
    expect(names).not.toContain('before')

    await sftp.remove(`${remoteRoot}/after`, false)
    expect((await sftp.list(remoteRoot)).some((e) => e.name === 'after')).toBe(false)
  }, 30_000)

  it('round-trips a whole directory tree in both directions', async () => {
    const { mkdir } = await import('node:fs/promises')
    const treeRoot = join(localDir, 'tree')
    await mkdir(join(treeRoot, 'nested'), { recursive: true })
    await writeFile(join(treeRoot, 'top.txt'), 'top level')
    await writeFile(join(treeRoot, 'nested', 'deep.txt'), 'nested file')

    const queue = new TransferQueue(() => {})
    await queue.upload(connection.id, sftp, [treeRoot], remoteRoot)

    const uploaded = await sftp.list(`${remoteRoot}/tree`)
    expect(uploaded.map((e) => e.name).sort()).toEqual(['nested', 'top.txt'])

    const backDir = await mkdtemp(join(tmpdir(), 'moterm-tree-'))
    await queue.download(connection.id, sftp, [`${remoteRoot}/tree`], backDir)

    expect(await readFile(join(backDir, 'tree', 'nested', 'deep.txt'), 'utf8')).toBe('nested file')
    expect((await stat(join(backDir, 'tree', 'top.txt'))).isFile()).toBe(true)
  }, 90_000)

  it('refuses to remove a non-empty directory unless recursion is asked for', async () => {
    await sftp.mkdir(`${remoteRoot}/full`)
    const file = join(localDir, 'inside.txt')
    await writeFile(file, 'contents')
    const queue = new TransferQueue(() => {})
    await queue.upload(connection.id, sftp, [file], `${remoteRoot}/full`)

    await expect(sftp.remove(`${remoteRoot}/full`, false)).rejects.toThrow()

    await sftp.remove(`${remoteRoot}/full`, true)
    expect((await sftp.list(remoteRoot)).some((e) => e.name === 'full')).toBe(false)
  }, 45_000)

  it('reports file metadata the browser needs', async () => {
    const file = join(localDir, 'meta.txt')
    await writeFile(file, 'metadata check')
    const queue = new TransferQueue(() => {})
    await queue.upload(connection.id, sftp, [file], remoteRoot)

    const entry = (await sftp.list(remoteRoot)).find((e) => e.name === 'meta.txt')
    expect(entry).toBeDefined()
    expect(entry!.kind).toBe('file')
    expect(entry!.size).toBe(14)
    expect(entry!.mode & 0o777).toBeGreaterThan(0)
    expect(entry!.modifiedAt).toBeGreaterThan(0)
    expect(entry!.owner).toBe(liveHost.username)
  }, 30_000)
})
