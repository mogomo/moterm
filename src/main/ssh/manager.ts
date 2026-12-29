import { IpcChannel, type ConnectResult } from '../../shared/ipc.js'
import {
  LOCAL_CONNECTION_ID,
  isLocalConnection,
  type ConnectionState,
  type SessionState
} from '../../shared/types.js'
import type { AppContext } from '../context.js'
import { LocalFileService } from '../local/files.js'
import { openLocalShell } from '../local/shell.js'
import { BroadcastController } from '../multiexec/broadcast.js'
import { SftpService } from '../sftp/service.js'
import { TransferQueue } from '../sftp/transfers.js'
import { fromPty, fromSshChannel } from '../terminal/adapters.js'
import { TerminalSession } from '../terminal/session.js'
import { SshConnection } from './connection.js'
import { PromptBroker } from './prompts.js'

const DEFAULT_TERM = 'xterm-256color'

/** What a local terminal tab is called. */
const LOCAL_TITLE = 'This Mac'

/**
 * Everything the file panel asks of a machine, whichever machine it is.
 *
 * `SftpService` already answers in this shape and `LocalFileService` was
 * written to, so the panel's own code never learns which one it is talking to.
 */
export interface FileService {
  realpath(path: string): Promise<string>
  listDir(path: string): Promise<import('../../shared/types.js').SftpListing>
  list(path: string): Promise<import('../../shared/types.js').SftpEntry[]>
  mkdir(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  remove(path: string, recursive: boolean): Promise<void>
}

/**
 * Owns every live connection and terminal session.
 *
 * Connecting to a profile that is already connected reuses the existing
 * connection, which is what makes extra tabs and the SFTP panel instant and
 * free of a second password prompt.
 */
export class ConnectionManager {
  readonly broker: PromptBroker
  readonly multiExec: BroadcastController
  readonly transfers: TransferQueue
  /** One SftpService per connection, kept alive alongside its SSH channel. */
  private readonly sftpServices = new Map<string, SftpService>()
  /** This Mac's own files. There is only ever one of these. */
  private readonly localFiles = new LocalFileService()
  private readonly connections = new Map<string, SshConnection>()
  private readonly sessions = new Map<string, TerminalSession>()
  /**
   * The process id behind each local terminal.
   *
   * Kept so the operating system can be asked where that shell currently is —
   * the one machine whose shells do not have to volunteer the answer. See
   * local/cwd.ts.
   */
  private readonly localShellPids = new Map<string, number>()

  constructor(private readonly ctx: AppContext) {
    this.broker = new PromptBroker((channel, payload) => ctx.broadcast(channel, payload))
    this.multiExec = new BroadcastController((sessionId) => this.sessions.get(sessionId))
    this.transfers = new TransferQueue((state) =>
      ctx.broadcast(IpcChannel.EvtTransfer, state)
    )
  }

  async connect(profileId: string): Promise<ConnectResult> {
    const existing = this.findByProfile(profileId)
    if (existing?.isConnected) {
      this.warmSftp(existing.id)
      return { connectionId: existing.id, sessionId: await this.openSession(existing.id) }
    }

    const profile = this.ctx.profiles.find(profileId)
    if (!profile) throw new Error('That saved session no longer exists.')

    const connection = new SshConnection(
      profile,
      this.ctx.vault,
      this.broker,
      this.ctx.prefs.get().keepaliveInterval
    )

    connection.on('status', () => this.publishConnection(connection))
    connection.on('closed', () => this.handleConnectionClosed(connection))

    this.connections.set(connection.id, connection)
    this.publishConnection(connection)

    try {
      await connection.connect()
    } catch (err) {
      this.connections.delete(connection.id)
      throw err
    }

    const sessionId = await this.openSession(connection.id)
    this.warmSftp(connection.id)
    return { connectionId: connection.id, sessionId }
  }

  /**
   * A shell on this Mac.
   *
   * There is nothing to connect to and nothing to authenticate, so this skips
   * straight to a session. It is still given a connection id — the fixed local
   * one — because the tab strip, the file panel and Multi-Exec are all built
   * around asking which machine a session is on, and this is the answer.
   */
  openLocalSession(): string {
    const pty = openLocalShell({ cols: 80, rows: 24 })

    const session = new TerminalSession(
      LOCAL_CONNECTION_ID,
      LOCAL_CONNECTION_ID,
      LOCAL_TITLE,
      fromPty(pty),
      {
        onData: (sessionId, data) =>
          this.ctx.broadcast(IpcChannel.EvtSessionData, { sessionId, data }),
        onState: (state) => {
          this.ctx.broadcast(IpcChannel.EvtSession, state)
          if (state.status === 'closed') {
            this.sessions.delete(state.id)
            this.localShellPids.delete(state.id)
            this.multiExec.forget(state.id)
            this.publishLocalConnection()
          }
        }
      },
      'local'
    )

    this.sessions.set(session.id, session)
    this.localShellPids.set(session.id, pty.pid)
    this.ctx.broadcast(IpcChannel.EvtSession, session.state())
    this.publishLocalConnection()
    return session.id
  }

  /** The shell process behind a local terminal, if this session is one. */
  localShellPid(sessionId: string): number | undefined {
    return this.localShellPids.get(sessionId)
  }

  async openSession(connectionId: string): Promise<string> {
    const connection = this.connections.get(connectionId)
    if (!connection) throw new Error('That connection is no longer open.')

    const profile = this.ctx.profiles.find(connection.profileId)
    const channel = await connection.openShell({ cols: 80, rows: 24, term: DEFAULT_TERM })

    const session = new TerminalSession(
      connection.id,
      connection.profileId,
      profile?.name ?? 'Session',
      fromSshChannel(channel),
      {
        onData: (sessionId, data) =>
          this.ctx.broadcast(IpcChannel.EvtSessionData, { sessionId, data }),
        onState: (state) => {
          this.ctx.broadcast(IpcChannel.EvtSession, state)
          if (state.status === 'closed') {
            this.sessions.delete(state.id)
            this.multiExec.forget(state.id)
            this.publishConnection(connection)
          }
        }
      }
    )

    this.sessions.set(session.id, session)
    this.ctx.broadcast(IpcChannel.EvtSession, session.state())
    this.publishConnection(connection)

    if (profile?.initialCommand) {
      session.write(Buffer.from(`${profile.initialCommand}\n`, 'utf8'))
    }

    return session.id
  }

  write(sessionId: string, base64: string): void {
    this.sessions.get(sessionId)?.write(Buffer.from(base64, 'base64'))
  }

  resize(sessionId: string, cols: number, rows: number): void {
    this.sessions.get(sessionId)?.resize(cols, rows)
  }

  closeSession(sessionId: string): void {
    const session = this.sessions.get(sessionId)
    if (!session) return
    session.close()
    this.sessions.delete(sessionId)
    this.localShellPids.delete(sessionId)
    this.multiExec.forget(sessionId)

    if (isLocalConnection(session.connectionId)) {
      this.publishLocalConnection()
      return
    }

    // The last tab on a connection closes the connection with it.
    const connection = this.connections.get(session.connectionId)
    if (connection && this.sessionsFor(connection.id).length === 0) {
      this.disconnect(connection.id)
    } else if (connection) {
      this.publishConnection(connection)
    }
  }

  disconnect(connectionId: string): void {
    const connection = this.connections.get(connectionId)
    if (!connection) return

    for (const session of this.sessionsFor(connectionId)) {
      session.close()
      this.sessions.delete(session.id)
      this.multiExec.forget(session.id)
      this.ctx.broadcast(IpcChannel.EvtSession, { ...session.state(), status: 'closed' })
    }

    connection.disconnect()
    this.connections.delete(connectionId)
    this.sftpServices.delete(connectionId)
    this.publishConnection(connection)
  }

  /**
   * SFTP for a connection, on the *same* authenticated client the terminals use
   * — no second login, no second password prompt.
   *
   * The channel is opened once and then kept for as long as the connection
   * lives, so browsing costs a readdir and nothing else. The service is checked
   * against the connection's current channel rather than simply cached: if the
   * channel died — a server-side timeout, an interrupted link — the connection
   * opens a fresh one and the stale service must not be handed out with it.
   */
  async sftp(connectionId: string): Promise<SftpService> {
    const wrapper = await this.getConnection(connectionId).sftp()

    const existing = this.sftpServices.get(connectionId)
    if (existing && existing.wrapper === wrapper) return existing

    const service = new SftpService(wrapper)
    this.sftpServices.set(connectionId, service)
    return service
  }

  /**
   * Open the SFTP channel now, in the background.
   *
   * Opening it costs a round trip, and paying that on the first click is what
   * made the file panel feel slow to wake up. A failure here is not worth
   * reporting: the panel opens the channel itself if this never landed.
   */
  private warmSftp(connectionId: string): void {
    void this.sftp(connectionId).catch((err: unknown) => {
      console.warn('[sftp] could not open the channel ahead of time:', err)
    })
  }

  /**
   * The files of whichever machine this connection id names — this Mac, or the
   * server on the other end of it.
   */
  async files(connectionId: string): Promise<FileService> {
    if (isLocalConnection(connectionId)) return this.localFiles
    return this.sftp(connectionId)
  }

  /** Sessions the SFTP layer and Multi-Exec need to reach. */
  getConnection(connectionId: string): SshConnection {
    const connection = this.connections.get(connectionId)
    if (!connection) throw new Error('That connection is no longer open.')
    return connection
  }

  getSession(sessionId: string): TerminalSession | undefined {
    return this.sessions.get(sessionId)
  }

  disconnectAll(): void {
    for (const id of [...this.connections.keys()]) this.disconnect(id)
  }

  private sessionsFor(connectionId: string): TerminalSession[] {
    return [...this.sessions.values()].filter((s) => s.connectionId === connectionId)
  }

  private findByProfile(profileId: string): SshConnection | undefined {
    return [...this.connections.values()].find((c) => c.profileId === profileId)
  }

  private handleConnectionClosed(connection: SshConnection): void {
    const affected = this.sessionsFor(connection.id).length

    // A connection that failed on its own takes its tabs with it. Say so, or
    // the terminals simply vanish and the only clue is that they are gone.
    if (connection.status === 'error' && affected > 0) {
      const profile = this.ctx.profiles.find(connection.profileId)
      this.ctx.notify({
        level: 'error',
        message: `Disconnected from ${profile?.name ?? 'the server'}`,
        ...(connection.message ? { detail: connection.message } : {})
      })
    }

    for (const session of this.sessionsFor(connection.id)) {
      session.status = 'closed'
      this.ctx.broadcast(IpcChannel.EvtSession, session.state())
      this.sessions.delete(session.id)
      this.multiExec.forget(session.id)
    }
    this.connections.delete(connection.id)
    this.sftpServices.delete(connection.id)
    this.publishConnection(connection)
  }

  /**
   * This Mac, published as though it were a connection.
   *
   * It is always "connected" because it always is; what changes is how many
   * local tabs are open, which is what the tab strip shows.
   */
  private publishLocalConnection(): void {
    const state: ConnectionState = {
      id: LOCAL_CONNECTION_ID,
      profileId: LOCAL_CONNECTION_ID,
      status: 'connected',
      sessionCount: this.sessionsFor(LOCAL_CONNECTION_ID).length
    }
    this.ctx.broadcast(IpcChannel.EvtConnection, state)
  }

  private publishConnection(connection: SshConnection): void {
    const state: ConnectionState = {
      id: connection.id,
      profileId: connection.profileId,
      status: connection.status,
      sessionCount: this.sessionsFor(connection.id).length
    }
    if (connection.message !== undefined) state.message = connection.message
    if (connection.connectedAt !== undefined) state.connectedAt = connection.connectedAt
    if (connection.signedInWith !== undefined) state.signedInWith = connection.signedInWith
    this.ctx.broadcast(IpcChannel.EvtConnection, state)
  }
}

export type { SessionState }
