import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  appendKnownHost,
  fingerprint,
  hostPattern,
  keyTypeFromBlob,
  loadKnownHosts,
  parseKnownHosts,
  verifyHostKey
} from '../src/main/ssh/hostkeys.js'

/**
 * Fixtures produced by real ssh-keygen output, so the parser is checked against
 * what OpenSSH actually writes rather than against my own assumptions.
 *
 *   ssh-keygen -t ed25519 -f fixkey
 *   ssh-keygen -H -f known_hosts     (to produce the hashed form)
 *
 * The address is from 192.0.2.0/24 (RFC 5737 TEST-NET-1), reserved for
 * documentation. Never put a real host in a fixture: it ends up in git history.
 */
const KEY_B64 = 'AAAAC3NzaC1lZDI1NTE5AAAAIBndW0nFXHOYFfQnM/frB/6AvGCGP6OQWmu4b5iZwfMC'
const KEY = Buffer.from(KEY_B64, 'base64')
const KEY_FINGERPRINT = 'SHA256:DTfnt7q8GPm5Kg+AVA64YoCNlKLHFtoeq/yFeULqoYQ'
const HASHED_LINE = `|1|A6d00NGOUmbr6JXvN84EeN0T8Yc=|7w8CAoLQW7AIvIfGZ5DEQGCIj3c= ssh-ed25519 ${KEY_B64}`

/** A different key of the same type, for the "host key changed" case. */
const OTHER_KEY = (() => {
  const copy = Buffer.from(KEY)
  copy[copy.length - 1] = (copy[copy.length - 1]! + 1) % 256
  return copy
})()

describe('key blob helpers', () => {
  it('reads the key type out of the blob', () => {
    expect(keyTypeFromBlob(KEY)).toBe('ssh-ed25519')
    expect(keyTypeFromBlob(Buffer.alloc(2))).toBe('unknown')
  })

  it('produces the same SHA256 fingerprint as ssh-keygen -l', () => {
    expect(fingerprint(KEY)).toBe(KEY_FINGERPRINT)
  })

  it('brackets the host only for non-default ports, like OpenSSH', () => {
    expect(hostPattern('192.0.2.10', 22)).toBe('192.0.2.10')
    expect(hostPattern('192.0.2.10', 2222)).toBe('[192.0.2.10]:2222')
  })
})

describe('parseKnownHosts', () => {
  it('skips comments and blank lines', () => {
    const entries = parseKnownHosts(`# a comment\n\n   \nhost ssh-ed25519 ${KEY_B64}\n`)
    expect(entries).toHaveLength(1)
    expect(entries[0]?.patterns).toEqual(['host'])
  })

  it('reads comma-separated host lists', () => {
    const entries = parseKnownHosts(`a.example.com,10.0.0.1,[b.example.com]:2222 ssh-rsa AAAA\n`)
    expect(entries[0]?.patterns).toEqual(['a.example.com', '10.0.0.1', '[b.example.com]:2222'])
  })

  it('keeps @cert-authority and @revoked markers', () => {
    const entries = parseKnownHosts(
      `@cert-authority *.example.com ssh-rsa AAAA\n@revoked bad.example.com ssh-ed25519 ${KEY_B64}\n`
    )
    expect(entries[0]?.marker).toBe('@cert-authority')
    expect(entries[1]?.marker).toBe('@revoked')
  })

  it('decodes hashed entries', () => {
    const entries = parseKnownHosts(HASHED_LINE)
    expect(entries[0]?.hashed).toBeDefined()
    expect(entries[0]?.patterns).toEqual([])
  })
})

describe('verifyHostKey', () => {
  it('matches a plain entry', () => {
    const entries = parseKnownHosts(`192.0.2.10 ssh-ed25519 ${KEY_B64}\n`)
    expect(verifyHostKey(entries, '192.0.2.10', 22, KEY).verdict).toBe('match')
  })

  it('matches an ssh-keygen -H hashed entry', () => {
    // Proves the HMAC-SHA1 hashing agrees with OpenSSH's own output.
    const entries = parseKnownHosts(HASHED_LINE)
    expect(verifyHostKey(entries, '192.0.2.10', 22, KEY).verdict).toBe('match')
  })

  it('reports an unseen host as unknown', () => {
    const entries = parseKnownHosts(`other.example.com ssh-ed25519 ${KEY_B64}\n`)
    expect(verifyHostKey(entries, '192.0.2.10', 22, KEY).verdict).toBe('unknown')
    expect(verifyHostKey([], '192.0.2.10', 22, KEY).verdict).toBe('unknown')
  })

  it('flags a changed key for a known host', () => {
    const entries = parseKnownHosts(`192.0.2.10 ssh-ed25519 ${KEY_B64}\n`)
    const result = verifyHostKey(entries, '192.0.2.10', 22, OTHER_KEY)
    expect(result.verdict).toBe('changed')
    expect(result.conflicting).toHaveLength(1)
  })

  it('treats a revoked key as changed rather than trusted', () => {
    const entries = parseKnownHosts(`@revoked 192.0.2.10 ssh-ed25519 ${KEY_B64}\n`)
    expect(verifyHostKey(entries, '192.0.2.10', 22, KEY).verdict).toBe('changed')
  })

  it('does not accept a key recorded for a different port', () => {
    const entries = parseKnownHosts(`[192.0.2.10]:2222 ssh-ed25519 ${KEY_B64}\n`)
    expect(verifyHostKey(entries, '192.0.2.10', 22, KEY).verdict).toBe('unknown')
    expect(verifyHostKey(entries, '192.0.2.10', 2222, KEY).verdict).toBe('match')
  })

  it('honours wildcard host patterns', () => {
    const entries = parseKnownHosts(`*.example.com ssh-ed25519 ${KEY_B64}\n`)
    expect(verifyHostKey(entries, 'node1.example.com', 22, KEY).verdict).toBe('match')
    expect(verifyHostKey(entries, 'node1.other.com', 22, KEY).verdict).toBe('unknown')
  })

  it('ignores certificate-authority lines when matching a plain key', () => {
    const entries = parseKnownHosts(`@cert-authority *.example.com ssh-ed25519 ${KEY_B64}\n`)
    expect(verifyHostKey(entries, 'node1.example.com', 22, KEY).verdict).toBe('unknown')
  })
})

describe('appendKnownHost', () => {
  it('writes a line OpenSSH itself can read back', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'moterm-kh-'))
    const file = join(dir, 'known_hosts')
    await writeFile(file, '')

    await appendKnownHost('192.0.2.10', 2222, KEY, file)

    const raw = await readFile(file, 'utf8')
    expect(raw.trim()).toBe(`[192.0.2.10]:2222 ssh-ed25519 ${KEY_B64}`)

    const entries = await loadKnownHosts(file)
    expect(verifyHostKey(entries, '192.0.2.10', 2222, KEY).verdict).toBe('match')
  })

  it('returns an empty list when known_hosts does not exist', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'moterm-kh-'))
    await expect(loadKnownHosts(join(dir, 'nope'))).resolves.toEqual([])
  })
})
