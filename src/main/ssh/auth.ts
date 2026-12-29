import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { utils as sshUtils, type AnyAuthMethod, type ConnectConfig } from 'ssh2'
import type { ServerProfile } from '../../shared/types.js'
import type { CredentialVault } from '../store/credentials.js'
import type { Identity } from './identities.js'
import type { PromptBroker } from './prompts.js'

/** Expand a leading `~` the way a shell would. */
export function expandHome(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/')) return join(homedir(), path.slice(2))
  return path
}

export class AuthCancelled extends Error {
  constructor() {
    super('Authentication cancelled.')
    this.name = 'AuthCancelled'
  }
}

export interface ResolvedAuth {
  config: Pick<ConnectConfig, 'privateKey' | 'passphrase' | 'agent'>
}

/**
 * Turn a saved profile into the credentials ssh2 needs, prompting the user only
 * for what is missing. A password session is left to `PasswordSignIn`. Secrets are read from the vault here in the main process
 * and never travel to the renderer.
 */
export async function resolveAuth(
  profile: ServerProfile,
  vault: CredentialVault,
  broker: PromptBroker
): Promise<ResolvedAuth> {
  switch (profile.auth) {
    case 'agent': {
      const agent = process.env['SSH_AUTH_SOCK']
      if (!agent) {
        throw new Error(
          'No SSH agent is running (SSH_AUTH_SOCK is unset). Start one, or switch this session to key or password authentication.'
        )
      }
      return { config: { agent } }
    }

    case 'key': {
      if (!profile.privateKeyPath) throw new Error('No private key is configured for this session.')
      const keyPath = expandHome(profile.privateKeyPath)
      if (!isAbsolute(keyPath)) throw new Error(`Private key path must be absolute: ${keyPath}`)

      let privateKey: Buffer
      try {
        privateKey = await readFile(keyPath)
      } catch {
        throw new Error(`Could not read the private key at ${keyPath}.`)
      }

      // parseKey tells us whether a passphrase is needed before we try to connect.
      let passphrase = vault.get(profile.id)
      if (needsPassphrase(privateKey, passphrase)) {
        const response = await broker.askAuth({
          profileId: profile.id,
          title: `Passphrase for ${profile.name}`,
          instructions: `The key ${profile.privateKeyPath} is encrypted.`,
          fields: [{ prompt: 'Key passphrase:', echo: false }],
          offerToSave: true
        })
        const answer = response.answers[0]
        if (answer === undefined) throw new AuthCancelled()
        passphrase = answer
        if (response.save) await vault.set(profile.id, passphrase)
      }

      const config: ResolvedAuth['config'] = { privateKey }
      if (passphrase) config.passphrase = passphrase
      return { config }
    }

    case 'password':
    default:
      // Decided with the server, once it has said what it accepts.
      return { config: {} }
  }
}

/**
 * Signing in to a "Password" session the way the `ssh` command does.
 *
 * The server is asked what it accepts before anything is offered. Where it
 * takes keys, the ones `ssh` would use are tried first; the password is used,
 * and asked for if none is saved, only where the server takes passwords. So a
 * session that works in Terminal works here, and nobody is asked for a
 * password the server was never going to look at.
 */
export class PasswordSignIn {
  /** What the server last said it would accept. */
  private accepted: readonly string[] = []
  private readonly keys: Identity[]
  private readonly used = new Set<string>()
  private password: string | undefined
  private unsaved: string | undefined
  private offered = 0
  /** What is being tried now, and what the server took but found not enough. */
  private current = 'no password or key'
  private readonly passed: string[] = []

  constructor(
    private readonly profile: ServerProfile,
    private readonly vault: CredentialVault,
    /** Put a question to the user, for as long as that takes. */
    private readonly ask: PromptBroker['askAuth'],
    private readonly answerServer: (
      instructions: string,
      prompts: { prompt: string; echo?: boolean }[],
      password: string | undefined
    ) => Promise<string[]>,
    keys: readonly Identity[]
  ) {
    this.keys = [...keys]
  }

  /** The next thing to try, or false when there is nothing left. */
  async next(accepted: readonly string[] | null, partly = false): Promise<AnyAuthMethod | false> {
    const { username } = this.profile
    // Not a real attempt: refusing it is how a server lists what it accepts.
    if (!accepted) return { type: 'none', username }
    this.accepted = accepted
    if (partly) this.passed.push(this.current)

    if (accepted.includes('publickey')) {
      const key = this.keys.shift()
      if (key) {
        this.offered += 1
        this.current = key.label
        return { ...key.method, username }
      }
    }
    if (accepted.includes('password') && !this.used.has('password')) {
      this.used.add('password')
      this.current = 'password'
      return { type: 'password', username, password: await this.findPassword() }
    }
    if (accepted.includes('keyboard-interactive') && !this.used.has('keyboard-interactive')) {
      this.used.add('keyboard-interactive')
      this.current = 'answers to the server'
      return {
        type: 'keyboard-interactive',
        username,
        prompt: (_name, instructions, _lang, prompts, finish) => {
          if (isPasswordQuestion(prompts)) this.current = 'password'
          const password = this.password ?? this.vault.get(this.profile.id)
          void this.answerServer(instructions, prompts, password).then(finish)
        }
      }
    }
    return false
  }

  /** A password is worth keeping once it has worked. */
  async succeeded(): Promise<void> {
    if (this.unsaved !== undefined) await this.vault.set(this.profile.id, this.unsaved)
  }

  /** "SSH key id_ed25519", "password", or both where the server wants both. */
  get signedInWith(): string {
    return [...this.passed, this.current].join(' and ')
  }

  /** Whether the server may have hung up over the keys, before the password had its turn. */
  get stoppedAtKeys(): boolean {
    return this.offered > 0 && this.used.size === 0
  }

  /** Why nothing worked, when that is not simply a wrong password. */
  get explanation(): string | null {
    if (!this.accepted.includes('publickey') || this.used.size > 0) return null
    const what = this.offered > 0 ? 'it refused the SSH keys on this Mac' : 'no usable SSH key was found on this Mac'
    return (
      `This server accepts only SSH keys, not passwords, and ${what}. Add your public key to ` +
      'the server, or edit this session and choose the right private key.'
    )
  }

  private async findPassword(): Promise<string> {
    this.password = this.vault.get(this.profile.id)
    if (this.password !== undefined) return this.password

    const response = await this.ask({
      profileId: this.profile.id,
      title: `Password for ${this.profile.username}@${this.profile.host}`,
      fields: [{ prompt: 'Password:', echo: false }],
      offerToSave: true
    })
    const answer = response.answers[0]
    if (answer === undefined) throw new AuthCancelled()
    this.password = answer
    if (response.save) this.unsaved = answer
    return answer
  }
}

/** The server is just asking for the password. */
export function isPasswordQuestion(prompts: readonly { prompt: string }[]): boolean {
  return prompts.length === 1 && /password/i.test(prompts[0]!.prompt)
}

/** True when the key is encrypted and the passphrase we hold does not open it. */
function needsPassphrase(privateKey: Buffer, passphrase: string | undefined): boolean {
  const parsed = passphrase
    ? sshUtils.parseKey(privateKey, passphrase)
    : sshUtils.parseKey(privateKey)
  return parsed instanceof Error
}
