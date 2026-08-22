/**
 * What a terminal tab needs from the thing behind it.
 *
 * A tab used to be an ssh2 channel and nothing else. A shell on this Mac is a
 * pseudo-terminal from node-pty, which has the same four moving parts under
 * different names — bytes out, bytes in, a window size, and an end. Naming them
 * here is what lets one session type serve both, so everything built on top of
 * a session (Multi-Exec, the tab strip, copy and paste, drag and drop) works on
 * a local terminal without knowing that it is one.
 */

export interface ShellChannel {
  /** Bytes from the shell. */
  onData: (handler: (chunk: Buffer) => void) => void
  /** The shell ended, with its exit status if there was one. */
  onExit: (handler: (code: number | null) => void) => void
  /** The channel itself failed, which is not the same as the shell exiting. */
  onError: (handler: (err: Error) => void) => void
  write: (data: Buffer) => void
  resize: (cols: number, rows: number) => void
  close: () => void
  /** False once there is nothing left to write to. */
  readonly writable: boolean
}
