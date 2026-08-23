import { execFile } from 'node:child_process'
import { isSafeRemotePath } from '../../shared/names.js'

/**
 * Where a shell on this Mac currently is.
 *
 * A shell on a server can only be asked by reading the escape sequences it
 * chooses to print, which most shells are not set up to send. A shell on this
 * Mac needs no such cooperation: it is a process of ours, and macOS will say
 * what its working directory is.
 *
 * This is why it lives in the main process rather than being worked out in the
 * renderer — asking the operating system about a process is exactly the kind of
 * thing the renderer is not allowed to do, and the answer is what a drop
 * overlay and a confirmation panel show as the folder files will land in.
 *
 * The answer is only ever *displayed*. A drop still finishes as a `cp` typed
 * into that shell with `.` as its destination, resolved by the shell itself —
 * so a stale answer here can mislabel a panel but can never misplace a file.
 */

/** Long enough for a loaded machine, short enough not to hold a menu up. */
const TIMEOUT_MS = 2000

/** Absolute, so nothing on PATH can stand in for it. */
const LSOF = '/usr/sbin/lsof'

export function currentDirectoryOf(pid: number): Promise<string | null> {
  // Nothing else is supported, and guessing on another platform would be worse
  // than admitting the directory is unknown.
  if (process.platform !== 'darwin' || !Number.isInteger(pid) || pid <= 0) {
    return Promise.resolve(null)
  }

  return new Promise((resolve) => {
    execFile(
      LSOF,
      ['-a', '-d', 'cwd', '-p', String(pid), '-Fn'],
      { timeout: TIMEOUT_MS, maxBuffer: 64 * 1024 },
      (err, stdout) => {
        // A shell that has just exited, an lsof that is not there, a machine
        // under enough load to hit the timeout: all of them mean the same
        // thing to the caller, which is that nobody knows.
        if (err) return resolve(null)
        resolve(parseLsofCwd(stdout))
      }
    )
  })
}

/**
 * The directory out of `lsof -Fn` output.
 *
 * Field-mode output is one field per line, each prefixed by a letter: `p` for
 * the process id, `n` for the name — which for the `cwd` descriptor is the
 * directory itself.
 */
export function parseLsofCwd(stdout: string): string | null {
  for (const line of stdout.split('\n')) {
    if (!line.startsWith('n')) continue
    const path = line.slice(1)
    // A directory can be renamed out from under a process, at which point lsof
    // reports the old name with a marker rather than a path anyone can use.
    return isSafeRemotePath(path) ? path : null
  }
  return null
}
