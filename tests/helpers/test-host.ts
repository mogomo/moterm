import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ServerProfile } from '../../src/shared/types.js'

export interface TestHost {
  host: string
  port: number
  username: string
  password: string
}

/**
 * Credentials for the live integration tests, read from `test-host.env` in the
 * repo root. That file is git-ignored and should be mode 600; it is never part
 * of the repository. Returns null when it is absent, so the suite skips rather
 * than failing on a machine with no test server to talk to.
 *
 * Format is `Key: value` per line — Host, User, Password, and optionally Port.
 */
export function loadTestHost(): TestHost | null {
  const file = join(process.cwd(), 'test-host.env')
  let raw: string
  try {
    raw = readFileSync(file, 'utf8')
  } catch {
    return null
  }

  const values = new Map<string, string>()
  for (const line of raw.split('\n')) {
    const index = line.indexOf(':')
    if (index === -1) continue
    values.set(line.slice(0, index).trim().toLowerCase(), line.slice(index + 1).trim())
  }

  const host = values.get('host')
  const username = values.get('user') ?? values.get('username')
  const password = values.get('password')
  if (!host || !username || !password) return null

  return { host, username, password, port: Number(values.get('port') ?? 22) }
}

export function testProfile(target: TestHost): ServerProfile {
  return {
    id: 'integration-test-profile',
    name: 'Integration test host',
    host: target.host,
    port: target.port,
    username: target.username,
    auth: 'password',
    hasStoredSecret: true,
    groupId: null,
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString()
  }
}

/** The live tests sign in with the password, whatever keys this Mac has. */
export const noKeys = async (): Promise<[]> => []
