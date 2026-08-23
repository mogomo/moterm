import { describe, expect, it } from 'vitest'
import {
  basename,
  displayName,
  displayPath,
  displayText,
  isSafeRemotePath
} from '../src/shared/names.js'
import { isSafeRemoteName } from '../src/main/sftp/service.js'

/**
 * Names and paths that came from a server are untrusted everywhere, not just on
 * the way to disk.
 *
 * The SFTP layer has always refused to *write* such a name. What is new is that
 * the same strings are now printed: in the overlay on every terminal pane, in
 * the "Send to…" menu, and in the panel that says which file is about to go
 * where. A name carrying escape sequences printed into any of those could
 * rewrite the very line whose job is to tell the truth about the transfer — so
 * one rule covers both, and this is it.
 */

const ESC = String.fromCharCode(27)

describe('the rule the SFTP layer and the renderer share', () => {
  it('is one implementation, reachable from both sides', async () => {
    // The main process re-exports it rather than keeping a copy: two copies is
    // one copy that can drift, and the drift would be a hole.
    const shared = await import('../src/shared/names.js')
    expect(isSafeRemoteName).toBe(shared.isSafeRemoteName)
  })
})

describe('paths a shell reports about itself', () => {
  it('accepts ordinary absolute paths', () => {
    for (const path of ['/', '/srv', '/srv/app', '/Users/mo/My Files', '/tmp/ünïcode-名前']) {
      expect(isSafeRemotePath(path), path).toBe(true)
    }
  })

  it('rejects anything that is not plainly absolute', () => {
    for (const path of ['', 'srv/app', './srv', '~/srv']) {
      expect(isSafeRemotePath(path), path).toBe(false)
    }
  })

  it('rejects traversal, whatever it is buried in', () => {
    for (const path of ['/srv/../etc', '/../etc', '/srv/./app', '/a/../../b']) {
      expect(isSafeRemotePath(path), path).toBe(false)
    }
  })

  it('rejects control characters anywhere in the path', () => {
    expect(isSafeRemotePath(`/tmp/${ESC}[2K`)).toBe(false)
    expect(isSafeRemotePath('/tmp/two\nlines')).toBe(false)
    expect(isSafeRemotePath('/tmp/nul\u0000')).toBe(false)
  })
})

describe('what is actually printed', () => {
  it('shows an ordinary name as itself', () => {
    expect(displayName('notes.txt')).toBe('notes.txt')
    expect(displayPath('/srv/app')).toBe('/srv/app')
  })

  it('says a name is unsafe rather than tidying it into something plausible', () => {
    // Repairing it would name a different file from the one the listing gave,
    // and quietly acting on a different file is the failure being prevented.
    expect(displayName('../../etc/passwd')).toBe('(unsafe name)')
    expect(displayName(`red${ESC}[31m`)).toBe('(unsafe name)')
    expect(displayPath('/srv/../root')).toBe('(unsafe path)')
  })

  it('flattens control characters out of everything else it shows', () => {
    expect(displayText(`web${ESC}[2K-01`)).toBe('web[2K-01')
    expect(displayText('two\nlines')).toBe('twolines')
  })

  it('shortens a line too long to belong in a menu', () => {
    const long = 'h'.repeat(200)
    expect(displayText(long, 20)).toHaveLength(20)
    expect(displayText(long, 20).endsWith('…')).toBe(true)
  })

  it('takes the last segment of a path, trailing slashes and all', () => {
    expect(basename('/srv/app/config.yml')).toBe('config.yml')
    expect(basename('/srv/app/')).toBe('app')
    expect(basename('bare.txt')).toBe('bare.txt')
  })
})
