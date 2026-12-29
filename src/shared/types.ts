/**
 * Types shared between the main process, the preload bridge and the renderer.
 *
 * Nothing in here may ever carry a secret: passwords and passphrases live in the
 * credential vault in the main process and are referenced only by profile id.
 */

import { DEFAULT_DEMO_PREFS, type DemoPrefs } from './demo-statements.js'

export type AuthMethod = 'password' | 'key' | 'agent'

export interface ServerProfile {
  id: string
  name: string
  host: string
  port: number
  username: string
  auth: AuthMethod
  /** Absolute path to a private key, used when auth === 'key'. */
  privateKeyPath?: string
  /** Whether a password/passphrase is held in the vault for this profile. */
  hasStoredSecret: boolean
  groupId: string | null
  /** Optional command run once the shell is ready. */
  initialCommand?: string
  /** Accent colour shown on the tab and sidebar row. */
  color?: string
  createdAt: string
  updatedAt: string
}

export type NewServerProfile = Omit<
  ServerProfile,
  'id' | 'createdAt' | 'updatedAt' | 'hasStoredSecret'
>

export interface ServerGroup {
  id: string
  name: string
  collapsed: boolean
  order: number
  /** When the group was pinned to the top (ms since epoch); unset if it is not. */
  pinnedAt?: number | null
}

export interface ProfileStoreSnapshot {
  profiles: ServerProfile[]
  groups: ServerGroup[]
}

/* ------------------------------------------------------------------ */
/* Connections and sessions                                            */
/* ------------------------------------------------------------------ */

export type ConnectionStatus =
  | 'idle'
  | 'connecting'
  | 'authenticating'
  | 'connected'
  | 'reconnecting'
  | 'closed'
  | 'error'

export interface ConnectionState {
  /** Connection id — one per connected server, shared by all its sessions. */
  id: string
  profileId: string
  status: ConnectionStatus
  /** Human-readable detail for 'error' / 'reconnecting'. */
  message?: string
  /** Number of open terminal sessions multiplexed on this connection. */
  sessionCount: number
  connectedAt?: string
  /** What the server accepted: "SSH key id_ed25519", "password". Never the secret. */
  signedInWith?: string
}

/**
 * The connection id every local terminal and the local file browser share.
 *
 * This Mac is not something MOTERM connects to, but the rest of the app is
 * built around "which machine is this session on" — so it is given a fixed id
 * and everything that asks that question keeps working, the file panel
 * included.
 */
export const LOCAL_CONNECTION_ID = 'local'

/** True for the connection id that means this Mac rather than a server. */
export function isLocalConnection(connectionId: string | null | undefined): boolean {
  return connectionId === LOCAL_CONNECTION_ID
}

export type SessionKind = 'ssh' | 'local'

export interface SessionState {
  /** Session id — one per terminal tab. */
  id: string
  connectionId: string
  profileId: string
  title: string
  status: ConnectionStatus
  /** A shell on this Mac, rather than one on a server. */
  kind?: SessionKind
  /** Set when the remote shell has exited. */
  exitCode?: number
}

/* ------------------------------------------------------------------ */
/* Host key verification                                               */
/* ------------------------------------------------------------------ */

export type HostKeyVerdict = 'unknown' | 'changed' | 'match'

export interface HostKeyPrompt {
  requestId: string
  host: string
  port: number
  keyType: string
  /** SHA256:base64 fingerprint, the same form OpenSSH prints. */
  fingerprint: string
  verdict: Exclude<HostKeyVerdict, 'match'>
}

/* ------------------------------------------------------------------ */
/* Interactive auth prompts (password, passphrase, keyboard-interactive) */
/* ------------------------------------------------------------------ */

export interface AuthPromptField {
  prompt: string
  /** false when the server asks for something that should be shown as typed. */
  echo: boolean
}

export interface AuthPrompt {
  requestId: string
  profileId: string
  title: string
  instructions?: string
  fields: AuthPromptField[]
  /** True when the app can offer to remember the answer in the vault. */
  offerToSave: boolean
}

/* ------------------------------------------------------------------ */
/* SFTP                                                                */
/* ------------------------------------------------------------------ */

export type SftpEntryKind = 'file' | 'directory' | 'symlink' | 'other'

export interface SftpEntry {
  name: string
  path: string
  kind: SftpEntryKind
  size: number
  /** Unix mode bits. */
  mode: number
  /** Milliseconds since epoch. */
  modifiedAt: number
  owner?: string
  group?: string
  /** Resolved kind when kind === 'symlink'. */
  linkTarget?: string
}

/**
 * One directory listing, answered in a single round trip.
 *
 * `path` is the server's own resolved, absolute form of whatever was asked for
 * — '.', '~' or a relative path — so the panel never has to ask for a realpath
 * and a readdir separately.
 */
export interface SftpListing {
  path: string
  entries: SftpEntry[]
}

export type TransferDirection = 'upload' | 'download'
export type TransferStatus = 'queued' | 'active' | 'done' | 'error' | 'cancelled'

export interface TransferState {
  id: string
  connectionId: string
  /**
   * The copy this file belongs to, when it is one step of a larger one.
   *
   * A copy to a terminal can be several files over two hops; tagging them lets
   * the queue show one row for the copy rather than a row per file, and lets a
   * cancel find every file still to come.
   */
  jobId?: string
  direction: TransferDirection
  localPath: string
  remotePath: string
  bytesTransferred: number
  totalBytes: number
  /**
   * How fast it is going right now, measured over the last few seconds rather
   * than averaged over the whole transfer. Absent until there is enough to say.
   */
  bytesPerSecond?: number
  status: TransferStatus
  message?: string
  startedAt: number
  finishedAt?: number
}

/* ------------------------------------------------------------------ */
/* Multi-Exec                                                          */
/* ------------------------------------------------------------------ */

export interface MultiExecState {
  enabled: boolean
  /** Session ids currently receiving broadcast input. */
  targets: string[]
}

/* ------------------------------------------------------------------ */
/* Preferences                                                         */
/* ------------------------------------------------------------------ */

export interface TerminalPrefs {
  fontFamily: string
  fontSize: number
  lineHeight: number
  cursorBlink: boolean
  scrollback: number
}

/** Applies to the whole app — chrome and terminals alike. */
export type Appearance = 'system' | 'dark' | 'light'

/**
 * Where the dividers were left. Widths are CSS pixels for the two side panels;
 * the terminal area is whatever is left over, which is why only these two are
 * stored.
 */
export interface LayoutPrefs {
  sidebarWidth: number
  sftpWidth: number
}

export interface AppPrefs {
  appearance: Appearance
  terminal: TerminalPrefs
  layout: LayoutPrefs
  /** Confirm before closing a tab with a live connection. */
  confirmOnClose: boolean
  /**
   * Show the confirmation panel before files dropped on a terminal are put
   * anywhere. On by default: a drop is a command about to be typed into a live
   * shell, and which shell it lands in is decided by where a pointer happened
   * to be when a button came up.
   */
  confirmFileDrops: boolean
  /** How a demo types its statements. */
  demo: DemoPrefs
  /** Seconds between SSH keepalives; 0 disables. */
  keepaliveInterval: number
}

/** Font sizes reachable with the Bigger/Smaller Text commands. */
export const MIN_FONT_SIZE = 8
export const MAX_FONT_SIZE = 32
export const DEFAULT_FONT_SIZE = 13

/**
 * How far each divider can be dragged. The maxima are only the outer stop: a
 * drag is also held back by the window, so the terminal area can never be
 * squeezed out of existence — see `clampPanelWidth`.
 */
export const MIN_SIDEBAR_WIDTH = 170
export const MAX_SIDEBAR_WIDTH = 520
export const DEFAULT_SIDEBAR_WIDTH = 244
export const MIN_SFTP_WIDTH = 240
export const MAX_SFTP_WIDTH = 900
export const DEFAULT_SFTP_WIDTH = 340

export const DEFAULT_PREFS: AppPrefs = {
  appearance: 'system',
  terminal: {
    fontFamily: 'SFMono-Regular, Menlo, Monaco, "Courier New", monospace',
    fontSize: DEFAULT_FONT_SIZE,
    lineHeight: 1.2,
    cursorBlink: true,
    scrollback: 10000
  },
  layout: {
    sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
    sftpWidth: DEFAULT_SFTP_WIDTH
  },
  confirmOnClose: true,
  confirmFileDrops: true,
  demo: DEFAULT_DEMO_PREFS,
  keepaliveInterval: 30
}
