import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import { DEMO_FILE_HEADER, type DemoFile } from '../../shared/demo-statements.js'

/**
 * The demo statements, kept as a text file beside the app's other data.
 *
 * It is read from disk every time and never cached: the file is meant to be
 * edited outside MOTERM as well, and what is on disk is always what counts.
 */
export class DemoStore {
  private readonly file: string

  constructor(userDataPath = app.getPath('userData')) {
    this.file = join(userDataPath, 'demo-statements.txt')
  }

  /** The list, created with only its title line if there is no file yet. */
  async read(): Promise<DemoFile> {
    try {
      return { path: this.file, text: await readFile(this.file, 'utf8') }
    } catch (err) {
      // Only a missing file is replaced; one that cannot be read is left alone.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err
    }
    await this.write(DEMO_FILE_HEADER)
    return { path: this.file, text: DEMO_FILE_HEADER }
  }

  /** Atomic, and readable only by the user, like everything else the app keeps. */
  async write(text: string): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    await writeFile(tmp, text, { mode: 0o600 })
    await rename(tmp, this.file)
    await chmod(this.file, 0o600)
  }
}
