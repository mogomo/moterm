/**
 * Remote path helpers.
 *
 * SFTP paths are POSIX and absolute — `realpath` resolves them — but the string
 * that comes back is whatever the server chose to send, so it is normalised here
 * before it is shown, joined onto, or typed into a shell.
 */

/** An absolute POSIX path: one leading slash, no duplicate or trailing ones. */
export function normalizeRemotePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) return '/'
  const absolute = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  const collapsed = absolute.replace(/\/{2,}/g, '/')
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : '/'
}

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

/**
 * One shell word. POSIX single quotes take everything literally, and the only
 * character they cannot hold is a single quote itself — closed, escaped, reopened.
 */
export function quoteShellArgument(value: string): string {
  return `'${value.split("'").join(`'\\''`)}'`
}

/** The line typed into a shell to move it to `path`. */
export function cdCommandFor(path: string): string {
  // `--` so a path that starts with a dash is still a path and not an option.
  return `cd -- ${quoteShellArgument(normalizeRemotePath(path))}\n`
}

/** The last segment of a path — POSIX or local, both use '/' here. */
export function basenameOf(path: string): string {
  const trimmed = path.replace(/\/+$/, '')
  return trimmed.slice(trimmed.lastIndexOf('/') + 1)
}

/**
 * The line typed into a shell to copy files into the folder that shell is
 * already in.
 *
 * The target is written as `.` on purpose. The shell knows its own working
 * directory and MOTERM does not — there is no way to ask a live interactive
 * session where it has been `cd`-ed to — so the copy is expressed in terms the
 * shell resolves itself, and lands wherever the person is actually working.
 */
export function copyIntoCwdCommand(paths: string[]): string {
  const sources = paths.map((path) => quoteShellArgument(normalizeRemotePath(path)))
  return `cp -R -- ${sources.join(' ')} .\n`
}

/**
 * The same, for files that were uploaded to a staging folder first: they are
 * moved into place and the empty staging folder is taken away after them.
 */
export function moveIntoCwdCommand(paths: string[], stagingDir: string): string {
  const sources = paths.map((path) => quoteShellArgument(normalizeRemotePath(path)))
  const staging = quoteShellArgument(normalizeRemotePath(stagingDir))
  // `;` and not `&&`: the staging folder is cleaned up whether or not every
  // file could be moved into a directory the user may not be able to write to.
  return `mv -- ${sources.join(' ')} . ; rmdir -- ${staging} 2>/dev/null\n`
}
