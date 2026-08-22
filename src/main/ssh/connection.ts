import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { Client, type ClientChannel, type ConnectConfig, type SFTPWrapper } from 'ssh2'
import type { ConnectionStatus, ServerProfile } from '../../shared/types.js'
import type { CredentialVault } from '../store/credentials.js'
import { AuthCancelled, resolveAuth } from './auth.js'
import {
  appendKnownHost,
  defaultKnownHostsPath,
  fingerprint,
  keyTypeFromBlob,
  loadKnownHosts,
  verifyHostKey
} from './hostkeys.js'
import type { PromptBroker } from './prompts.js'

export interface ShellOptions {
  cols: number
  rows: number
  term: string
}

interface ConnectionEvents {
  status: [{ status: ConnectionStatus; message?: string }]
  closed: []
}

/**
 * One authenticated SSH connection to one server.
 *
 * Terminal tabs and the SFTP browser all open channels on this single client,
 * so a server is authenticated once no matter how many things talk to it.
 */
export class SshConnection extends EventEmitter<ConnectionEvents> {
  readonly id = randomUUID()
  readonly profileId: string
  status: ConnectionStatus = 'idle'
  message: string | undefined
  connectedAt: string | undefined

  private client: Client | null = null
  private sftpWrapper: SFTPWrapper | null = null
  private sftpPending: Promise<SFTPWrapper> | null = null
  /** Set when the user asked to disconnect, so we don't try to reconnect. */
  private closing = false
  /**
   * Set only while `connect()` is waiting. Failures that arrive in that window
   * belong to the connect promise; anything later is a live connection dropping
   * and is dealt with on its own.
   */
  private settleConnectFailure: ((err: Error) => void) | null = null

  constructor(
    private readonly profile: ServerProfile,
    private readonly vault: CredentialVault,
    private readonly broker: PromptBroker,
    private readonly keepaliveSeconds: number,
    /** Overridable so tests never touch the user's real known_hosts. */
    private readonly knownHostsPath: string = defaultKnownHostsPath()
  ) {
    super()
    this.profileId = profile.id
  }

  get isConnected(): boolean {
    return this.status === 'connected' && this.client !== null
  }

  async connect(): Promise<void> {
    if (this.isConnected) return
    this.closing = false
    this.setStatus('connecting')

    const auth = await resolveAuth(this.profile, this.vault, this.broker).catch((err: unknown) => {
      if (err instanceof AuthCancelled) {
        this.setStatus('closed', 'Cancelled.')
      } else {
        this.setStatus('error', err instanceof Error ? err.message : String(err))
      }
      throw err
    })

    const client = new Client()
    this.client = client

    /*
     * One error listener, for the client's whole life.
     *
     * ssh2 re-emits every socket failure as 'error' on the client, and an
     * EventEmitter with no 'error' listener *throws* — which in the main
     * process is a crash dialog rather than a disconnected tab. Those failures
     * are not only a connect-time thing: a machine sleeping, a VPN dropping or
     * an interface losing its address all surface here on a connection that has
     * been sitting idle for hours, long after the connect promise settled.
     */
    client.on('error', (err: Error) => this.handleClientError(err))

    const config: ConnectConfig = {
      host: this.profile.host,
      port: this.profile.port,
      username: this.profile.username,
      ...auth.config,
      tryKeyboard: true,
      readyTimeout: 25_000,
      keepaliveInterval: this.keepaliveSeconds > 0 ? this.keepaliveSeconds * 1000 : 0,
      hostVerifier: (key: Buffer, verified: (ok: boolean) => void) => {
        void this.verifyHost(key).then(verified)
      }
    }

    await new Promise<void>((resolve, reject) => {
      const onReady = (): void => {
        cleanup()
        this.connectedAt = new Date().toISOString()
        this.setStatus('connected')
        resolve()
      }

      const cleanup = (): void => {
        this.settleConnectFailure = null
        client.off('ready', onReady)
      }

      // Handed the first failure to arrive while the connection is being made.
      // It is cleared as soon as the promise settles, so the permanent listener
      // above takes over for the rest of the connection's life.
      this.settleConnectFailure = (err: Error): void => {
        cleanup()
        this.setStatus('error', friendlyError(err))
        reject(new Error(friendlyError(err)))
      }

      client.once('ready', onReady)

      // Servers that answer password auth via keyboard-interactive land here.
      client.on(
        'keyboard-interactive',
        (_name, instructions, _lang, prompts, finish: (answers: string[]) => void) => {
          void this.answerKeyboardInteractive(instructions, prompts, auth.password).then(finish)
        }
      )

      client.on('close', () => {
        this.sftpWrapper = null
        this.sftpPending = null
        if (this.status !== 'error') {
          this.setStatus(this.closing ? 'closed' : 'closed', this.closing ? undefined : 'Connection closed by the remote host.')
        }
        this.emit('closed')
      })

      this.setStatus('authenticating')
      client.connect(config)
    })
  }

  /** Open a shell channel with a PTY — one per terminal tab. */
  async openShell(options: ShellOptions): Promise<ClientChannel> {
    const client = this.requireClient()
    return new Promise<ClientChannel>((resolve, reject) => {
      client.shell(
        { term: options.term, cols: options.cols, rows: options.rows },
        (err, channel) => (err ? reject(err) : resolve(channel))
      )
    })
  }

  /** The SFTP channel is opened lazily and shared by the whole connection. */
  async sftp(): Promise<SFTPWrapper> {
    if (this.sftpWrapper) return this.sftpWrapper
    if (this.sftpPending) return this.sftpPending

    const client = this.requireClient()
    this.sftpPending = new Promise<SFTPWrapper>((resolve, reject) => {
      client.sftp((err, wrapper) => {
        this.sftpPending = null
        if (err) return reject(err)
        this.sftpWrapper = wrapper
        wrapper.once('close', () => {
          this.sftpWrapper = null
        })
        // The SFTP channel dies with the connection it rides on; that is a
        // closed browser panel, not a reason to bring the app down.
        wrapper.on('error', (err: Error) => {
          console.warn(`[sftp] ${this.profile.host}: ${err.message}`)
          this.sftpWrapper = null
        })
        resolve(wrapper)
      })
    })
    return this.sftpPending
  }

  disconnect(): void {
    this.closing = true
    this.broker.cancelAll()
    try {
      this.client?.end()
    } catch (err) {
      // Ending a socket that has already gone is not a failure worth raising.
      console.warn(`[ssh] ${this.profile.host}: ${(err as Error).message} (while disconnecting)`)
    }
    this.client = null
    this.setStatus('closed')
  }

  /**
   * A connection has failed on its own.
   *
   * While `connect()` is still waiting the failure is its to report. Afterwards
   * it means a live connection has dropped: the status becomes an error the UI
   * can show, and the client is torn down — which matters, because ssh2's
   * keepalive timer outlives a socket that died without a clean close, and its
   * next ping is a write to a broken pipe.
   */
  private handleClientError(err: Error): void {
    const settle = this.settleConnectFailure
    if (settle) {
      this.settleConnectFailure = null
      settle(err)
      return
    }

    if (this.closing) {
      // The user pulled the plug; a socket complaining on the way out is noise.
      console.warn(`[ssh] ${this.profile.host}: ${err.message} (while disconnecting)`)
      return
    }

    console.error(`[ssh] ${this.profile.host} dropped: ${err.message}`)
    this.setStatus('error', friendlyError(err))
    this.teardown()
  }

  /** Drop the client and everything riding on it, without writing to it. */
  private teardown(): void {
    const client = this.client
    this.client = null
    this.sftpWrapper = null
    this.sftpPending = null
    if (!client) return
    try {
      // destroy, not end: end() writes a disconnect packet, and the socket this
      // is reached through is the one that just failed.
      client.destroy()
    } catch (err) {
      console.warn(`[ssh] ${this.profile.host}: ${(err as Error).message} (while tearing down)`)
    }
  }

  private requireClient(): Client {
    if (!this.client || this.status !== 'connected') {
      throw new Error('The connection is not ready.')
    }
    return this.client
  }

  private setStatus(status: ConnectionStatus, message?: string): void {
    this.status = status
    this.message = message
    this.emit('status', message === undefined ? { status } : { status, message })
  }

  /**
   * Checked against ~/.ssh/known_hosts so MOTERM and the `ssh` command agree on
   * which hosts are trusted. Anything not already on file asks the user first.
   */
  private async verifyHost(key: Buffer): Promise<boolean> {
    const entries = await loadKnownHosts(this.knownHostsPath)
    const { verdict } = verifyHostKey(entries, this.profile.host, this.profile.port, key)
    if (verdict === 'match') return true

    const accepted = await this.broker.askHostKey({
      host: this.profile.host,
      port: this.profile.port,
      keyType: keyTypeFromBlob(key),
      fingerprint: fingerprint(key),
      verdict
    })

    if (accepted) {
      await appendKnownHost(this.profile.host, this.profile.port, key, this.knownHostsPath).catch((err: unknown) =>
        console.error('[hostkeys] could not record the accepted key:', err)
      )
      return true
    }

    this.setStatus('error', 'Host key rejected.')
    return false
  }

  private async answerKeyboardInteractive(
    instructions: string,
    prompts: { prompt: string; echo?: boolean }[],
    knownPassword: string | undefined
  ): Promise<string[]> {
    // The common case: the server is just asking for the password we already have.
    if (knownPassword !== undefined && prompts.length === 1 && /password/i.test(prompts[0]!.prompt)) {
      return [knownPassword]
    }
    if (prompts.length === 0) return []

    const response = await this.broker.askAuth({
      profileId: this.profileId,
      title: `${this.profile.username}@${this.profile.host}`,
      ...(instructions ? { instructions } : {}),
      fields: prompts.map((p) => ({ prompt: p.prompt, echo: p.echo ?? false })),
      // Multi-field challenges are usually one-time codes; don't offer to store them.
      offerToSave: prompts.length === 1 && !prompts[0]!.echo
    })

    if (response.answers.length === 0) return []
    if (response.save && response.answers[0] !== undefined) {
      await this.vault.set(this.profileId, response.answers[0])
    }
    return response.answers
  }
}

/** ssh2's raw errors are terse; give the user something actionable. */
export function friendlyError(err: Error & { level?: string; code?: string }): string {
  const text = err.message || String(err)
  if (err.level === 'client-authentication' || /All configured authentication methods failed/i.test(text)) {
    return 'Authentication failed. Check the username, password or key for this session.'
  }
  if (err.code === 'ECONNREFUSED') return 'Connection refused — is SSH running on that port?'
  if (err.code === 'ENOTFOUND' || err.code === 'EAI_AGAIN') return 'Host not found. Check the hostname.'
  if (err.code === 'ETIMEDOUT' || /Timed out/i.test(text)) return 'Timed out while connecting to the host.'
  if (err.code === 'EHOSTUNREACH') return 'Host unreachable from this network.'
  // A connection that was working and then stopped: the link went away under
  // it. EADDRNOTAVAIL is the one a sleeping Mac or a dropped VPN produces —
  // the local address the socket was bound to no longer exists.
  if (err.code === 'EADDRNOTAVAIL' || err.code === 'ENETDOWN' || err.code === 'ENETUNREACH') {
    return 'The network went away — this Mac lost the address the connection was using.'
  }
  if (err.code === 'ECONNRESET' || err.code === 'EPIPE') {
    return 'The connection to the host was lost.'
  }
  return text
}
