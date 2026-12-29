/**
 * What a demo's video is called and how long it may get.
 *
 * Shared because the panel suggests a name and the main process, which writes
 * the file, has the last word on it.
 */

export const DEFAULT_VIDEO_LIMIT_SECONDS = 60
export const MAX_VIDEO_LIMIT_SECONDS = 3600

/** Where a video would be saved. */
export interface VideoTarget {
  dir: string
  name: string
}

/** 20261229_demo_01.mp4 */
export function demoVideoName(date: Date, counter: number): string {
  const two = (value: number): string => String(value).padStart(2, '0')
  const day = `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}`
  return `${day}_demo_${two(counter)}.mp4`
}

/** The typed name as it will be on disk, always ending in .mp4. */
export function videoFileName(typed: string): string {
  const name = typed.trim()
  return /\.mp4$/i.test(name) ? name : `${name}.mp4`
}

/** What is wrong with a typed file name, or null when nothing is. */
export function videoNameProblem(typed: string): string | null {
  const name = typed.trim().replace(/\.mp4$/i, '')
  if (!name) return 'Type a file name.'
  // eslint-disable-next-line no-control-regex
  if (/[/:\u0000-\u001f]/.test(name)) return 'A file name cannot contain / or :'
  return name.startsWith('.') ? 'A file name cannot start with a dot.' : null
}

/** The typed time limit in seconds, or null when it is not one. */
export function parseVideoLimit(typed: string): number | null {
  if (!/^\d+$/.test(typed.trim())) return null
  const seconds = Number(typed)
  return seconds >= 1 && seconds <= MAX_VIDEO_LIMIT_SECONDS ? seconds : null
}
