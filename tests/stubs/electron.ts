/**
 * Stand-in for the `electron` module under vitest, which runs in plain Node
 * where the real module does not exist. Only the surface the main-process
 * modules touch is implemented.
 */
import { tmpdir } from 'node:os'

let encryptionAvailable = true

export const app = {
  getPath: (name: string): string => (name === 'userData' ? tmpdir() : tmpdir()),
  getName: (): string => 'MOTERM',
  isPackaged: false
}

/** Reversible stand-in for the OS keyring — enough to exercise vault logic. */
export const safeStorage = {
  isEncryptionAvailable: (): boolean => encryptionAvailable,
  encryptString: (plain: string): Buffer => Buffer.from(`enc:${plain}`, 'utf8'),
  decryptString: (cipher: Buffer): string => {
    const text = cipher.toString('utf8')
    if (!text.startsWith('enc:')) throw new Error('bad ciphertext')
    return text.slice(4)
  }
}

export const BrowserWindow = {
  getAllWindows: (): unknown[] => []
}

export const ipcMain = {
  handle: (): void => {}
}

/** Test helper: simulate a machine with no usable keyring. */
export function __setEncryptionAvailable(value: boolean): void {
  encryptionAvailable = value
}
