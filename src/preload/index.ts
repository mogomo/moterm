import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { IpcChannel } from '../shared/ipc.js'
import type {
  AuthAnswer,
  ConnectResult,
  DragStaging,
  MotermApi,
  Notice,
  SessionDataEvent,
  Unsubscribe
} from '../shared/ipc.js'
import type { DemoFile } from '../shared/demo-statements.js'
import type { VideoTarget } from '../shared/demo-video.js'
import type {
  AppPrefs,
  AuthPrompt,
  ConnectionState,
  HostKeyPrompt,
  MultiExecState,
  NewServerProfile,
  ProfileStoreSnapshot,
  ServerGroup,
  ServerProfile,
  SessionState,
  SftpEntry,
  SftpListing,
  TransferState
} from '../shared/types.js'

/** Subscribe to a main-process event, returning an unsubscribe function. */
function subscribe<T>(channel: string, cb: (payload: T) => void): Unsubscribe {
  const listener = (_evt: IpcRendererEvent, payload: T): void => cb(payload)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: MotermApi = {
  profiles: {
    snapshot: () => ipcRenderer.invoke(IpcChannel.ProfilesSnapshot) as Promise<ProfileStoreSnapshot>,
    create: (profile: NewServerProfile) =>
      ipcRenderer.invoke(IpcChannel.ProfileCreate, profile) as Promise<ServerProfile>,
    update: (id, patch) =>
      ipcRenderer.invoke(IpcChannel.ProfileUpdate, id, patch) as Promise<ServerProfile>,
    remove: (id) => ipcRenderer.invoke(IpcChannel.ProfileDelete, id) as Promise<void>,
    createGroup: (name) => ipcRenderer.invoke(IpcChannel.GroupCreate, name) as Promise<ServerGroup>,
    updateGroup: (id, patch) =>
      ipcRenderer.invoke(IpcChannel.GroupUpdate, id, patch) as Promise<ServerGroup>,
    removeGroup: (id, withSessions) =>
      ipcRenderer.invoke(IpcChannel.GroupDelete, id, withSessions) as Promise<void>
  },
  credentials: {
    set: (profileId, secret) =>
      ipcRenderer.invoke(IpcChannel.CredentialSet, profileId, secret) as Promise<void>,
    clear: (profileId) => ipcRenderer.invoke(IpcChannel.CredentialClear, profileId) as Promise<void>
  },
  ssh: {
    connect: (profileId) => ipcRenderer.invoke(IpcChannel.SshConnect, profileId) as Promise<ConnectResult>,
    openLocal: () => ipcRenderer.invoke(IpcChannel.SshOpenLocal) as Promise<string>,
    openSession: (connectionId) =>
      ipcRenderer.invoke(IpcChannel.SshOpenSession, connectionId) as Promise<string>,
    write: (sessionId, data) => ipcRenderer.invoke(IpcChannel.SshWrite, sessionId, data) as Promise<void>,
    resize: (sessionId, cols, rows) =>
      ipcRenderer.invoke(IpcChannel.SshResize, sessionId, cols, rows) as Promise<void>,
    closeSession: (sessionId) =>
      ipcRenderer.invoke(IpcChannel.SshCloseSession, sessionId) as Promise<void>,
    disconnect: (connectionId) =>
      ipcRenderer.invoke(IpcChannel.SshDisconnect, connectionId) as Promise<void>,
    answerHostKey: (requestId, accept) =>
      ipcRenderer.invoke(IpcChannel.SshAnswerHostKey, requestId, accept) as Promise<void>,
    answerAuth: (answer: AuthAnswer) =>
      ipcRenderer.invoke(IpcChannel.SshAnswerAuth, answer) as Promise<void>
  },
  sftp: {
    realpath: (connectionId, path) =>
      ipcRenderer.invoke(IpcChannel.SftpRealpath, connectionId, path) as Promise<string>,
    list: (connectionId, path) =>
      ipcRenderer.invoke(IpcChannel.SftpList, connectionId, path) as Promise<SftpEntry[]>,
    listDir: (connectionId, path) =>
      ipcRenderer.invoke(IpcChannel.SftpListDir, connectionId, path) as Promise<SftpListing>,
    mkdir: (connectionId, path) =>
      ipcRenderer.invoke(IpcChannel.SftpMkdir, connectionId, path) as Promise<void>,
    rename: (connectionId, from, to) =>
      ipcRenderer.invoke(IpcChannel.SftpRename, connectionId, from, to) as Promise<void>,
    remove: (connectionId, path, recursive) =>
      ipcRenderer.invoke(IpcChannel.SftpDelete, connectionId, path, recursive) as Promise<void>,
    upload: (connectionId, localPaths, remoteDir, jobId) =>
      ipcRenderer.invoke(
        IpcChannel.SftpUpload,
        connectionId,
        localPaths,
        remoteDir,
        jobId
      ) as Promise<string[]>,
    download: (connectionId, remotePaths, localDir, jobId) =>
      ipcRenderer.invoke(
        IpcChannel.SftpDownload,
        connectionId,
        remotePaths,
        localDir,
        jobId
      ) as Promise<string[]>,
    cancelTransfer: (transferId) =>
      ipcRenderer.invoke(IpcChannel.SftpCancelTransfer, transferId) as Promise<void>,
    cancelJob: (jobId) => ipcRenderer.invoke(IpcChannel.SftpCancelJob, jobId) as Promise<number>
  },
  shell: {
    pickFiles: () => ipcRenderer.invoke(IpcChannel.DialogPickFiles) as Promise<string[]>,
    pickDirectory: () => ipcRenderer.invoke(IpcChannel.DialogPickDirectory) as Promise<string | null>,
    stageForDrag: (connectionId, remotePaths, jobId) =>
      ipcRenderer.invoke(
        IpcChannel.ShellStageForDrag,
        connectionId,
        remotePaths,
        jobId
      ) as Promise<DragStaging>,
    startDrag: (localPaths) =>
      ipcRenderer.invoke(IpcChannel.ShellStartDrag, localPaths) as Promise<void>,
    revealFile: (path) => ipcRenderer.invoke(IpcChannel.ShellRevealFile, path) as Promise<void>,
    homeDir: () => ipcRenderer.invoke(IpcChannel.ShellHomeDir) as Promise<string>,
    sessionCwd: (sessionId) =>
      ipcRenderer.invoke(IpcChannel.ShellSessionCwd, sessionId) as Promise<string | null>
  },
  clipboard: {
    read: () => ipcRenderer.invoke(IpcChannel.ClipboardRead) as Promise<string>,
    write: (text: string) => ipcRenderer.invoke(IpcChannel.ClipboardWrite, text) as Promise<void>
  },
  multiExec: {
    set: (state: MultiExecState) => ipcRenderer.invoke(IpcChannel.MultiExecSet, state) as Promise<void>,
    broadcast: (data) => ipcRenderer.invoke(IpcChannel.MultiExecBroadcast, data) as Promise<void>
  },
  demo: {
    read: () => ipcRenderer.invoke(IpcChannel.DemoRead) as Promise<DemoFile>,
    write: (text) => ipcRenderer.invoke(IpcChannel.DemoWrite, text) as Promise<void>,
    video: {
      suggest: (dir) => ipcRenderer.invoke(IpcChannel.DemoVideoSuggest, dir) as Promise<VideoTarget>,
      begin: (target) => ipcRenderer.invoke(IpcChannel.DemoVideoBegin, target) as Promise<string>,
      write: (id, piece) =>
        ipcRenderer.invoke(IpcChannel.DemoVideoWrite, id, piece) as Promise<void>,
      end: (id, keep) => ipcRenderer.invoke(IpcChannel.DemoVideoEnd, id, keep) as Promise<string>
    }
  },
  prefs: {
    get: () => ipcRenderer.invoke(IpcChannel.PrefsGet) as Promise<AppPrefs>,
    set: (prefs) => ipcRenderer.invoke(IpcChannel.PrefsSet, prefs) as Promise<AppPrefs>
  },
  on: {
    profiles: (cb) => subscribe<ProfileStoreSnapshot>(IpcChannel.EvtProfiles, cb),
    connection: (cb) => subscribe<ConnectionState>(IpcChannel.EvtConnection, cb),
    session: (cb) => subscribe<SessionState>(IpcChannel.EvtSession, cb),
    sessionData: (cb) => subscribe<SessionDataEvent>(IpcChannel.EvtSessionData, cb),
    hostKeyPrompt: (cb) => subscribe<HostKeyPrompt>(IpcChannel.EvtHostKeyPrompt, cb),
    authPrompt: (cb) => subscribe<AuthPrompt>(IpcChannel.EvtAuthPrompt, cb),
    transfer: (cb) => subscribe<TransferState>(IpcChannel.EvtTransfer, cb),
    notice: (cb) => subscribe<Notice>(IpcChannel.EvtNotice, cb)
  }
}

/**
 * Electron removed File.path; webUtils is the supported way to learn where a
 * dropped file lives so it can be uploaded.
 */
const files = {
  pathFor: (file: File): string => webUtils.getPathForFile(file)
}

/** Menu commands arrive on their own channel and drive renderer-side actions. */
const menu = {
  onCommand: (cb: (command: string) => void): Unsubscribe =>
    subscribe<string>('evt:menu-command', cb)
}

contextBridge.exposeInMainWorld('moterm', api)
contextBridge.exposeInMainWorld('motermMenu', menu)
contextBridge.exposeInMainWorld('motermFiles', files)

export type MotermMenuApi = typeof menu
export type MotermFilesApi = typeof files
