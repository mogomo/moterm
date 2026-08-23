/**
 * What a shell says about itself, read out of its own output.
 *
 * MOTERM cannot ask a live interactive session where it has been `cd`-ed to —
 * there is no back channel to a shell, only the stream of bytes it prints. What
 * there is, when the shell has been set up for it, is the small set of escape
 * sequences terminals have agreed on for exactly this: OSC 7 and iTerm's OSC
 * 1337 announce the working directory, and OSC 133 marks where a prompt begins
 * and where a command starts running.
 *
 * So this reads them as they go past. Nothing is inferred: a shell that reports
 * nothing leaves its session's directory unknown, and unknown is shown as
 * unknown rather than guessed at — which matters, because the thing being named
 * is the folder files are about to be copied into.
 *
 * The sequences are only *observed* here. They still reach xterm untouched, and
 * nothing in the transfer path uses what they say: a drop is still a `cp` typed
 * into the shell with `.` as its target, resolved by the shell itself.
 */

import { isSafeRemotePath } from './names.js'

/** Whether the shell is sitting at a prompt or running something. */
export type ShellActivity = 'prompt' | 'running' | 'unknown'

/** One thing learned from one escape sequence. */
export interface ShellReport {
  cwd?: string
  activity?: Exclude<ShellActivity, 'unknown'>
}

export interface ScanResult {
  reports: ShellReport[]
  /** An unterminated sequence at the end of the chunk, to prepend to the next. */
  carry: string
}

/**
 * How much of an unfinished sequence is worth holding on to.
 *
 * An OSC that never terminates is either not one of ours or is a server trying
 * to make the renderer keep a growing string alive; past this it is dropped.
 */
const MAX_CARRY = 4096

const OSC = '\u001b]'
const BEL = '\u0007'
const ST = '\u001b\\'

/**
 * Read every complete escape sequence in a chunk, carrying an unfinished one
 * over to the next call.
 *
 * Chunks arrive as the network hands them over, so a sequence is quite often
 * split across two of them — which is why this is a fold over a carry rather
 * than a scan of one string.
 */
export function scanShellReports(carry: string, chunk: string): ScanResult {
  const text = carry + chunk
  const reports: ShellReport[] = []

  let from = 0
  for (;;) {
    const start = text.indexOf(OSC, from)
    if (start === -1) {
      // A chunk can end on the ESC of a sequence whose ']' is in the next one.
      const tail = text.endsWith('\u001b') ? '\u001b' : ''
      return { reports, carry: tail }
    }

    const bell = text.indexOf(BEL, start + OSC.length)
    const stringTerminator = text.indexOf(ST, start + OSC.length)
    const end =
      bell === -1 ? stringTerminator : stringTerminator === -1 ? bell : Math.min(bell, stringTerminator)

    if (end === -1) {
      const unfinished = text.slice(start)
      return { reports, carry: unfinished.length > MAX_CARRY ? '' : unfinished }
    }

    const report = parseOsc(text.slice(start + OSC.length, end))
    if (report) reports.push(report)
    from = end + (end === stringTerminator ? ST.length : BEL.length)
  }
}

/** One OSC body — everything between `ESC ]` and its terminator. */
function parseOsc(body: string): ShellReport | null {
  const separator = body.indexOf(';')
  if (separator === -1) return null

  const code = body.slice(0, separator)
  const rest = body.slice(separator + 1)

  if (code === '7') return cwdReport(pathFromFileUrl(rest))
  if (code === '1337' && rest.startsWith('CurrentDir=')) {
    return cwdReport(rest.slice('CurrentDir='.length))
  }
  if (code === '133') {
    // A: the prompt is being drawn. B: it has been drawn and input is expected.
    // C: a command has started producing output. D: it has finished.
    const mark = rest.charAt(0)
    if (mark === 'C') return { activity: 'running' }
    if (mark === 'A' || mark === 'B' || mark === 'D') return { activity: 'prompt' }
  }
  return null
}

/**
 * A working directory, if the shell sent one that can be believed.
 *
 * Whatever is running in that shell chose this string, so it is checked exactly
 * as a filename from a directory listing is: absolute, no traversal, nothing
 * that would rewrite the line it is printed on.
 */
function cwdReport(path: string | null): ShellReport | null {
  if (path === null) return null
  const trimmed = path.replace(/\/+$/, '') || '/'
  return isSafeRemotePath(trimmed) ? { cwd: trimmed } : null
}

/**
 * The path out of an OSC 7 payload.
 *
 * The agreed form is `file://<host>/<path>`, percent-encoded; some shells send
 * a bare path instead. The host is deliberately ignored: it names the machine
 * the shell is on, which MOTERM already knows from the connection, and a shell
 * claiming to be somewhere else does not make it so.
 */
function pathFromFileUrl(value: string): string | null {
  let path = value
  if (path.startsWith('file://')) {
    const afterScheme = path.slice('file://'.length)
    const slash = afterScheme.indexOf('/')
    if (slash === -1) return null
    path = afterScheme.slice(slash)
  }
  if (!path.startsWith('/')) return null

  try {
    return decodeURIComponent(path)
  } catch {
    // A malformed escape means this is not a path anyone can act on.
    return null
  }
}
