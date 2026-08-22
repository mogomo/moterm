import { describe, expect, it } from 'vitest'
import type { SftpEntry } from '../../src/shared/types.js'
import {
  DEFAULT_SORT,
  nextSort,
  sortEntries,
  sortIndicator,
  sortTooltip
} from '../../src/renderer/src/lib/sftp-sort.js'

function entry(partial: Partial<SftpEntry> & { name: string }): SftpEntry {
  return {
    path: `/srv/${partial.name}`,
    kind: 'file',
    size: 0,
    mode: 0o100644,
    modifiedAt: 0,
    ...partial
  }
}

const FILES: SftpEntry[] = [
  entry({ name: 'zebra.log', size: 10, modifiedAt: 3000 }),
  entry({ name: 'archive', kind: 'directory', size: 4096, modifiedAt: 1000 }),
  entry({ name: 'Alpha.txt', size: 500, modifiedAt: 2000 }),
  entry({ name: 'backup', kind: 'directory', size: 4096, modifiedAt: 5000 }),
  entry({ name: 'notes.md', size: 30, modifiedAt: 4000 })
]

const names = (entries: SftpEntry[]): string[] => entries.map((e) => e.name)

/**
 * Clicking a column heading sorts the folder on it, and clicking the same one
 * again turns the order round. Whatever is being sorted on, the folders stay
 * together at the top — they are what the list is navigated with.
 */
describe('sorting the file list', () => {
  it('keeps folders above files whichever column is chosen', () => {
    for (const key of ['name', 'size', 'modified'] as const) {
      for (const direction of ['asc', 'desc'] as const) {
        const sorted = sortEntries(FILES, { key, direction })
        expect(names(sorted).slice(0, 2).sort()).toEqual(['archive', 'backup'])
      }
    }
  })

  it('sorts by name without minding case, and reverses on a second click', () => {
    expect(names(sortEntries(FILES, DEFAULT_SORT))).toEqual([
      'archive',
      'backup',
      'Alpha.txt',
      'notes.md',
      'zebra.log'
    ])

    const reversed = nextSort(DEFAULT_SORT, 'name')
    expect(reversed).toEqual({ key: 'name', direction: 'desc' })
    expect(names(sortEntries(FILES, reversed)).slice(2)).toEqual([
      'zebra.log',
      'notes.md',
      'Alpha.txt'
    ])
  })

  it('compares digits in a name as numbers', () => {
    const logs = [entry({ name: 'log10' }), entry({ name: 'log2' }), entry({ name: 'log1' })]
    expect(names(sortEntries(logs, DEFAULT_SORT))).toEqual(['log1', 'log2', 'log10'])
  })

  it('starts a size or date sort at the interesting end', () => {
    // Asked about because something is unusually big, or unusually recent.
    expect(nextSort(DEFAULT_SORT, 'size')).toEqual({ key: 'size', direction: 'desc' })
    expect(nextSort(DEFAULT_SORT, 'modified')).toEqual({ key: 'modified', direction: 'desc' })

    expect(names(sortEntries(FILES, { key: 'size', direction: 'desc' })).slice(2)).toEqual([
      'Alpha.txt',
      'notes.md',
      'zebra.log'
    ])
    expect(names(sortEntries(FILES, { key: 'modified', direction: 'desc' })).slice(2)).toEqual([
      'notes.md',
      'zebra.log',
      'Alpha.txt'
    ])
  })

  it('leaves the array it was given alone', () => {
    const before = names(FILES)
    sortEntries(FILES, { key: 'size', direction: 'asc' })
    expect(names(FILES)).toEqual(before)
  })

  it('falls back to the name when two entries tie', () => {
    const tied = [
      entry({ name: 'b.txt', size: 100, modifiedAt: 7 }),
      entry({ name: 'a.txt', size: 100, modifiedAt: 7 })
    ]
    for (const direction of ['asc', 'desc'] as const) {
      expect(names(sortEntries(tied, { key: 'size', direction }))).toEqual(['a.txt', 'b.txt'])
    }
  })

  it('marks only the column being sorted on, and says what a click will do', () => {
    const sort = { key: 'size', direction: 'desc' } as const
    expect(sortIndicator(sort, 'size')).toBe('▼')
    expect(sortIndicator(sort, 'name')).toBe('')

    expect(sortTooltip(sort, 'size')).toContain('largest first')
    expect(sortTooltip(sort, 'size')).toContain('smallest first')
    expect(sortTooltip(sort, 'modified')).toBe('Sort by date modified (newest first)')
  })
})
