/**
 * The two things a terminal tab can be driven by, said in the same words.
 *
 * See channel.ts for what a session actually asks for. These translate an ssh2
 * shell channel and a node-pty pseudo-terminal into that shape; nothing above
 * this file has to know which one it has.
 */

import type { IPty } from 'node-pty'
import type { ClientChannel } from 'ssh2'
import type { ShellChannel } from './channel.js'

/** A shell on a server, over one channel of an SSH connection. */
export function fromSshChannel(channel: ClientChannel): ShellChannel {
  return {
    onData: (handler) => {
      channel.on('data', handler)
      // stderr on a PTY channel is rare, but must not be silently dropped.
      channel.stderr?.on('data', handler)
    },
    onExit: (handler) => {
      channel.on('exit', (code: number | null) => handler(code))
      channel.once('close', () => handler(null))
    },
    onError: (handler) => channel.on('error', handler),
    write: (data) => channel.write(data),
    // Pixel dimensions are unused by every shell we care about; 0 means "unset".
    resize: (cols, rows) => channel.setWindow(rows, cols, 0, 0),
    close: () => channel.end(),
    get writable() {
      return channel.writable
    }
  }
}

/** A shell on this Mac, on a pseudo-terminal of its own. */
export function fromPty(pty: IPty): ShellChannel {
  // A killed pty keeps answering `write` for a moment; this is the honest answer.
  let alive = true

  return {
    onData: (handler) => {
      pty.onData((chunk: string) => handler(Buffer.from(chunk, 'utf8')))
    },
    onExit: (handler) => {
      pty.onExit(({ exitCode }) => {
        alive = false
        handler(exitCode)
      })
    },
    onError: () => {
      // node-pty reports failures by exiting rather than by raising, so there
      // is no separate error channel to listen to. Nothing to bind.
    },
    write: (data) => pty.write(data.toString('utf8')),
    resize: (cols, rows) => {
      // A pty refuses nonsensical sizes by throwing, and a pane that is briefly
      // zero-sized while it is hidden produces exactly that.
      if (cols > 0 && rows > 0) pty.resize(cols, rows)
    },
    close: () => {
      alive = false
      pty.kill()
    },
    get writable() {
      return alive
    }
  }
}
