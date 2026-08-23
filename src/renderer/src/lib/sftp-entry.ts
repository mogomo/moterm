/**
 * How one remote file is described in words.
 *
 * A row in the panel is always narrower than the names it has to show, so the
 * full name and the full path live in the tooltip — the one place a truncated
 * name can be read back in full without opening anything.
 */

import { displayName, displayPath } from '../../../shared/names.js'
import type { SftpEntry } from '../../../shared/types.js'

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}

/**
 * How fast something is going, in the units it deserves.
 *
 * Measured over the last few seconds rather than averaged over the whole
 * transfer, so a link that has slowed says so — see main/sftp/rate.ts. Null
 * comes back as a dash: a transfer that has not been running long enough to
 * have a speed has no speed to show, and "0 B/s" would be a claim about the
 * link rather than an admission that the answer is not in yet.
 */
export function formatRate(bytesPerSecond: number | null | undefined): string {
  if (bytesPerSecond === null || bytesPerSecond === undefined) return '—'
  return `${formatSize(Math.round(bytesPerSecond))}/s`
}

/** rwxr-xr-x from the mode bits, as an ls-style string. */
export function formatMode(mode: number): string {
  const bits = 'rwxrwxrwx'
  let out = ''
  for (let i = 0; i < 9; i += 1) {
    out += mode & (1 << (8 - i)) ? bits[i] : '-'
  }
  return out
}

/** What the entry is, in a word — including what a symlink points at. */
export function kindLabel(entry: SftpEntry): string {
  switch (entry.kind) {
    case 'directory':
      return 'Folder'
    case 'symlink':
      return entry.linkTarget ? `Symlink to ${displayName(entry.linkTarget)}` : 'Symlink'
    case 'file':
      return 'File'
    default:
      return 'Special file'
  }
}

/**
 * The hover text for a row: the name, then the full path, then the details that
 * do not fit in the columns.
 *
 * `modified` is passed in already formatted because it is the one part that
 * depends on the reader's locale and on what time it is now.
 */
export function entryTooltip(entry: SftpEntry, modified = ''): string {
  const facts = [kindLabel(entry)]
  if (entry.kind !== 'directory') facts.push(formatSize(entry.size))
  facts.push(formatMode(entry.mode))

  const owner = [entry.owner, entry.group].filter(Boolean).join(':')
  if (owner) facts.push(owner)
  if (modified) facts.push(modified)

  // Name and path on their own lines: the path is the long one, and putting it
  // under the name keeps the name readable when the path wraps. Both are the
  // server's own strings, so both are checked before they are shown.
  return `${displayName(entry.name)}\n${displayPath(entry.path)}\n${facts.join(' · ')}`
}
