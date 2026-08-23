/**
 * The lines MOTERM types into a shell.
 *
 * A file delivered to a terminal ends here, and only here: as a real `cp` or
 * `mv` written into that session, exactly as though it had been typed. That is
 * deliberate and it is the whole design — the command stays in the scrollback,
 * so nothing moves on any machine without a line saying so.
 *
 * Where it lands is the one thing that varies, and it is said in one of two
 * ways:
 *
 *   a folder     the one that was chosen, written out in full
 *   `.`          wherever that shell happens to be, which only the shell knows
 *
 * The second is not a fallback for a folder we could not work out. It is a
 * destination in its own right — "put it where I am working" — and it is the
 * only one that stays right when the shell moves between the drop and the
 * command landing.
 *
 * These live in `shared` because they are the app's contract with a POSIX
 * shell, not a detail of the window: the renderer types them, and the tests
 * that prove a file really lands where it should read them from here.
 */

/** An absolute POSIX path: one leading slash, no duplicate or trailing ones. */
export function normalizeRemotePath(path: string): string {
  const trimmed = path.trim()
  if (!trimmed) return '/'
  const absolute = trimmed.startsWith('/') ? trimmed : `/${trimmed}`
  const collapsed = absolute.replace(/\/{2,}/g, '/')
  return collapsed.length > 1 ? collapsed.replace(/\/+$/, '') : '/'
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

/**
 * Where a delivery lands, as the last word of the command.
 *
 * `null` means the folder the shell is in, and is written as `.` — resolved by
 * the shell itself, at the moment the command runs.
 */
export function destinationWord(destination: string | null): string {
  return destination === null ? '.' : quoteShellArgument(normalizeRemotePath(destination))
}

/** Copy files into a folder on the machine that shell is on. */
export function copyFilesCommand(paths: string[], destination: string | null = null): string {
  const sources = paths.map((path) => quoteShellArgument(normalizeRemotePath(path)))
  return `cp -R -- ${sources.join(' ')} ${destinationWord(destination)}\n`
}

/**
 * The same, but moving rather than copying: the files leave where they were.
 *
 * Only ever used when both ends are on one machine, which is the only place a
 * move is a move — across machines the original would have to be deleted after
 * the copy landed, and a drag is not how anyone should be asked to agree to
 * that. The confirmation panel says as much, and offers Copy instead.
 */
export function moveFilesCommand(paths: string[], destination: string | null = null): string {
  const sources = paths.map((path) => quoteShellArgument(normalizeRemotePath(path)))
  return `mv -- ${sources.join(' ')} ${destinationWord(destination)}\n`
}

/**
 * The same, for files that were uploaded to a staging folder first: they are
 * moved into place and the empty staging folder is taken away after them.
 */
export function moveFromStagingCommand(
  paths: string[],
  stagingDir: string,
  destination: string | null = null
): string {
  const sources = paths.map((path) => quoteShellArgument(normalizeRemotePath(path)))
  const staging = quoteShellArgument(normalizeRemotePath(stagingDir))
  // `;` and not `&&`: the staging folder is cleaned up whether or not every
  // file could be moved into a directory the user may not be able to write to.
  return `mv -- ${sources.join(' ')} ${destinationWord(destination)} ; rmdir -- ${staging} 2>/dev/null\n`
}
