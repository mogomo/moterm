import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { CredentialVault } from '../src/main/store/credentials.js'
import { __setEncryptionAvailable } from './stubs/electron.js'

async function freshVault(): Promise<{ vault: CredentialVault; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'moterm-vault-'))
  const vault = new CredentialVault(dir)
  await vault.load()
  return { vault, dir }
}

describe('CredentialVault', () => {
  afterEach(() => __setEncryptionAvailable(true))

  it('round-trips a secret and persists it across reloads', async () => {
    const { vault, dir } = await freshVault()
    await vault.set('profile-1', 'hunter2')

    expect(vault.get('profile-1')).toBe('hunter2')
    expect(vault.has('profile-1')).toBe(true)

    const reloaded = new CredentialVault(dir)
    await reloaded.load()
    expect(reloaded.get('profile-1')).toBe('hunter2')
  })

  it('never writes the plaintext secret to disk', async () => {
    const { vault, dir } = await freshVault()
    await vault.set('profile-1', 'super-secret-password')

    const raw = await readFile(join(dir, 'credentials.enc.json'), 'utf8')
    expect(raw).not.toContain('super-secret-password')
  })

  it('refuses to store anything when the keyring is unavailable', async () => {
    const { vault } = await freshVault()
    __setEncryptionAvailable(false)

    await expect(vault.set('profile-1', 'hunter2')).rejects.toThrow(/keyring is unavailable/i)
    expect(vault.has('profile-1')).toBe(false)
  })

  it('clears a secret and reports unknown ids as absent', async () => {
    const { vault } = await freshVault()
    await vault.set('profile-1', 'hunter2')
    await vault.clear('profile-1')

    expect(vault.has('profile-1')).toBe(false)
    expect(vault.get('profile-1')).toBeUndefined()
    expect(vault.get('never-existed')).toBeUndefined()
    await expect(vault.clear('never-existed')).resolves.toBeUndefined()
  })

  it('exposes the id set used to derive hasStoredSecret', async () => {
    const { vault } = await freshVault()
    await vault.set('a', 'x')
    await vault.set('b', 'y')

    expect([...vault.ids()].sort()).toEqual(['a', 'b'])
  })
})
