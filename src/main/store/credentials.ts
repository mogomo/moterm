import { join } from 'node:path'
import { app, safeStorage } from 'electron'
import { readJsonFile, writeJsonFile } from './json-file.js'

interface VaultShape {
  version: 1
  /** profileId -> base64 of safeStorage ciphertext. */
  secrets: Record<string, string>
}

const EMPTY: VaultShape = { version: 1, secrets: {} }

/**
 * Password and passphrase storage.
 *
 * Values are encrypted with Electron `safeStorage`, whose key lives in the
 * macOS Keychain (DPAPI on Windows, libsecret on Linux). Only ciphertext is
 * written to disk, and plaintext never leaves the main process — the renderer
 * can store and clear secrets but has no channel to read one back.
 */
export class CredentialVault {
  private readonly file: string
  private vault: VaultShape = EMPTY

  constructor(userDataPath = app.getPath('userData')) {
    this.file = join(userDataPath, 'credentials.enc.json')
  }

  async load(): Promise<void> {
    this.vault = await readJsonFile<VaultShape>(this.file, structuredClone(EMPTY))
  }

  /** False when the OS keyring is unavailable; callers must not persist secrets. */
  isAvailable(): boolean {
    return safeStorage.isEncryptionAvailable()
  }

  has(profileId: string): boolean {
    return Object.hasOwn(this.vault.secrets, profileId)
  }

  /** Ids that currently hold a secret — used to derive `hasStoredSecret`. */
  ids(): Set<string> {
    return new Set(Object.keys(this.vault.secrets))
  }

  async set(profileId: string, secret: string): Promise<void> {
    if (!this.isAvailable()) {
      throw new Error(
        'The system keyring is unavailable, so the password cannot be stored securely.'
      )
    }
    this.vault.secrets[profileId] = safeStorage.encryptString(secret).toString('base64')
    await this.persist()
  }

  /** Returns the plaintext secret, or undefined if none is stored. Main process only. */
  get(profileId: string): string | undefined {
    const cipher = this.vault.secrets[profileId]
    if (!cipher) return undefined
    try {
      return safeStorage.decryptString(Buffer.from(cipher, 'base64'))
    } catch (err) {
      console.error(`[vault] could not decrypt secret for ${profileId}:`, err)
      return undefined
    }
  }

  async clear(profileId: string): Promise<void> {
    if (!Object.hasOwn(this.vault.secrets, profileId)) return
    delete this.vault.secrets[profileId]
    await this.persist()
  }

  private async persist(): Promise<void> {
    await writeJsonFile(this.file, this.vault)
  }
}
