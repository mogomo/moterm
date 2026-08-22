import { homedir } from 'node:os'
import { spawn, type IPty } from 'node-pty'

/** What the shell is told it is running in, matching what the tabs open with. */
const TERM = 'xterm-256color'

/**
 * Variables Electron sets for its own children which have no business reaching
 * an interactive shell. `ELECTRON_RUN_AS_NODE` in particular turns any nested
 * `electron` invocation into a bare Node process, which is exactly the trap the
 * repo's own run-app.sh exists to work around.
 */
const STRIPPED = [
  'ELECTRON_RUN_AS_NODE',
  'ELECTRON_NO_ATTACH_CONSOLE',
  'ELECTRON_NO_ASAR',
  'NODE_OPTIONS',
  'GDK_BACKEND'
]

/** The user's login shell, or a sane default if the environment is bare. */
export function loginShell(): string {
  const shell = process.env['SHELL']
  return shell && shell.trim() ? shell : '/bin/zsh'
}

export interface LocalShellOptions {
  cols: number
  rows: number
  /** Where the shell starts; the user's home folder unless told otherwise. */
  cwd?: string
}

/**
 * A shell on this Mac, on a pseudo-terminal of its own.
 *
 * It is started as a *login* shell so it sees the same environment Terminal.app
 * would give it — the PATH from /etc/paths and the profile files, the aliases,
 * the prompt — rather than the environment Electron happens to be running in.
 */
export function openLocalShell(options: LocalShellOptions): IPty {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || STRIPPED.includes(key)) continue
    env[key] = value
  }
  env['TERM'] = TERM

  return spawn(loginShell(), ['-l'], {
    name: TERM,
    cols: Math.max(1, options.cols),
    rows: Math.max(1, options.rows),
    cwd: options.cwd ?? homedir(),
    env
  })
}
