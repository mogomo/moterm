/**
 * How the file list is ordered, and what clicking a column heading does to it.
 *
 * Folders always come first, whichever column is being sorted on. That is what
 * every file browser does, and it is what makes the list navigable: the things
 * you can go *into* stay together at the top instead of being scattered through
 * the files by their size or their date.
 */

import type { SftpEntry } from '../../../shared/types.js'

export type SftpSortKey = 'name' | 'size' | 'modified'
export type SortDirection = 'asc' | 'desc'

export interface SftpSort {
  key: SftpSortKey
  direction: SortDirection
}

/**
 * Which way a column sorts the first time it is clicked.
 *
 * Names read forwards; sizes and dates are asked about because something is
 * unusually big or unusually recent, so those start at the interesting end.
 */
const FIRST_DIRECTION: Record<SftpSortKey, SortDirection> = {
  name: 'asc',
  size: 'desc',
  modified: 'desc'
}

export const DEFAULT_SORT: SftpSort = { key: 'name', direction: 'asc' }

/**
 * Clicking a heading: the column that is already sorted flips, and any other
 * column takes over at its own natural direction.
 */
export function nextSort(current: SftpSort, key: SftpSortKey): SftpSort {
  if (current.key !== key) return { key, direction: FIRST_DIRECTION[key] }
  return { key, direction: current.direction === 'asc' ? 'desc' : 'asc' }
}

function isFolder(entry: SftpEntry): boolean {
  return entry.kind === 'directory' || entry.linkTarget === 'directory'
}

function compareNames(a: SftpEntry, b: SftpEntry): number {
  // Case-insensitive, and digits compared as numbers, so log2 precedes log10.
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true })
}

/** A new array in the requested order; the one passed in is left alone. */
export function sortEntries(entries: SftpEntry[], sort: SftpSort): SftpEntry[] {
  const sign = sort.direction === 'asc' ? 1 : -1

  return [...entries].sort((a, b) => {
    if (isFolder(a) !== isFolder(b)) return isFolder(a) ? -1 : 1

    switch (sort.key) {
      case 'size': {
        // A folder has no size worth comparing, so folders stay by name.
        if (isFolder(a)) return compareNames(a, b)
        const bySize = a.size - b.size
        return bySize === 0 ? compareNames(a, b) : sign * bySize
      }
      case 'modified': {
        const byDate = a.modifiedAt - b.modifiedAt
        return byDate === 0 ? compareNames(a, b) : sign * byDate
      }
      default:
        return sign * compareNames(a, b)
    }
  })
}

/** The arrow drawn in the heading of the column being sorted on. */
export function sortIndicator(sort: SftpSort, key: SftpSortKey): string {
  if (sort.key !== key) return ''
  return sort.direction === 'asc' ? '▲' : '▼'
}

const COLUMN_LABELS: Record<SftpSortKey, string> = {
  name: 'name',
  size: 'size',
  modified: 'date modified'
}

/** How a direction reads for the column it applies to. */
const DIRECTION_LABELS: Record<SftpSortKey, Record<SortDirection, string>> = {
  name: { asc: 'A to Z', desc: 'Z to A' },
  size: { asc: 'smallest first', desc: 'largest first' },
  modified: { asc: 'oldest first', desc: 'newest first' }
}

/** What this heading is doing now, or what clicking it would do. */
export function sortTooltip(sort: SftpSort, key: SftpSortKey): string {
  const column = COLUMN_LABELS[key]
  if (sort.key !== key) {
    return `Sort by ${column} (${DIRECTION_LABELS[key][FIRST_DIRECTION[key]]})`
  }
  const flipped = sort.direction === 'asc' ? 'desc' : 'asc'
  return `Sorted by ${column}, ${DIRECTION_LABELS[key][sort.direction]}\nClick to sort ${DIRECTION_LABELS[key][flipped]}`
}
