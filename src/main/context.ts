import { BrowserWindow } from 'electron'
import { IpcChannel } from '../shared/ipc.js'
import type { Notice } from '../shared/ipc.js'
import { DemoVideos } from './demo-video.js'
import { ConnectionManager } from './ssh/manager.js'
import { CredentialVault } from './store/credentials.js'
import { DemoStore } from './store/demo.js'
import { PrefsStore } from './store/prefs.js'
import { ProfileStore } from './store/profiles.js'

/**
 * Shared main-process state. Everything privileged hangs off here so modules
 * can reach the stores and push events without importing each other.
 */
export class AppContext {
  readonly profiles = new ProfileStore()
  readonly vault = new CredentialVault()
  readonly prefs = new PrefsStore()
  readonly demo = new DemoStore()
  readonly demoVideos = new DemoVideos()
  // Declared last: the manager reads the stores above.
  readonly connections = new ConnectionManager(this)

  async init(): Promise<void> {
    await Promise.all([this.profiles.load(), this.vault.load(), this.prefs.load()])
    this.profiles.setSecretIds(this.vault.ids())

    // Reading it creates it, so the file is there to be edited from the start.
    // It is not worth failing to launch over.
    await this.demo.read().catch((err) => console.error('[demo] no statements file:', err))

    // Any profile change is pushed straight to the UI.
    this.profiles.onChange((snapshot) => this.broadcast(IpcChannel.EvtProfiles, snapshot))
  }

  /** Reflect vault contents back into profile snapshots after a set/clear. */
  syncSecretIds(): void {
    this.profiles.setSecretIds(this.vault.ids())
  }

  broadcast(channel: string, payload: unknown): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(channel, payload)
    }
  }

  notify(notice: Notice): void {
    this.broadcast(IpcChannel.EvtNotice, notice)
  }
}
