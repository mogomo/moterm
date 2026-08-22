import { describe, expect, it } from 'vitest'
import type { SftpEntry } from '../../src/shared/types.js'
import {
  entryTooltip,
  formatMode,
  formatSize,
  kindLabel
} from '../../src/renderer/src/lib/sftp-entry.js'

const file = (patch: Partial<SftpEntry> = {}): SftpEntry => ({
  name: 'notes.txt',
  path: '/home/mo/notes.txt',
  kind: 'file',
  size: 2048,
  mode: 0o644,
  modifiedAt: 0,
  owner: 'mo',
  group: 'staff',
  ...patch
})

describe('formatting a remote file', () => {
  it('writes sizes the way ls -h does', () => {
    expect(formatSize(512)).toBe('512 B')
    expect(formatSize(2048)).toBe('2.0 KB')
    expect(formatSize(20 * 1024 * 1024)).toBe('20 MB')
  })

  it('writes the mode bits as a permission string', () => {
    expect(formatMode(0o644)).toBe('rw-r--r--')
    expect(formatMode(0o755)).toBe('rwxr-xr-x')
    expect(formatMode(0)).toBe('---------')
  })

  it('names what an entry is, including where a symlink points', () => {
    expect(kindLabel(file())).toBe('File')
    expect(kindLabel(file({ kind: 'directory' }))).toBe('Folder')
    expect(kindLabel(file({ kind: 'symlink', linkTarget: 'directory' }))).toBe(
      'Symlink to directory'
    )
  })
})

describe('the hover text for a row', () => {
  it('leads with the name and the full path, which the columns truncate', () => {
    const [name, path] = entryTooltip(file()).split('\n')
    expect(name).toBe('notes.txt')
    expect(path).toBe('/home/mo/notes.txt')
  })

  it('spells out the details the row has no room for', () => {
    expect(entryTooltip(file(), 'Aug 20, 14:20')).toContain(
      'File · 2.0 KB · rw-r--r-- · mo:staff · Aug 20, 14:20'
    )
  })

  it('leaves the size off a folder, which does not have a meaningful one', () => {
    const details = entryTooltip(file({ kind: 'directory', name: 'src', path: '/home/mo/src' }))
    expect(details).toContain('/home/mo/src')
    expect(details).not.toContain('2.0 KB')
  })

  it('says nothing about an owner the server did not name', () => {
    expect(entryTooltip(file({ owner: undefined, group: undefined }))).not.toContain('::')
  })
})
