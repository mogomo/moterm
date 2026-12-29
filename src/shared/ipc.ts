/**
 * The single source of truth for the main <-> renderer contract.
 *
 * `MotermApi` is what the preload script exposes on `window.moterm`; the main
 * process registers a handler for every channel in `IpcChannel`.
 */

import type { DemoFile } from './demo-statements.js'
import type { VideoTarget } from './demo-video.js'
import type {
  AppPrefs,
  ConnectionState,
  HostKeyPrompt,
  AuthPrompt,
  MultiExecState,
  NewServerProfile,
  ProfileStoreSnapshot,
  ServerGroup,
  ServerProfile,
  SessionState,
  SftpEntry,
  SftpListing,
  TransferState
} from './types.js'

export const IpcChannel = {
  // profiles + groups
  ProfilesSnapshot: 'profiles:snapshot',
  ProfileCreate: 'profiles:create',
  ProfileUpdate: 'profiles:update',
  ProfileDelete: 'profiles:delete',
  GroupCreate: 'groups:create',
  GroupUpdate: 'groups:update',
  GroupDelete: 'groups:delete',

  // credentials (values only ever travel renderer -> main, never back)
  CredentialSet: 'credentials:set',
  CredentialClear: 'credentials:clear',

  // connections + terminal sessions
  SshConnect: 'ssh:connect',
  SshOpenSession: 'ssh:open-session',
  SshOpenLocal: 'ssh:open-local',
  SshWrite: 'ssh:write',
  SshResize: 'ssh:resize',
  SshCloseSession: 'ssh:close-session',
  SshDisconnect: 'ssh:disconnect',
  SshAnswerHostKey: 'ssh:answer-host-key',
  SshAnswerAuth: 'ssh:answer-auth',

  // sftp
  SftpRealpath: 'sftp:realpath',
  SftpList: 'sftp:list',
  /** realpath + readdir in one round trip — what the panel actually uses. */
  SftpListDir: 'sftp:list-dir',
  SftpMkdir: 'sftp:mkdir',
  SftpRename: 'sftp:rename',
  SftpDelete: 'sftp:delete',
  SftpUpload: 'sftp:upload',
  SftpDownload: 'sftp:download',
  SftpCancelTransfer: 'sftp:cancel-transfer',
  /** Drop every file of one copy that has not started yet. */
  SftpCancelJob: 'sftp:cancel-job',

  // native shell integration
  DialogPickFiles: 'dialog:pick-files',
  DialogPickDirectory: 'dialog:pick-directory',
  /* A drag to Finder happens in two steps: the files are staged locally, and
     only then does the native drag begin — which is what lets a drop inside
     MOTERM recognise its own files and copy them on the server instead. */
  ShellStageForDrag: 'shell:stage-for-drag',
  ShellStartDrag: 'shell:start-drag',
  ShellRevealFile: 'shell:reveal-file',
  ShellHomeDir: 'shell:home-dir',
  /* Where a terminal on this Mac currently is. Only the main process can ask
     the operating system about one of its own child processes. */
  ShellSessionCwd: 'shell:session-cwd',

  // system clipboard (the real pasteboard, shared with every other Mac app)
  ClipboardRead: 'clipboard:read',
  ClipboardWrite: 'clipboard:write',

  // multi-exec
  MultiExecSet: 'multiexec:set',
  MultiExecBroadcast: 'multiexec:broadcast',

  // demo statements
  DemoRead: 'demo:read',
  DemoWrite: 'demo:write',
  DemoVideoSuggest: 'demo:video-suggest',
  DemoVideoBegin: 'demo:video-begin',
  DemoVideoWrite: 'demo:video-write',
  DemoVideoEnd: 'demo:video-end',

  // preferences
  PrefsGet: 'prefs:get',
  PrefsSet: 'prefs:set',

  // main -> renderer events
  EvtProfiles: 'evt:profiles',
  EvtConnection: 'evt:connection',
  EvtSession: 'evt:session',
  EvtSessionData: 'evt:session-data',
  EvtHostKeyPrompt: 'evt:host-key-prompt',
  EvtAuthPrompt: 'evt:auth-prompt',
  EvtTransfer: 'evt:transfer',
  EvtNotice: 'evt:notice'
} as const

export type IpcChannelName = (typeof IpcChannel)[keyof typeof IpcChannel]

/** A terminal data chunk pushed from a remote shell. */
export interface SessionDataEvent {
  sessionId: string
  /** base64 — keeps binary-safe bytes intact across the bridge. */
  data: string
}

export interface Notice {
  level: 'info' | 'warn' | 'error'
  message: string
  detail?: string
}

export interface ConnectResult {
  connectionId: string
  sessionId: string
}

/** Where a drag-to-Finder put its files while the drag is in flight. */
export interface DragStaging {
  stagingDir: string
  localPaths: string[]
}

export interface AuthAnswer {
  requestId: string
  /** One answer per prompt field, in order. Empty array = user cancelled. */
  answers: string[]
  /** Persist the first answer in the vault for this profile. */
  save: boolean
}

export interface Unsubscribe {
  (): void
}

export interface MotermApi {
  profiles: {
    snapshot(): Promise<ProfileStoreSnapshot>
    create(profile: NewServerProfile): Promise<ServerProfile>
    update(id: string, patch: Partial<NewServerProfile>): Promise<ServerProfile>
    remove(id: string): Promise<void>
    createGroup(name: string): Promise<ServerGroup>
    updateGroup(id: string, patch: Partial<Omit<ServerGroup, 'id'>>): Promise<ServerGroup>
    /** Its sessions are kept, ungrouped, unless `withSessions` says otherwise. */
    removeGroup(id: string, withSessions: boolean): Promise<void>
  }
  credentials: {
    /** Store a password or key passphrase for a profile. */
    set(profileId: string, secret: string): Promise<void>
    clear(profileId: string): Promise<void>
  }
  ssh: {
    connect(profileId: string): Promise<ConnectResult>
    /** A shell on this Mac. Nothing to connect to, so it returns a session id. */
    openLocal(): Promise<string>
    openSession(connectionId: string): Promise<string>
    write(sessionId: string, data: string): Promise<void>
    resize(sessionId: string, cols: number, rows: number): Promise<void>
    closeSession(sessionId: string): Promise<void>
    disconnect(connectionId: string): Promise<void>
    answerHostKey(requestId: string, accept: boolean): Promise<void>
    answerAuth(answer: AuthAnswer): Promise<void>
  }
  sftp: {
    realpath(connectionId: string, path: string): Promise<string>
    list(connectionId: string, path: string): Promise<SftpEntry[]>
    /** The resolved folder and its contents together, in one round trip. */
    listDir(connectionId: string, path: string): Promise<SftpListing>
    mkdir(connectionId: string, path: string): Promise<void>
    rename(connectionId: string, from: string, to: string): Promise<void>
    remove(connectionId: string, path: string, recursive: boolean): Promise<void>
    /** `jobId` ties these files to one copy, for the queue and for cancelling. */
    upload(
      connectionId: string,
      localPaths: string[],
      remoteDir: string,
      jobId?: string
    ): Promise<string[]>
    download(
      connectionId: string,
      remotePaths: string[],
      localDir: string,
      jobId?: string
    ): Promise<string[]>
    cancelTransfer(transferId: string): Promise<void>
    /** Stops the files of one copy that have not started; returns how many. */
    cancelJob(jobId: string): Promise<number>
  }
  shell: {
    /** Native open panel; returns [] when the user cancels. */
    pickFiles(): Promise<string[]>
    pickDirectory(): Promise<string | null>
    /** Download remote files to a temporary folder so a drag can carry them. */
    stageForDrag(
      connectionId: string,
      remotePaths: string[],
      jobId?: string
    ): Promise<DragStaging>
    /** Begin the native drag that hands those staged files to Finder. */
    startDrag(localPaths: string[]): Promise<void>
    revealFile(path: string): Promise<void>
    /** This Mac's home folder; the renderer is sandboxed and cannot ask itself. */
    homeDir(): Promise<string>
    /**
     * The working directory of a terminal on this Mac, or null when the answer
     * is not available — a session on a server, a shell that has just exited.
     * Null means unknown, and unknown is shown as unknown rather than guessed.
     */
    sessionCwd(sessionId: string): Promise<string | null>
  }
  clipboard: {
    /** The system pasteboard, so a copy here is a paste in any other app. */
    read(): Promise<string>
    write(text: string): Promise<void>
  }
  multiExec: {
    set(state: MultiExecState): Promise<void>
    broadcast(data: string): Promise<void>
  }
  demo: {
    /** The statements file, created with its title line if there is none. */
    read(): Promise<DemoFile>
    write(text: string): Promise<void>
    video: {
      /** A free name in `dir`, or in the usual folder when that is null. */
      suggest(dir: string | null): Promise<VideoTarget>
      /** Create the file and return its id. Fails if there is one already. */
      begin(target: VideoTarget): Promise<string>
      write(id: string, piece: Uint8Array): Promise<void>
      /** Close the file, or delete it, and return its path. */
      end(id: string, keep: boolean): Promise<string>
    }
  }
  prefs: {
    get(): Promise<AppPrefs>
    set(prefs: AppPrefs): Promise<AppPrefs>
  }
  on: {
    profiles(cb: (snapshot: ProfileStoreSnapshot) => void): Unsubscribe
    connection(cb: (state: ConnectionState) => void): Unsubscribe
    session(cb: (state: SessionState) => void): Unsubscribe
    sessionData(cb: (evt: SessionDataEvent) => void): Unsubscribe
    hostKeyPrompt(cb: (prompt: HostKeyPrompt) => void): Unsubscribe
    authPrompt(cb: (prompt: AuthPrompt) => void): Unsubscribe
    transfer(cb: (state: TransferState) => void): Unsubscribe
    notice(cb: (notice: Notice) => void): Unsubscribe
  }
}
