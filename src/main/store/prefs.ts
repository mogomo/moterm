import { join } from 'node:path'
import { app } from 'electron'
import { demoPrefs } from '../../shared/demo-statements.js'
import { DEFAULT_PREFS, type AppPrefs } from '../../shared/types.js'
import { readJsonFile, writeJsonFile } from './json-file.js'

/** Application preferences, merged over defaults so new keys appear on upgrade. */
export class PrefsStore {
  private readonly file: string
  private prefs: AppPrefs = structuredClone(DEFAULT_PREFS)

  constructor(userDataPath = app.getPath('userData')) {
    this.file = join(userDataPath, 'prefs.json')
  }

  async load(): Promise<void> {
    const stored = await readJsonFile<Partial<AppPrefs>>(this.file, {})
    this.prefs = {
      ...DEFAULT_PREFS,
      ...stored,
      terminal: { ...DEFAULT_PREFS.terminal, ...(stored.terminal ?? {}) },
      layout: { ...DEFAULT_PREFS.layout, ...(stored.layout ?? {}) },
      demo: demoPrefs(stored.demo)
    }
  }

  get(): AppPrefs {
    return structuredClone(this.prefs)
  }

  async set(next: AppPrefs): Promise<AppPrefs> {
    this.prefs = {
      ...DEFAULT_PREFS,
      ...next,
      terminal: { ...DEFAULT_PREFS.terminal, ...next.terminal },
      layout: { ...DEFAULT_PREFS.layout, ...next.layout },
      demo: demoPrefs(next.demo)
    }
    await writeJsonFile(this.file, this.prefs)
    return this.get()
  }
}
