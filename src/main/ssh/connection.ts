import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import {
  Client,
  type AnyAuthMethod,
  type ClientChannel,
  type ConnectConfig,
  type SFTPWrapper
} from 'ssh2'
import type { ConnectionStatus, ServerProfile } from '../../shared/types.js'
import type { CredentialVault } from '../store/credentials.js'
import { AuthCancelled, isPasswordQuestion, PasswordSignIn, resolveAuth } from './auth.js'
import {
  appendKnownHost,
  defaultKnownHostsPath,
  fingerprint,
  keyTypeFromBlob,
  loadKnownHosts,
  verifyHostKey
} from './hostkeys.js'
import { AGENT_LABEL, keyLabel, usualIdentities, type Identity } from './identities.js'
import type { PromptBroker } from './prompts.js'

/** How long a server may take, not counting the time a person needs to answer. */
const SIGN_IN_PATIENCE = 25_000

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
  /** What the server accepted: "SSH key id_ed25519", "password". */
  signedInWith: string | undefined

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
  /** Runs the wait for the server; paused while a question is on screen. */
  private signInTimer: ReturnType<typeof setTimeout> | undefined

  constructor(
    private readonly profile: ServerProfile,
    private readonly vault: CredentialVault,
    private readonly broker: PromptBroker,
    private readonly keepaliveSeconds: number,
    /** Overridable so tests never touch the user's real known_hosts. */
    private readonly knownHostsPath: string = defaultKnownHostsPath(),
    /** Overridable so tests never offer the user's real keys to anyone. */
    private readonly findIdentities: (profile: ServerProfile) => Promise<Identity[]> = usualIdentities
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

    if (this.profile.auth === 'key' || this.profile.auth === 'agent') {
      return this.attempt(auth.config, null)
    }

    const signIn = (keys: readonly Identity[]): PasswordSignIn =>
      new PasswordSignIn(
        this.profile,
        this.vault,
        (question) => this.whileAsking(this.broker.askAuth(question)),
        (...asked) => this.answerKeyboardInteractive(...asked),
        keys
      )
    const first = signIn(await this.findIdentities(this.profile))
    // Disconnected while the keys were being looked up.
    if (this.closing) throw new AuthCancelled()
    try {
      await this.attempt({}, first)
    } catch (err) {
      // Some servers hang up after very few refusals. The keys were MOTERM's
      // idea, so they must not cost a session the password that opens it.
      if (this.closing || !first.stoppedAtKeys || !isDisconnection(err)) throw err
      this.setStatus('connecting')
      await this.attempt({}, signIn([]))
    }
  }

  /** One connection to the server, from the socket to being signed in. */
  private async attempt(
    credentials: Partial<ConnectConfig>,
    signIn: PasswordSignIn | null
  ): Promise<void> {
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
    client.on('error', (err: Error) => {
      // One that has been given up on has nothing more to say.
      if (this.client === client) this.handleClientError(err)
    })

    const config: ConnectConfig = {
      host: this.profile.host,
      port: this.profile.port,
      username: this.profile.username,
      ...credentials,
      ...(signIn && {
        authHandler: (accepted, partly, next) => {
          signIn.next(accepted, partly ?? false).then(
            // `false` ends the attempt; the library's types leave it out.
            (method) => next(method as AnyAuthMethod),
            (err: Error) => this.settleConnectFailure?.(err)
          )
        }
      }),
      tryKeyboard: true,
      // Timed here instead, because the library's own clock cannot be paused.
      readyTimeout: 0,
      keepaliveInterval: this.keepaliveSeconds > 0 ? this.keepaliveSeconds * 1000 : 0,
      hostVerifier: (key: Buffer, verified: (ok: boolean) => void) => {
        void this.verifyHost(key).then(verified)
      }
    }

    await new Promise<void>((resolve, reject) => {
      let signedIn = false
      const onReady = (): void => {
        signedIn = true
        cleanup()
        this.connectedAt = new Date().toISOString()
        this.signedInWith =
          signIn?.signedInWith ??
          (this.profile.auth === 'key' ? keyLabel(this.profile.privateKeyPath ?? '') : AGENT_LABEL)
        this.setStatus('connected')
        signIn?.succeeded().catch((err: unknown) =>
          console.error('[auth] could not save the password:', err)
        )
        resolve()
      }

      const cleanup = (): void => {
        this.settleConnectFailure = null
        clearTimeout(this.signInTimer)
        client.off('ready', onReady)
      }

      // Handed the first failure to arrive while the connection is being made.
      // It is cleared as soon as the promise settles, so the permanent listener
      // above takes over for the rest of the connection's life.
      this.settleConnectFailure = (err: Error): void => {
        cleanup()
        if (err instanceof AuthCancelled || this.closing) {
          this.setStatus('closed', 'Cancelled.')
          this.teardown()
          return reject(new AuthCancelled())
        }
        const refused = (err as { level?: string }).level === 'client-authentication'
        const message = (refused && signIn?.explanation) || friendlyError(err)
        this.setStatus('error', message)
        reject(new Error(message, { cause: err }))
      }

      client.once('ready', onReady)

      // A key or agent session whose server also wants something typed lands here.
      client.on(
        'keyboard-interactive',
        (_name, instructions, _lang, prompts, finish: (answers: string[]) => void) => {
          void this.answerKeyboardInteractive(instructions, prompts, undefined).then(finish)
        }
      )

      client.on('close', () => {
        // Never signed in, so nothing was open to be closed. `connect()` reports
        // it, and may well be trying again already.
        if (!signedIn) {
          if (this.client === client) this.settleConnectFailure?.(new Error(HUNG_UP))
          return
        }
        this.sftpWrapper = null
        this.sftpPending = null
        if (this.status !== 'error') {
          this.setStatus(this.closing ? 'closed' : 'closed', this.closing ? undefined : 'Connection closed by the remote host.')
        }
        this.emit('closed')
      })

      this.setStatus('authenticating')
      this.startSignInTimer()
      client.connect(config)
    })
  }

  private startSignInTimer(): void {
    clearTimeout(this.signInTimer)
    this.signInTimer = setTimeout(() => {
      this.settleConnectFailure?.(new Error('Timed out while waiting for handshake'))
      this.teardown()
    }, SIGN_IN_PATIENCE)
  }

  /** Someone reading a fingerprint or typing a password is not a slow server. */
  private async whileAsking<T>(answer: Promise<T>): Promise<T> {
    clearTimeout(this.signInTimer)
    try {
      return await answer
    } finally {
      if (this.settleConnectFailure) this.startSignInTimer()
    }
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
    if ((err as { level?: string }).level === 'agent') {
      // One key the agent would not sign with. The library moves on to the next.
      console.warn(`[ssh] agent: ${err.message}`)
      return
    }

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

    const accepted = await this.whileAsking(this.broker.askHostKey({
      host: this.profile.host,
      port: this.profile.port,
      keyType: keyTypeFromBlob(key),
      fingerprint: fingerprint(key),
      verdict
    }))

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
    if (knownPassword !== undefined && isPasswordQuestion(prompts)) {
      return [knownPassword]
    }
    if (prompts.length === 0) return []

    const response = await this.whileAsking(this.broker.askAuth({
      profileId: this.profileId,
      title: `${this.profile.username}@${this.profile.host}`,
      ...(instructions ? { instructions } : {}),
      fields: prompts.map((p) => ({ prompt: p.prompt, echo: p.echo ?? false })),
      // Multi-field challenges are usually one-time codes; don't offer to store them.
      offerToSave: prompts.length === 1 && !prompts[0]!.echo
    }))

    if (response.answers.length === 0) return []
    if (response.save && response.answers[0] !== undefined) {
      await this.vault.set(this.profileId, response.answers[0])
    }
    return response.answers
  }
}

const HUNG_UP = 'The server closed the connection before sign-in was finished.'

/** The server ended an attempt itself, rather than refusing what it was offered. */
function isDisconnection(err: unknown): boolean {
  const cause = err instanceof Error ? (err.cause as { code?: unknown } & Error) : undefined
  // SSH's own reasons for disconnecting are numbers; the system's are names.
  return typeof cause?.code === 'number' || cause?.message === HUNG_UP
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
