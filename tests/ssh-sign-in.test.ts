import { execFileSync } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { writeFileSync } from 'node:fs'
import { chmod, mkdtemp, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import ssh2, { type AuthenticationType, type ParsedKey } from 'ssh2'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SshConnection } from '../src/main/ssh/connection.js'
import { collectIdentities, parseIdentitySettings, type Identity } from '../src/main/ssh/identities.js'
import { PromptBroker } from '../src/main/ssh/prompts.js'
import type { CredentialVault } from '../src/main/store/credentials.js'
import { testProfile } from './helpers/test-host.js'

const { Server, utils } = ssh2
const PASSWORD = 'open sesame'

const newKey = (passphrase?: string): { private: string; public: string } =>
  passphrase
    ? utils.generateKeyPairSync('ed25519', { passphrase, cipher: 'aes256-ctr', rounds: 16 })
    : utils.generateKeyPairSync('ed25519')
const identity = (key: { private: string }): Identity => ({
  label: 'SSH key mine',
  method: { type: 'publickey', key: utils.parseKey(key.private) as ParsedKey }
})

const mine = newKey()
const stranger = newKey()

interface ServerRules {
  accepts: AuthenticationType[]
  /** A key alone is not enough; the password has to follow. */
  both?: boolean
  /** Hang up at this many refusals, as OpenSSH's MaxAuthTries does. */
  maxTries?: number
}

const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup()
})

/** An SSH server on this Mac that knows `mine` and PASSWORD. */
async function serve({ accepts, both, maxTries = 6 }: ServerRules): Promise<{
  port: number
  tried: string[]
  hangUp: () => void
}> {
  const tried: string[] = []
  const clients: { end: () => void }[] = []
  const known = (utils.parseKey(mine.public) as ParsedKey).getPublicSSH()
  const server = new Server({ hostKeys: [newKey().private] }, (client) => {
    let refusals = 0
    clients.push(client)
    client.on('error', () => {})
    client.on('authentication', (ctx) => {
      if (ctx.method !== 'none') tried.push(ctx.method)
      const allowed = accepts.includes(ctx.method)
      if (allowed && ctx.method === 'publickey' && ctx.key.data.equals(known)) {
        if (both && ctx.signature) return ctx.reject(['password'], true)
        return ctx.accept()
      }
      if (allowed && ctx.method === 'password' && ctx.password === PASSWORD) return ctx.accept()
      if (allowed && ctx.method === 'keyboard-interactive') {
        return ctx.prompt([{ prompt: 'Password: ', echo: false }], (answers) =>
          answers[0] === PASSWORD ? ctx.accept() : ctx.reject(accepts)
        )
      }
      if (ctx.method !== 'none' && ++refusals >= maxTries) return void client.end()
      ctx.reject(accepts)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  cleanups.push(() => server.close())
  return { port: (server.address() as AddressInfo).port, tried, hangUp: () => clients.forEach((c) => c.end()) }
}

/** A session set to "Password", with this saved password, these keys and this typist. */
function session(
  port: number,
  { saved, keys = [], types }: { saved?: string; keys?: Identity[]; types?: string | null }
): { connection: SshConnection; asked: string[]; stored: string[] } {
  const asked: string[] = []
  const stored: string[] = []
  const broker: PromptBroker = new PromptBroker((_channel, payload) => {
    const { requestId, title } = payload as { requestId: string; title?: string }
    queueMicrotask(() => {
      if (title === undefined) return broker.resolveHostKey(requestId, true)
      asked.push(title)
      broker.resolveAuth({ requestId, answers: types == null ? [] : [types], save: true })
    })
  })
  const vault = {
    get: () => saved,
    set: async (_id: string, secret: string) => void stored.push(secret)
  } as unknown as CredentialVault
  const profile = testProfile({ host: '127.0.0.1', port, username: 'someone', password: '' })
  const connection = new SshConnection(profile, vault, broker, 0, '/dev/null', async () => keys)
  cleanups.push(() => connection.disconnect())
  return { connection, asked, stored }
}

describe('signing in to a password session', () => {
  it('uses the key ssh would, without asking anything, where only keys are accepted', async () => {
    const { port, tried } = await serve({ accepts: ['publickey'] })
    const { connection, asked } = session(port, { keys: [identity(mine)] })
    await connection.connect()
    expect(connection.isConnected).toBe(true)
    expect(asked).toEqual([])
    expect(new Set(tried)).toEqual(new Set(['publickey']))
    expect(connection.signedInWith).toBe('SSH key mine')
  })

  it('goes on to the saved password when the server does not know the key', async () => {
    const { port, tried } = await serve({ accepts: ['publickey', 'password'] })
    const { connection, asked } = session(port, { saved: PASSWORD, keys: [identity(stranger)] })
    await connection.connect()
    expect(tried).toEqual(['publickey', 'password'])
    expect(connection.signedInWith).toBe('password')
    expect(asked).toEqual([])
  })

  it('asks for a password when none is saved, and keeps it once it has worked', async () => {
    const { port } = await serve({ accepts: ['publickey', 'password'] })
    const { connection, asked, stored } = session(port, { types: PASSWORD })
    await connection.connect()
    expect(asked).toHaveLength(1)
    await vi.waitFor(() => expect(stored).toEqual([PASSWORD]))
  })

  it('does not keep a password that did not work', async () => {
    const { port } = await serve({ accepts: ['password'] })
    const { connection, stored } = session(port, { types: 'wrong' })
    await expect(connection.connect()).rejects.toThrow(/Check the username, password or key/)
    expect(stored).toEqual([])
  })

  it('never offers a key to a server that takes only passwords', async () => {
    const { port, tried } = await serve({ accepts: ['password'] })
    const { connection } = session(port, { saved: PASSWORD, keys: [identity(mine)] })
    await connection.connect()
    expect(tried).toEqual(['password'])
  })

  it('answers a server that asks for the password interactively', async () => {
    const { port } = await serve({ accepts: ['keyboard-interactive'] })
    const saved = session(port, { saved: PASSWORD })
    await saved.connection.connect()
    expect(saved.asked).toEqual([])
    const typed = session(port, { types: PASSWORD })
    await typed.connection.connect()
    expect(typed.asked).toHaveLength(1)
    expect(typed.connection.signedInWith).toBe('password')
  })

  it('gives a server that wants a key and a password both', async () => {
    const { port } = await serve({ accepts: ['publickey', 'password'], both: true })
    const { connection } = session(port, { saved: PASSWORD, keys: [identity(mine)] })
    await connection.connect()
    expect(connection.signedInWith).toBe('SSH key mine and password')
  })

  it.each([
    [[], /only SSH keys, not passwords, and no usable SSH key was found/],
    [[identity(stranger)], /only SSH keys, not passwords, and it refused the SSH keys/]
  ])('says so when only a key will do, and does not ask for a password', async (keys, why) => {
    const { port, tried } = await serve({ accepts: ['publickey'] })
    const { connection, asked } = session(port, { saved: PASSWORD, keys, types: PASSWORD })
    await expect(connection.connect()).rejects.toThrow(why)
    expect(connection.message).toMatch(why)
    expect(asked).toEqual([])
    expect(tried).not.toContain('password')
  })

  it('still gets in by password when the server hangs up over the keys', async () => {
    const { port, tried } = await serve({ accepts: ['publickey', 'password'], maxTries: 2 })
    const keys = [identity(stranger), identity(newKey()), identity(newKey())]
    const { connection } = session(port, { saved: PASSWORD, keys })
    await connection.connect()
    expect(connection.isConnected).toBe(true)
    expect(tried).toEqual(['publickey', 'publickey', 'password'])
  })

  it('does not come back for more when the password itself is refused', async () => {
    const { port, tried } = await serve({ accepts: ['password'], maxTries: 1 })
    const { connection } = session(port, { saved: 'wrong' })
    await expect(connection.connect()).rejects.toThrow()
    expect(tried).toEqual(['password'])
  })

  it('is closed, not failed, when the password question is cancelled', async () => {
    const { port } = await serve({ accepts: ['password'] })
    const { connection } = session(port, { types: null })
    await expect(connection.connect()).rejects.toThrow('cancelled')
    expect(connection.status).toBe('closed')
    expect(connection.message).toBe('Cancelled.')
  })
})

describe('signing in to a private key session', () => {
  it('uses that key alone, and says which it was', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'moterm-keys-'))
    const connectWith = (key: { private: string }, name: string, port: number): SshConnection => {
      const profile = {
        ...testProfile({ host: '127.0.0.1', port, username: 'someone', password: '' }),
        auth: 'key' as const,
        privateKeyPath: join(dir, name)
      }
      writeFileSync(profile.privateKeyPath, key.private, { mode: 0o600 })
      const broker: PromptBroker = new PromptBroker((_channel, payload) => {
        const { requestId } = payload as { requestId: string }
        queueMicrotask(() => broker.resolveHostKey(requestId, true))
      })
      const vault = { get: () => undefined } as unknown as CredentialVault
      const others = async (): Promise<Identity[]> => [identity(mine)]
      const connection = new SshConnection(profile, vault, broker, 0, '/dev/null', others)
      cleanups.push(() => connection.disconnect())
      return connection
    }

    const { port } = await serve({ accepts: ['publickey'] })
    const right = connectWith(mine, 'work_key', port)
    await right.connect()
    expect(right.signedInWith).toBe('SSH key work_key')

    const wrong = connectWith(stranger, 'other_key', port)
    await expect(wrong.connect()).rejects.toThrow(/Check the username, password or key/)
    expect(wrong.status).toBe('error')
  })
})

describe('after signing in', () => {
  const connected = async (rules: ServerRules, keys: Identity[]) => {
    const server = await serve(rules)
    const { connection } = session(server.port, { saved: PASSWORD, keys })
    const closed = vi.fn()
    connection.on('closed', closed)
    await connection.connect()
    return { connection, closed, ...server }
  }

  it('announces a link that went away, as an error', async () => {
    const { connection, closed } = await connected({ accepts: ['password'] }, [])
    const socket = (connection as unknown as { client: { _sock: EventEmitter } }).client._sock
    socket.emit('error', Object.assign(new Error('read EADDRNOTAVAIL'), { code: 'EADDRNOTAVAIL' }))
    await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce())
    expect(connection.status).toBe('error')
    expect(connection.message).toMatch(/network went away/)
  })

  it('announces a server that hangs up, and a disconnect asked for here', async () => {
    const dropped = await connected({ accepts: ['password'] }, [])
    dropped.hangUp()
    await vi.waitFor(() => expect(dropped.closed).toHaveBeenCalledOnce())
    expect(dropped.connection.status).not.toBe('connected')

    const left = await connected({ accepts: ['password'] }, [])
    left.connection.disconnect()
    await vi.waitFor(() => expect(left.closed).toHaveBeenCalledOnce())
    expect(left.connection.status).toBe('closed')
  })

  it('is not announced as closed by the attempt it replaced', async () => {
    const keys = [identity(stranger), identity(newKey())]
    const { connection, closed } = await connected(
      { accepts: ['publickey', 'password'], maxTries: 2 },
      keys
    )
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(closed).not.toHaveBeenCalled()
    expect(connection.isConnected).toBe(true)
  })
})

describe('finding the keys ssh would use', () => {
  const settings = (files: string[]) => ({ files, only: false, agentSocket: undefined })

  it('reads what ssh -G prints', () => {
    const output = [
      'user someone',
      'identitiesonly yes',
      'identityagent "~/agent dir/sock"',
      'identityfile ~/.ssh/id_ed25519',
      'identityfile %d/keys/%h_%r'
    ].join('\n')
    expect(parseIdentitySettings(output, { d: '/home/me', h: 'box', r: 'someone' }, '/env')).toEqual({
      files: [join(homedir(), '.ssh/id_ed25519'), '/home/me/keys/box_someone'],
      only: true,
      agentSocket: join(homedir(), 'agent dir/sock')
    })
    expect(parseIdentitySettings('identityagent none', {}, '/env').agentSocket).toBeUndefined()
    expect(parseIdentitySettings('', {}, '/env').agentSocket).toBe('/env')
  })

  it('takes readable keys in order, once each, and leaves locked ones alone', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'moterm-keys-'))
    const put = async (name: string, text: string): Promise<string> => {
      await writeFile(join(dir, name), text)
      await chmod(join(dir, name), 0o600)
      return join(dir, name)
    }
    const files = [
      join(dir, 'missing'),
      await put('locked', newKey('secret').private),
      await put('junk', 'not a key'),
      await put('b', stranger.private),
      await put('a', mine.private),
      await put('a-again', mine.private)
    ]
    const found = await collectIdentities(settings(files))
    const publicOf = (key: { public: string }): string =>
      (utils.parseKey(key.public) as ParsedKey).getPublicSSH().toString('base64')
    expect(
      found.map(({ method: m }) =>
        m.type === 'publickey' ? m.key.getPublicSSH().toString('base64') : m.type
      )
    ).toEqual([publicOf(stranger), publicOf(mine)])
    expect(found.map((i) => i.label)).toEqual(['SSH key b', 'SSH key a'])
  })

  it('offers no more than five, so a password still fits in after them', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'moterm-keys-'))
    const files = await Promise.all(
      Array.from({ length: 7 }, async (_, i) => {
        await writeFile(join(dir, `k${i}`), newKey().private)
        return join(dir, `k${i}`)
      })
    )
    expect(await collectIdentities(settings(files))).toHaveLength(5)
  })

  it('signs in with a key only the agent can open', async () => {
    const dir = await mkdtemp('/tmp/moterm-agent-')
    const agentSocket = join(dir, 'sock')
    const pid = /SSH_AGENT_PID=(\d+)/.exec(String(execFileSync('ssh-agent', ['-s', '-a', agentSocket])))![1]
    cleanups.push(() => process.kill(Number(pid)))

    const file = join(dir, 'key')
    await writeFile(file, mine.private, { mode: 0o600 })
    execFileSync('ssh-add', [file], { env: { ...process.env, SSH_AUTH_SOCK: agentSocket }, stdio: 'ignore' })
    // From here on the file is locked, as a key with a passphrase is.
    await writeFile(file, newKey('secret').private)
    await writeFile(`${file}.pub`, mine.public)

    const keys = await collectIdentities({ files: [file], only: true, agentSocket })
    expect(keys.map((key) => key.method.type)).toEqual(['agent'])
    const { port } = await serve({ accepts: ['publickey'] })
    const { connection } = session(port, { keys })
    await connection.connect()
    expect(connection.isConnected).toBe(true)

    // Not one of the configured files, so only offered when others are allowed.
    expect(await collectIdentities({ files: [], only: true, agentSocket })).toHaveLength(0)
    expect(await collectIdentities({ files: [], only: false, agentSocket })).toHaveLength(1)
  })

  it('copes with an agent that is not there', async () => {
    const none = { files: [], only: false, agentSocket: '/nowhere/agent.sock' }
    expect(await collectIdentities(none)).toEqual([])
  })
})
