import { describe, expect, it } from 'vitest'
import { isSafeRemoteName } from '../src/main/sftp/service.js'

/**
 * A directory listing is attacker-controlled if the server is hostile or
 * compromised. Names that traverse out of the listed directory must never reach
 * a local write path — this is what stops a malicious server dropping a file
 * into ~/.ssh during an ordinary folder download.
 */
describe('isSafeRemoteName', () => {
  it('accepts ordinary filenames', () => {
    for (const name of [
      'notes.txt',
      '.bashrc',
      'file with spaces.log',
      'ünïcode-名前.dat',
      '...weird-but-fine',
      '-leading-dash'
    ]) {
      expect(isSafeRemoteName(name), name).toBe(true)
    }
  })

  it('rejects traversal and separators', () => {
    for (const name of [
      '..',
      '.',
      '',
      '../evil',
      '../../../../etc/passwd',
      'nested/child',
      'a/../../escape',
      '/absolute',
      'windows\\style',
      '..\\..\\evil'
    ]) {
      expect(isSafeRemoteName(name), name).toBe(false)
    }
  })

  it('rejects control characters and NUL smuggling', () => {
    expect(isSafeRemoteName('bad\u0000name')).toBe(false)
    expect(isSafeRemoteName('line\nbreak')).toBe(false)
    expect(isSafeRemoteName('tab\tchar')).toBe(false)
    expect(isSafeRemoteName('esc\u001b[31m')).toBe(false)
    expect(isSafeRemoteName('del\u007f')).toBe(false)
  })
})
