import { randomUUID } from 'node:crypto'
import type { ConnectionStatus, SessionKind, SessionState } from '../../shared/types.js'
import type { ShellChannel } from './channel.js'

export interface SessionSinks {
  /** Terminal output, base64-encoded so binary bytes survive the IPC bridge. */
  onData: (sessionId: string, base64: string) => void
  onState: (state: SessionState) => void
}

/**
 * One terminal tab.
 *
 * On a server that is a shell channel with a PTY, multiplexed over a connection
 * that may be carrying several other sessions and an SFTP channel at once. On
 * this Mac it is a pseudo-terminal of its own. Both arrive here as a
 * `ShellChannel`, so everything downstream of a session — Multi-Exec, the tab
 * strip, copy and paste, drag and drop — is written once.
 */
export class TerminalSession {
  readonly id = randomUUID()
  status: ConnectionStatus = 'connected'
  exitCode: number | undefined

  constructor(
    readonly connectionId: string,
    readonly profileId: string,
    readonly title: string,
    private readonly channel: ShellChannel,
    private readonly sinks: SessionSinks,
    readonly kind: SessionKind = 'ssh'
  ) {
    channel.onData((chunk) => {
      this.sinks.onData(this.id, chunk.toString('base64'))
    })

    /*
     * A channel is a stream, and a stream with no 'error' listener throws when
     * it fails. The transport dying under a shell — the link dropping, the
     * connection being torn down mid-write — is a closed tab, not a reason to
     * bring the main process down with it.
     */
    channel.onError((err) => {
      console.warn(`[session] ${this.title}: ${err.message}`)
      if (this.status === 'closed') return
      this.status = 'closed'
      this.sinks.onState(this.state())
    })

    channel.onExit((code) => {
      if (typeof code === 'number') this.exitCode = code
      if (this.status === 'closed') return
      this.status = 'closed'
      this.sinks.onState(this.state())
    })
  }

  state(): SessionState {
    const state: SessionState = {
      id: this.id,
      connectionId: this.connectionId,
      profileId: this.profileId,
      title: this.title,
      status: this.status,
      kind: this.kind
    }
    if (this.exitCode !== undefined) state.exitCode = this.exitCode
    return state
  }

  write(data: Buffer): void {
    if (this.status !== 'connected' || !this.channel.writable) return
    this.channel.write(data)
  }

  resize(cols: number, rows: number): void {
    if (this.status !== 'connected' || !this.channel.writable) return
    this.channel.resize(cols, rows)
  }

  close(): void {
    this.status = 'closed'
    try {
      this.channel.close()
    } catch (err) {
      // Closing a channel whose transport has already gone is not a failure.
      console.warn(`[session] ${this.title}: ${(err as Error).message} (while closing)`)
    }
  }
}
