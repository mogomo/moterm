import { mkdtemp } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { BrowserWindow, clipboard, dialog, ipcMain, nativeImage, shell } from 'electron'
import { IpcChannel, type DragStaging } from '../../shared/ipc.js'
import { isLocalConnection } from '../../shared/types.js'
import type { AppContext } from '../context.js'
import { currentDirectoryOf } from '../local/cwd.js'

/**
 * A 1×1 transparent image. startDrag insists on an icon; Finder substitutes its
 * own file icon during the drag, so the placeholder is never actually seen.
 */
const DRAG_ICON = nativeImage.createFromDataURL(
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
)

export function registerShellHandlers(ctx: AppContext): void {
  ipcMain.handle(IpcChannel.DialogPickFiles, async () => {
    const window = BrowserWindow.getFocusedWindow()
    const result = window
      ? await dialog.showOpenDialog(window, {
          title: 'Upload to server',
          properties: ['openFile', 'multiSelections', 'openDirectory']
        })
      : await dialog.showOpenDialog({ properties: ['openFile', 'multiSelections'] })
    return result.canceled ? [] : result.filePaths
  })

  ipcMain.handle(IpcChannel.DialogPickDirectory, async () => {
    const window = BrowserWindow.getFocusedWindow()
    const result = window
      ? await dialog.showOpenDialog(window, {
          title: 'Download to folder',
          properties: ['openDirectory', 'createDirectory']
        })
      : await dialog.showOpenDialog({ properties: ['openDirectory'] })
    return result.canceled ? null : (result.filePaths[0] ?? null)
  })

  ipcMain.handle(IpcChannel.ShellRevealFile, (_evt, path: string) => {
    shell.showItemInFolder(path)
  })

  ipcMain.handle(IpcChannel.ShellHomeDir, () => homedir())

  /*
   * Where a local terminal is, asked of macOS rather than of the shell.
   *
   * Shells on a server can only be asked by reading the escape sequences they
   * choose to print, and most are not set up to print any. A shell on this Mac
   * is a process of ours, so the honest answer is available for the asking —
   * and where it is not, null says so rather than something plausible.
   */
  ipcMain.handle(IpcChannel.ShellSessionCwd, async (_evt, sessionId: string) => {
    const pid = ctx.connections.localShellPid(sessionId)
    if (pid === undefined) return null
    return currentDirectoryOf(pid)
  })

  /*
   * Copy and paste go through the real system pasteboard rather than the
   * renderer's async Clipboard API: that API needs a secure context and user
   * activation, neither of which holds for a menu command or a terminal
   * selection in a file:// page. Going via the main process also means text
   * copied here is immediately pasteable in any other Mac app, and vice versa.
   */
  ipcMain.handle(IpcChannel.ClipboardRead, () => clipboard.readText())

  ipcMain.handle(IpcChannel.ClipboardWrite, (_evt, text: string) => {
    // Never clear the pasteboard: an empty selection means "nothing to copy",
    // not "throw away what the user copied earlier".
    if (typeof text === 'string' && text.length > 0) clipboard.writeText(text)
  })

  /**
   * Dragging a remote file out to Finder, in two steps.
   *
   * A native drag can only carry files that exist locally, so the selection is
   * downloaded to a temporary folder first. The staging is a call of its own so
   * the renderer learns where the files landed *before* the drag starts: a drop
   * back inside MOTERM can then recognise its own staged files and copy the
   * originals on the server, rather than uploading the copies it just made.
   */
  ipcMain.handle(
    IpcChannel.ShellStageForDrag,
    async (
      _evt,
      connectionId: string,
      remotePaths: string[],
      jobId?: string
    ): Promise<DragStaging> => {
      if (remotePaths.length === 0) return { stagingDir: '', localPaths: [] }

      // Files on this Mac are already where a drag can reach them. Copying them
      // to a temporary folder first would only make the drag slower and leave
      // Finder holding copies instead of the originals.
      if (isLocalConnection(connectionId)) {
        return { stagingDir: '', localPaths: remotePaths }
      }

      const stagingDir = await mkdtemp(join(tmpdir(), 'moterm-drag-'))
      const sftp = await ctx.connections.sftp(connectionId)
      const localPaths = await ctx.connections.transfers.download(
        connectionId,
        sftp,
        remotePaths,
        stagingDir,
        jobId
      )
      return { stagingDir, localPaths }
    }
  )

  ipcMain.handle(IpcChannel.ShellStartDrag, (evt, localPaths: string[]) => {
    if (localPaths.length === 0) return
    evt.sender.startDrag({
      // startDrag needs `file` even when handing over several paths.
      file: localPaths[0]!,
      files: localPaths,
      icon: DRAG_ICON
    })
  })
}
