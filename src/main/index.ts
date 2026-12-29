import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { app, BrowserWindow, shell, systemPreferences } from 'electron'
import { buildAppMenu } from './menu.js'
import { AppContext } from './context.js'
import { allowRecordingOwnWindow } from './demo-video.js'
import { registerStoreHandlers, registerSshHandlers } from './ipc/register.js'
import { registerShellHandlers } from './ipc/shell.js'

const isMac = process.platform === 'darwin'
const isDev = !app.isPackaged

let mainWindow: BrowserWindow | null = null
let context: AppContext | null = null

/**
 * A last line of defence, not a licence to ignore errors.
 *
 * Electron's default for an uncaught exception in the main process is a modal
 * "A JavaScript error occurred" dialog — the worst possible answer for a
 * network app, where a socket can fail at any moment through nothing the user
 * did. Each such failure has a proper handler where it happens; this catches
 * anything that gets past one, keeps the app and its other connections alive,
 * and makes the failure visible instead of fatal.
 */
function installCrashGuards(): void {
  process.on('uncaughtException', (err: Error) => {
    console.error('[main] uncaught exception:', err)
    context?.notify({
      level: 'error',
      message: 'Something failed in the background',
      detail: err.message
    })
  })

  process.on('unhandledRejection', (reason: unknown) => {
    const err = reason instanceof Error ? reason : new Error(String(reason))
    console.error('[main] unhandled rejection:', err)
    context?.notify({
      level: 'warn',
      message: 'A background task failed',
      detail: err.message
    })
  })
}

/**
 * Development aid: with MOTERM_SMOKE_CAPTURE=<png path> the app renders, writes
 * a screenshot of the window and quits. Lets the UI be verified headlessly
 * without needing screen-recording permission.
 */
async function runSmokeCaptureIfRequested(win: BrowserWindow): Promise<void> {
  // Never in a shipped app: this writes a picture of the window — which may be
  // showing a live terminal — to any path an environment variable names.
  if (!isDev) return

  const target = process.env['MOTERM_SMOKE_CAPTURE']
  if (!target) return

  const delayMs = Number(process.env['MOTERM_SMOKE_DELAY'] ?? 1200)
  await new Promise((resolve) => setTimeout(resolve, delayMs))
  try {
    const image = await win.webContents.capturePage()
    await writeFile(target, image.toPNG())
    console.log(`[smoke] captured ${target}`)
  } catch (err) {
    console.error('[smoke] capture failed', err)
  }
  app.exit(0)
}

/**
 * Development aid: MOTERM_DEV_SEED_SECRET="<profileId>:<secret>" puts a password
 * into the vault at startup so automated UI runs skip the password dialog.
 * Ignored in packaged builds.
 */
async function seedDevSecret(ctx: AppContext): Promise<void> {
  const seed = process.env['MOTERM_DEV_SEED_SECRET']
  if (!isDev || !seed) return

  const separator = seed.indexOf(':')
  if (separator === -1) return
  const profileId = seed.slice(0, separator)
  const secret = seed.slice(separator + 1)

  try {
    await ctx.vault.set(profileId, secret)
    ctx.syncSecretIds()
    console.log(`[dev] seeded a credential for profile ${profileId}`)
  } catch (err) {
    console.error('[dev] could not seed the credential:', err)
  }
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 560,
    show: false,
    title: 'MOTERM',
    backgroundColor: '#1b1d21',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 14, y: 16 } : undefined,
    vibrancy: isMac ? 'sidebar' : undefined,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: false
    }
  })

  win.once('ready-to-show', () => {
    win.show()
    void runSmokeCaptureIfRequested(win)
  })

  // External links open in the user's browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win.webContents.getURL()) {
      event.preventDefault()
      void shell.openExternal(url)
    }
  })

  // Dev-only: the scenario harness says what it found with console.log, which
  // otherwise never leaves the window and so was never actually readable.
  if (isDev) {
    win.webContents.on('console-message', (event) => {
      if (event.message.startsWith('[dev]')) console.log(event.message)
    })
  }

  // Dev-only: open a saved session automatically, so the UI can be exercised
  // against a real server without a human typing into the dialogs.
  win.webContents.once('did-finish-load', () => {
    if (!isDev) return
    const autoconnect = process.env['MOTERM_DEV_AUTOCONNECT']
    if (autoconnect) win.webContents.send('evt:menu-command', `autoconnect:${autoconnect}`)

    // MOTERM_DEV_RUN is a JSON scenario: { profileId, tabs, multiExecCommand }
    const scenario = process.env['MOTERM_DEV_RUN']
    if (scenario) {
      win.webContents.send('evt:menu-command', `devrun:${Buffer.from(scenario).toString('base64')}`)
    }
  })

  const devServerUrl = process.env['ELECTRON_RENDERER_URL']
  if (isDev && devServerUrl) {
    void win.loadURL(devServerUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  win.on('closed', () => {
    mainWindow = null
  })

  return win
}

function focusOrCreateWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
    return
  }
  mainWindow = createWindow()
}

installCrashGuards()

// Holding a key repeats it, as in any terminal. macOS would otherwise offer a
// choice of accents. This applies to MOTERM alone and changes no saved setting.
if (isMac) systemPreferences.registerDefaults({ ApplePressAndHoldEnabled: false })

// A second instance should surface the running window rather than start over.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', focusOrCreateWindow)

  void app.whenReady().then(async () => {
    context = new AppContext()
    await context.init()
    registerStoreHandlers(context)
    registerSshHandlers(context)
    registerShellHandlers(context)
    allowRecordingOwnWindow(() => mainWindow)
    await seedDevSecret(context)

    buildAppMenu({ appearance: context.prefs.get().appearance })
    mainWindow = createWindow()

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) focusOrCreateWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (!isMac) app.quit()
  })

  // Leave no half-open SSH connections behind.
  app.on('before-quit', () => context?.connections.disconnectAll())
}
