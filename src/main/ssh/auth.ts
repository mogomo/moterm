import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { utils as sshUtils, type ConnectConfig } from 'ssh2'
import type { ServerProfile } from '../../shared/types.js'
import type { CredentialVault } from '../store/credentials.js'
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
  config: Pick<ConnectConfig, 'password' | 'privateKey' | 'passphrase' | 'agent'>
  /** Password to reuse when the server falls back to keyboard-interactive. */
  password?: string
}

/**
 * Turn a saved profile into the credentials ssh2 needs, prompting the user only
 * for what is missing. Secrets are read from the vault here in the main process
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
    default: {
      let password = vault.get(profile.id)
      if (password === undefined) {
        const response = await broker.askAuth({
          profileId: profile.id,
          title: `Password for ${profile.username}@${profile.host}`,
          fields: [{ prompt: 'Password:', echo: false }],
          offerToSave: true
        })
        const answer = response.answers[0]
        if (answer === undefined) throw new AuthCancelled()
        password = answer
        if (response.save) await vault.set(profile.id, password)
      }
      return { config: { password }, password }
    }
  }
}

/** True when the key is encrypted and the passphrase we hold does not open it. */
function needsPassphrase(privateKey: Buffer, passphrase: string | undefined): boolean {
  const parsed = passphrase
    ? sshUtils.parseKey(privateKey, passphrase)
    : sshUtils.parseKey(privateKey)
  return parsed instanceof Error
}
