/**
 * Typing a path into the file panel's path bar.
 *
 * The bar has always shown where you are; this is what makes it somewhere you
 * can also say where you want to be. Click it, type, press Return, and the
 * panel goes there — the same journey the ↑ button and a double-click make, by
 * a different road.
 *
 * What is typed is passed to the machine untouched, deliberately. `~`, `..` and
 * a relative path all mean something precise to the server, and the server is
 * the thing that knows what: it resolves them with `realpath` and answers with
 * the absolute form, which is what the bar then shows. Guessing at any of that
 * here would only be a second opinion, offered by the side with less
 * information.
 */

export interface PathEdit {
  /** False when the edit should simply be abandoned. */
  commit: boolean
  /** What to ask the machine for. Empty when there is nothing to ask. */
  path: string
}

const ABANDON: PathEdit = { commit: false, path: '' }

/**
 * What pressing Return in the path bar should do.
 *
 * Typing nothing, or typing the folder you are already in, is not a
 * navigation — it is a change of mind, and it leaves the panel exactly where
 * it was rather than making it re-read the same folder.
 */
export function resolveTypedPath(typed: string, current: string): PathEdit {
  const wanted = typed.trim()
  if (!wanted) return ABANDON
  if (wanted === current.trim()) return ABANDON
  // A path typed with a trailing slash is the same folder as one without, and
  // the server would answer identically — so that alone is not a navigation.
  if (wanted.replace(/\/+$/, '') === current.trim().replace(/\/+$/, '') && wanted.startsWith('/')) {
    return ABANDON
  }
  return { commit: true, path: wanted }
}
