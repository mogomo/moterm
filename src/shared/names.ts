/**
 * Names that came from somewhere else.
 *
 * A directory listing is chosen by the remote server, and the working directory
 * a shell reports is chosen by whatever is running in that shell. Both are
 * untrusted input on the way into MOTERM's own windows: a name carrying a path
 * separator or `..` would escape the folder it was listed from, and one carrying
 * control characters can rewrite a line of a menu or a confirmation panel with
 * escape sequences the reader never sees.
 *
 * These live in `shared` because the same answer has to hold in three places at
 * once — the SFTP layer in the main process that refuses to write such a file,
 * and the menu and the confirmation panel in the renderer that must not print
 * one. One rule, one implementation.
 */

/** Characters no legitimate name or path contains, and every trick uses. */
const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/

/**
 * True for a name that is safe to join onto a directory and to print.
 *
 * Real servers never send the rejected forms, so they are dropped rather than
 * repaired: a name that has been "fixed" is a different file from the one the
 * listing named, and quietly acting on a different file is the failure this is
 * here to prevent.
 */
export function isSafeRemoteName(name: string): boolean {
  if (name === '' || name === '.' || name === '..') return false
  if (name.includes('/') || name.includes('\\')) return false
  // Guards against NUL smuggling and stray control characters in a filename.
  if (CONTROL_CHARACTERS.test(name)) return false
  return true
}

/**
 * True for an absolute POSIX path whose every segment is a safe name.
 *
 * This is what a working directory reported by a shell has to pass before it is
 * shown as the place files are about to land.
 */
export function isSafeRemotePath(path: string): boolean {
  if (!path.startsWith('/')) return false
  if (CONTROL_CHARACTERS.test(path)) return false
  if (path === '/') return true
  const segments = path.split('/').filter((segment) => segment !== '')
  return segments.length > 0 && segments.every(isSafeRemoteName)
}

/** The last segment of a path — POSIX or local, both use '/' here. */
export function basename(path: string): string {
  const trimmed = path.replace(/\/+$/, '')
  return trimmed.slice(trimmed.lastIndexOf('/') + 1)
}

/**
 * What to print for a name that may not be printable.
 *
 * Nothing in MOTERM shows a remote name without going through this: a name that
 * cannot be shown honestly is shown as what it is — unnameable — rather than as
 * a cleaned-up version of itself that reads like an ordinary file.
 */
export function displayName(name: string): string {
  return isSafeRemoteName(name) ? name : '(unsafe name)'
}

/** The same, for a whole path. */
export function displayPath(path: string): string {
  return isSafeRemotePath(path) ? path : '(unsafe path)'
}

/**
 * Any other text on its way into a menu, a title or a panel.
 *
 * Names and paths have rules of their own above. This is for everything else a
 * server or a profile can put in front of the reader — a host name, a tab
 * title — where the only requirement is that what is printed is what is there:
 * no control characters, and no line so long it pushes the rest of a menu off
 * the screen.
 */
export function displayText(value: string, max = 120): string {
  const flattened = value.replace(CONTROL_CHARACTERS_GLOBAL, '')
  return flattened.length > max ? `${flattened.slice(0, max - 1)}…` : flattened
}

const CONTROL_CHARACTERS_GLOBAL = /[\u0000-\u001f\u007f]/g
