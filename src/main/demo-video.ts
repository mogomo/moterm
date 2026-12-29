import { randomUUID } from 'node:crypto'
import { access, open, unlink, type FileHandle } from 'node:fs/promises'
import { join } from 'node:path'
import { app, session, type BrowserWindow } from 'electron'
import {
  demoVideoName,
  videoFileName,
  videoNameProblem,
  type VideoTarget
} from '../shared/demo-video.js'

interface OpenVideo {
  file: FileHandle
  path: string
  /** Set when the file carries the suggested name, which uses up its number. */
  counter: number | null
  /** Each piece waits for the one before it. */
  written: Promise<void>
}

/**
 * The MP4 files demos are recorded into.
 *
 * The window records and sends the pieces here as they are made, so a long
 * recording is never held in memory and what was recorded before a crash is
 * still on disk. An existing file is never written over.
 */
export class DemoVideos {
  /** Starts at 1 each time MOTERM does. */
  private counter = 1
  private readonly recording = new Map<string, OpenVideo>()

  constructor(private readonly defaultDir: () => string = () => app.getPath('videos')) {}

  /** The next name that is free in `dir`, or in the usual folder. */
  async suggest(dir: string | null): Promise<VideoTarget> {
    const folder = dir ?? this.defaultDir()
    return { dir: folder, name: demoVideoName(new Date(), await this.freeCounter(folder)) }
  }

  /** Create the file. Its id is what the pieces are sent with. */
  async begin({ dir, name }: VideoTarget): Promise<string> {
    const problem = videoNameProblem(name)
    if (problem) throw new Error(problem)

    const fileName = videoFileName(name)
    const free = await this.freeCounter(dir)
    const path = join(dir, fileName)
    let file: FileHandle
    try {
      file = await open(path, 'wx')
    } catch (err) {
      throw new Error(explain(err as NodeJS.ErrnoException, fileName))
    }

    const id = randomUUID()
    const counter = fileName === demoVideoName(new Date(), free) ? free : null
    this.recording.set(id, { file, path, counter, written: Promise.resolve() })
    return id
  }

  write(id: string, piece: Uint8Array): Promise<void> {
    const video = this.recording.get(id)
    if (!video) return Promise.reject(new Error('That recording is already closed.'))
    video.written = video.written.then(() => video.file.appendFile(piece))
    return video.written
  }

  /** Close the file, or remove it if nothing worth keeping was recorded. */
  async end(id: string, keep: boolean): Promise<string> {
    const video = this.recording.get(id)
    if (!video) throw new Error('That recording is already closed.')
    this.recording.delete(id)
    try {
      await video.written
    } finally {
      await video.file.close()
      if (!keep) await unlink(video.path)
    }
    if (keep && video.counter !== null) this.counter = video.counter + 1
    return video.path
  }

  private async freeCounter(dir: string): Promise<number> {
    const today = new Date()
    let counter = this.counter
    while (await exists(join(dir, demoVideoName(today, counter)))) counter += 1
    return counter
  }
}

async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false
  )
}

function explain(err: NodeJS.ErrnoException, fileName: string): string {
  switch (err.code) {
    case 'EEXIST':
      return `“${fileName}” already exists in that folder. Choose another name.`
    case 'ENOENT':
    case 'ENOTDIR':
      return 'That folder does not exist. Choose another one.'
    case 'EACCES':
    case 'EPERM':
    case 'EROFS':
      return 'MOTERM is not allowed to save in that folder. Choose another one.'
    default:
      return err.message
  }
}

/**
 * Let the window record itself, and nothing else.
 *
 * What it asks for is always answered with its own contents: never the screen,
 * never another app. That is also why macOS has no permission to ask for.
 */
export function allowRecordingOwnWindow(currentWindow: () => BrowserWindow | null): void {
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    const own = currentWindow()?.webContents.mainFrame
    if (own && request.frame === own) callback({ video: own })
    else callback({})
  })
}
