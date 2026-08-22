import { createHash, createHmac } from 'node:crypto'
import { appendFile, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { HostKeyVerdict } from '../../shared/types.js'

export interface KnownHostsEntry {
  /** Host patterns as written, e.g. ['10.0.0.1', '[example.com]:2222']. */
  patterns: string[]
  /** '|1|salt|hash' entries keep their hashed form here instead. */
  hashed?: { salt: Buffer; hash: Buffer }
  keyType: string
  /** base64 key blob exactly as stored. */
  key: string
  marker?: '@cert-authority' | '@revoked'
}

/** OpenSSH writes non-default ports as `[host]:port`. */
export function hostPattern(host: string, port: number): string {
  return port === 22 ? host : `[${host}]:${port}`
}

/** The `SHA256:...` fingerprint form OpenSSH prints, without base64 padding. */
export function fingerprint(keyBlob: Buffer): string {
  const digest = createHash('sha256').update(keyBlob).digest('base64')
  return `SHA256:${digest.replace(/=+$/, '')}`
}

/** Key type is the first length-prefixed string inside an SSH key blob. */
export function keyTypeFromBlob(keyBlob: Buffer): string {
  if (keyBlob.length < 4) return 'unknown'
  const length = keyBlob.readUInt32BE(0)
  if (length <= 0 || length > keyBlob.length - 4) return 'unknown'
  return keyBlob.subarray(4, 4 + length).toString('utf8')
}

export function parseKnownHosts(contents: string): KnownHostsEntry[] {
  const entries: KnownHostsEntry[] = []

  for (const rawLine of contents.split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue

    let fields = line.split(/\s+/)
    let marker: KnownHostsEntry['marker']
    const first = fields[0]
    if (first === '@cert-authority' || first === '@revoked') {
      marker = first
      fields = fields.slice(1)
    }

    const [hostField, keyType, key] = fields
    if (!hostField || !keyType || !key) continue

    const entry: KnownHostsEntry = { patterns: [], keyType, key }
    if (marker) entry.marker = marker

    if (hostField.startsWith('|1|')) {
      const [, , saltB64, hashB64] = hostField.split('|')
      if (!saltB64 || !hashB64) continue
      entry.hashed = { salt: Buffer.from(saltB64, 'base64'), hash: Buffer.from(hashB64, 'base64') }
    } else {
      entry.patterns = hostField.split(',')
    }

    entries.push(entry)
  }

  return entries
}

/** OpenSSH hashes a host as HMAC-SHA1(key = salt, message = host pattern). */
function hashedMatches(entry: KnownHostsEntry, pattern: string): boolean {
  if (!entry.hashed) return false
  const digest = createHmac('sha1', entry.hashed.salt).update(pattern).digest()
  return digest.equals(entry.hashed.hash)
}

/** Supports the `*` and `?` wildcards OpenSSH allows in host patterns. */
function patternMatches(candidate: string, pattern: string): boolean {
  if (!pattern.includes('*') && !pattern.includes('?')) return candidate === pattern
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  const regex = new RegExp(`^${escaped.replace(/\*/g, '.*').replace(/\?/g, '.')}$`)
  return regex.test(candidate)
}

export interface VerifyResult {
  verdict: HostKeyVerdict
  /** Entries that matched the host but carried a different key. */
  conflicting: KnownHostsEntry[]
}

/**
 * Compare a presented host key against known_hosts.
 *
 * 'match'   — the exact key is on file.
 * 'changed' — the host is on file with a different key of the same type.
 *             This is the case worth shouting about.
 * 'unknown' — never seen; the user is asked to accept it.
 */
export function verifyHostKey(
  entries: KnownHostsEntry[],
  host: string,
  port: number,
  keyBlob: Buffer
): VerifyResult {
  const pattern = hostPattern(host, port)
  const keyType = keyTypeFromBlob(keyBlob)
  const keyB64 = keyBlob.toString('base64')
  const conflicting: KnownHostsEntry[] = []

  for (const entry of entries) {
    if (entry.marker === '@cert-authority') continue

    const matchesHost = entry.hashed
      ? hashedMatches(entry, pattern) || (port === 22 && hashedMatches(entry, host))
      : entry.patterns.some((p) => patternMatches(pattern, p) || patternMatches(host, p))

    if (!matchesHost) continue

    if (entry.marker === '@revoked' && entry.key === keyB64) {
      return { verdict: 'changed', conflicting: [entry] }
    }
    if (entry.key === keyB64 && entry.keyType === keyType) {
      return { verdict: 'match', conflicting: [] }
    }
    if (entry.keyType === keyType) conflicting.push(entry)
  }

  return { verdict: conflicting.length > 0 ? 'changed' : 'unknown', conflicting }
}

export function defaultKnownHostsPath(): string {
  return join(homedir(), '.ssh', 'known_hosts')
}

export async function loadKnownHosts(file = defaultKnownHostsPath()): Promise<KnownHostsEntry[]> {
  try {
    return parseKnownHosts(await readFile(file, 'utf8'))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      console.error('[hostkeys] could not read known_hosts:', err)
    }
    return []
  }
}

/**
 * Append an accepted key in OpenSSH's own format, so the entry is equally
 * usable by `ssh` on the command line.
 */
export async function appendKnownHost(
  host: string,
  port: number,
  keyBlob: Buffer,
  file = defaultKnownHostsPath()
): Promise<void> {
  const line = `${hostPattern(host, port)} ${keyTypeFromBlob(keyBlob)} ${keyBlob.toString('base64')}\n`
  await appendFile(file, line, { mode: 0o600 })
}
