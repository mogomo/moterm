import { ipcMain } from 'electron'
import { IpcChannel, type AuthAnswer } from '../../shared/ipc.js'
import {
  isLocalConnection,
  type AppPrefs,
  type MultiExecState,
  type NewServerProfile,
  type ServerGroup
} from '../../shared/types.js'
import type { VideoTarget } from '../../shared/demo-video.js'
import type { AppContext } from '../context.js'
import { buildAppMenu } from '../menu.js'

/**
 * Wraps a handler so a thrown error reaches the renderer as a clean message
 * rather than Electron's serialised stack trace.
 */
function handle<A extends unknown[], R>(
  channel: string,
  fn: (...args: A) => Promise<R> | R
): void {
  ipcMain.handle(channel, async (_evt, ...args) => {
    try {
      return await fn(...(args as A))
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      console.error(`[ipc] ${channel} failed:`, err)
      throw new Error(message)
    }
  })
}

export function registerStoreHandlers(ctx: AppContext): void {
  handle(IpcChannel.ProfilesSnapshot, () => ctx.profiles.snapshot())
  handle(IpcChannel.ProfileCreate, (profile: NewServerProfile) => ctx.profiles.create(profile))
  handle(IpcChannel.ProfileUpdate, (id: string, patch: Partial<NewServerProfile>) =>
    ctx.profiles.update(id, patch)
  )
  handle(IpcChannel.ProfileDelete, async (id: string) => {
    await ctx.profiles.remove(id)
    await ctx.vault.clear(id)
    ctx.syncSecretIds()
  })

  handle(IpcChannel.GroupCreate, (name: string) => ctx.profiles.createGroup(name))
  handle(IpcChannel.GroupUpdate, (id: string, patch: Partial<Omit<ServerGroup, 'id'>>) =>
    ctx.profiles.updateGroup(id, patch)
  )
  handle(IpcChannel.GroupDelete, async (id: string, withSessions: boolean) => {
    if (!withSessions) return ctx.profiles.removeGroup(id)
    for (const profileId of await ctx.profiles.removeGroupAndProfiles(id)) {
      await ctx.vault.clear(profileId)
    }
    ctx.syncSecretIds()
  })

  handle(IpcChannel.CredentialSet, async (profileId: string, secret: string) => {
    await ctx.vault.set(profileId, secret)
    ctx.syncSecretIds()
  })
  handle(IpcChannel.CredentialClear, async (profileId: string) => {
    await ctx.vault.clear(profileId)
    ctx.syncSecretIds()
  })

  handle(IpcChannel.DemoRead, () => ctx.demo.read())
  handle(IpcChannel.DemoWrite, (text: string) => ctx.demo.write(text))
  handle(IpcChannel.DemoVideoSuggest, (dir: string | null) => ctx.demoVideos.suggest(dir))
  handle(IpcChannel.DemoVideoBegin, (target: VideoTarget) => ctx.demoVideos.begin(target))
  handle(IpcChannel.DemoVideoWrite, (id: string, piece: Uint8Array) =>
    ctx.demoVideos.write(id, piece)
  )
  handle(IpcChannel.DemoVideoEnd, (id: string, keep: boolean) => ctx.demoVideos.end(id, keep))

  handle(IpcChannel.PrefsGet, () => ctx.prefs.get())
  handle(IpcChannel.PrefsSet, async (prefs: AppPrefs) => {
    const saved = await ctx.prefs.set(prefs)
    // The Appearance radio items live in the native menu, so rebuild it.
    buildAppMenu({ appearance: saved.appearance })
    return saved
  })
}

export function registerSshHandlers(ctx: AppContext): void {
  const manager = ctx.connections

  handle(IpcChannel.SshConnect, (profileId: string) => manager.connect(profileId))
  handle(IpcChannel.SshOpenLocal, () => manager.openLocalSession())
  handle(IpcChannel.SshOpenSession, (connectionId: string) =>
    // A second local tab is another shell on this Mac, not another channel.
    isLocalConnection(connectionId)
      ? manager.openLocalSession()
      : manager.openSession(connectionId)
  )
  handle(IpcChannel.SshWrite, (sessionId: string, data: string) => manager.write(sessionId, data))
  handle(IpcChannel.SshResize, (sessionId: string, cols: number, rows: number) =>
    manager.resize(sessionId, cols, rows)
  )
  handle(IpcChannel.SshCloseSession, (sessionId: string) => manager.closeSession(sessionId))
  handle(IpcChannel.SshDisconnect, (connectionId: string) => manager.disconnect(connectionId))

  handle(IpcChannel.SshAnswerHostKey, (requestId: string, accept: boolean) =>
    manager.broker.resolveHostKey(requestId, accept)
  )
  handle(IpcChannel.SshAnswerAuth, (answer: AuthAnswer) => manager.broker.resolveAuth(answer))

  handle(IpcChannel.SftpRealpath, async (connectionId: string, path: string) =>
    (await manager.files(connectionId)).realpath(path)
  )
  handle(IpcChannel.SftpList, async (connectionId: string, path: string) =>
    (await manager.files(connectionId)).list(path)
  )
  handle(IpcChannel.SftpListDir, async (connectionId: string, path: string) =>
    (await manager.files(connectionId)).listDir(path)
  )
  handle(IpcChannel.SftpMkdir, async (connectionId: string, path: string) =>
    (await manager.files(connectionId)).mkdir(path)
  )
  handle(IpcChannel.SftpRename, async (connectionId: string, from: string, to: string) =>
    (await manager.files(connectionId)).rename(from, to)
  )
  handle(IpcChannel.SftpDelete, async (connectionId: string, path: string, recursive: boolean) =>
    (await manager.files(connectionId)).remove(path, recursive)
  )
  handle(
    IpcChannel.SftpUpload,
    async (connectionId: string, localPaths: string[], remoteDir: string, jobId?: string) =>
      // On this Mac there is nothing to upload: it is a copy from one folder to
      // another, shown in the same list so it is still accounted for.
      isLocalConnection(connectionId)
        ? manager.transfers.copyLocal(connectionId, localPaths, remoteDir, jobId)
        : manager.transfers.upload(
            connectionId,
            await manager.sftp(connectionId),
            localPaths,
            remoteDir,
            jobId
          )
  )
  handle(
    IpcChannel.SftpDownload,
    async (connectionId: string, remotePaths: string[], localDir: string, jobId?: string) =>
      isLocalConnection(connectionId)
        ? manager.transfers.copyLocal(connectionId, remotePaths, localDir, jobId)
        : manager.transfers.download(
            connectionId,
            await manager.sftp(connectionId),
            remotePaths,
            localDir,
            jobId
          )
  )
  handle(IpcChannel.SftpCancelTransfer, (transferId: string) =>
    manager.transfers.cancel(transferId)
  )
  handle(IpcChannel.SftpCancelJob, (jobId: string) => manager.transfers.cancelJob(jobId))

  handle(IpcChannel.MultiExecSet, (state: MultiExecState) => manager.multiExec.set(state))
  handle(IpcChannel.MultiExecBroadcast, (data: string) => {
    manager.multiExec.send(data)
  })
}
