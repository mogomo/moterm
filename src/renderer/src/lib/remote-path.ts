/**
 * Remote path helpers.
 *
 * SFTP paths are POSIX and absolute — `realpath` resolves them — but the string
 * that comes back is whatever the server chose to send, so it is normalised here
 * before it is shown, joined onto, or typed into a shell.
 *
 * The commands themselves live in `shared/shell-commands.ts`, because what
 * MOTERM types into a shell is a contract with that shell rather than a detail
 * of the window, and the tests that prove a file really lands where it should
 * read it from there. They are re-exported here so everything in the renderer
 * still has one place to reach for a path.
 */

export {
  cdCommandFor,
  copyFilesCommand,
  destinationWord,
  moveFilesCommand,
  moveFromStagingCommand,
  normalizeRemotePath,
  quoteShellArgument
} from '../../../shared/shell-commands.js'

export { basename as basenameOf } from '../../../shared/names.js'

import { normalizeRemotePath } from '../../../shared/shell-commands.js'

/** Parent of a POSIX path, stopping at the root. */
export function parentOfRemotePath(path: string): string {
  const full = normalizeRemotePath(path)
  const cut = full.lastIndexOf('/')
  return cut <= 0 ? '/' : full.slice(0, cut)
}

/**
 * Splits a path for display: everything up to and including the last separator,
 * then the final segment.
 *
 * Only the head is allowed to be truncated, so the leading "/" — which says the
 * path is absolute — and the folder you are actually in both stay on screen no
 * matter how deep the path is.
 */
export function splitRemotePath(path: string): { head: string; tail: string } {
  const full = normalizeRemotePath(path)
  if (full === '/') return { head: '/', tail: '' }
  const cut = full.lastIndexOf('/')
  return { head: full.slice(0, cut + 1), tail: full.slice(cut + 1) }
}
