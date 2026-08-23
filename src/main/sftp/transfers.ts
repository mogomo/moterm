import { randomUUID } from 'node:crypto'
import { cp, mkdir, readdir, stat } from 'node:fs/promises'
import { basename, join, posix } from 'node:path'
import type { TransferDirection, TransferState } from '../../shared/types.js'
import { RateMeter } from './rate.js'
import { isSafeRemoteName, type SftpService } from './service.js'

/**
 * Tuning for ssh2's fastGet/fastPut. These pipeline many outstanding reads or
 * writes at once, which is the whole ballgame over a network link: measured
 * against the test host, a plain stream managed 0.15 MB/s while fastPut with
 * these settings reached 3.0 MB/s for the same file.
 */
const CHUNK_SIZE = 32 * 1024
const CONCURRENCY = 64

/** How often progress is pushed to the UI, in milliseconds. */
const PROGRESS_INTERVAL = 100

interface QueuedWork {
  state: TransferState
  run: () => Promise<void>
}

/**
 * Upload and download queue.
 *
 * Work runs one file at a time so a large batch cannot saturate the connection
 * the terminals are sharing. A transfer that has not started yet can be
 * cancelled; once ssh2 has begun a file it runs to completion, so the UI only
 * offers cancellation while a transfer is still queued.
 */
export class TransferQueue {
  private readonly jobs = new Map<string, TransferState>()
  private readonly pending: QueuedWork[] = []
  private draining = false

  constructor(private readonly publish: (state: TransferState) => void) {}

  list(): TransferState[] {
    return [...this.jobs.values()].map((state) => ({ ...state }))
  }

  /**
   * Drop every file of one copy that has not started yet.
   *
   * The file being sent at this moment runs to completion — ssh2's fast paths
   * have no way to be stopped part-way and the alternative is an order of
   * magnitude slower — but nothing after it is sent. What the renderer does
   * about the bytes that did land is its own business: a copy to a terminal
   * puts them in a staging folder and takes that folder away.
   */
  cancelJob(jobId: string): number {
    let stopped = 0
    for (const state of this.jobs.values()) {
      if (state.jobId !== jobId || state.status !== 'queued') continue
      this.cancel(state.id)
      stopped += 1
    }
    return stopped
  }

  /** Cancels a transfer that has not started yet. Active transfers finish. */
  cancel(transferId: string): void {
    const state = this.jobs.get(transferId)
    if (!state || state.status !== 'queued') return

    const index = this.pending.findIndex((work) => work.state.id === transferId)
    if (index !== -1) this.pending.splice(index, 1)
    this.patch(state, { status: 'cancelled', finishedAt: Date.now() })
  }

  async upload(
    connectionId: string,
    sftp: SftpService,
    localPaths: string[],
    remoteDir: string,
    jobId?: string
  ): Promise<string[]> {
    const created: string[] = []
    for (const localPath of localPaths) {
      const stats = await stat(localPath)
      if (stats.isDirectory()) {
        created.push(
          ...(await this.uploadDirectory(connectionId, sftp, localPath, remoteDir, jobId))
        )
      } else {
        const remotePath = posix.join(remoteDir, basename(localPath))
        created.push(remotePath)
        this.enqueue(
          connectionId,
          'upload',
          localPath,
          remotePath,
          stats.size,
          (onProgress) => this.fastPut(sftp, localPath, remotePath, onProgress),
          jobId
        )
      }
    }
    await this.drain()
    return created
  }

  async download(
    connectionId: string,
    sftp: SftpService,
    remotePaths: string[],
    localDir: string,
    jobId?: string
  ): Promise<string[]> {
    const created: string[] = []
    for (const remotePath of remotePaths) {
      const stats = await sftp.stat(remotePath)
      if (stats.isDirectory()) {
        created.push(
          ...(await this.downloadDirectory(connectionId, sftp, remotePath, localDir, jobId))
        )
      } else {
        const localPath = join(localDir, posix.basename(remotePath))
        created.push(localPath)
        this.enqueue(
          connectionId,
          'download',
          localPath,
          remotePath,
          stats.size ?? 0,
          (onProgress) => this.fastGet(sftp, remotePath, localPath, onProgress),
          jobId
        )
      }
    }
    await this.drain()
    return created
  }

  /**
   * Copying inside this Mac, for the file panel when it is pointed at the local
   * machine. Nothing is transferred anywhere, but it is shown in the same list
   * as everything else so "where did my file go" has one answer.
   */
  async copyLocal(
    connectionId: string,
    sources: string[],
    targetDir: string,
    jobId?: string
  ): Promise<string[]> {
    const created: string[] = []

    for (const source of sources) {
      const target = join(targetDir, basename(source))
      // Dropping something back into the folder it already lives in.
      if (target === source) continue

      created.push(target)
      const { size } = await stat(source)
      this.enqueue(
        connectionId,
        'download',
        target,
        source,
        size,
        async (onProgress) => {
          await cp(source, target, { recursive: true, errorOnExist: false, force: true })
          onProgress(size)
        },
        jobId
      )
    }

    await this.drain()
    return created
  }

  private async uploadDirectory(
    connectionId: string,
    sftp: SftpService,
    localDir: string,
    remoteParent: string,
    jobId?: string
  ): Promise<string[]> {
    const remoteDir = posix.join(remoteParent, basename(localDir))
    await sftp.mkdir(remoteDir).catch(() => {
      // Already present is fine; a genuine permission error surfaces per file.
    })

    const created: string[] = [remoteDir]
    for (const entry of await readdir(localDir, { withFileTypes: true })) {
      const child = join(localDir, entry.name)
      if (entry.isDirectory()) {
        created.push(...(await this.uploadDirectory(connectionId, sftp, child, remoteDir, jobId)))
      } else if (entry.isFile()) {
        const remotePath = posix.join(remoteDir, entry.name)
        const { size } = await stat(child)
        this.enqueue(
          connectionId,
          'upload',
          child,
          remotePath,
          size,
          (onProgress) => this.fastPut(sftp, child, remotePath, onProgress),
          jobId
        )
      }
    }
    return created
  }

  private async downloadDirectory(
    connectionId: string,
    sftp: SftpService,
    remoteDir: string,
    localParent: string,
    jobId?: string
  ): Promise<string[]> {
    const localDir = join(localParent, posix.basename(remoteDir))
    await mkdir(localDir, { recursive: true })

    const created: string[] = [localDir]
    for (const entry of await sftp.list(remoteDir)) {
      if (entry.kind === 'directory') {
        if (!isSafeRemoteName(entry.name)) continue
        created.push(
          ...(await this.downloadDirectory(connectionId, sftp, entry.path, localDir, jobId))
        )
      } else if (entry.kind === 'file') {
        // list() already drops unsafe names; checked again here because this is
        // the point where a server-chosen string becomes a local write path.
        if (!isSafeRemoteName(entry.name)) continue
        const localPath = join(localDir, entry.name)
        this.enqueue(
          connectionId,
          'download',
          localPath,
          entry.path,
          entry.size,
          (onProgress) => this.fastGet(sftp, entry.path, localPath, onProgress),
          jobId
        )
      }
    }
    return created
  }

  private enqueue(
    connectionId: string,
    direction: TransferDirection,
    localPath: string,
    remotePath: string,
    totalBytes: number,
    execute: (onProgress: (bytes: number) => void) => Promise<void>,
    jobId?: string
  ): void {
    const state: TransferState = {
      id: randomUUID(),
      connectionId,
      direction,
      localPath,
      remotePath,
      bytesTransferred: 0,
      totalBytes,
      status: 'queued',
      startedAt: Date.now()
    }
    if (jobId) state.jobId = jobId
    this.jobs.set(state.id, state)
    this.publish({ ...state })

    this.pending.push({
      state,
      run: async () => {
        // A cancel between queueing and running takes effect here.
        if (state.status === 'cancelled') return
        this.patch(state, { status: 'active', startedAt: Date.now() })

        let lastPublished = 0
        const rate = new RateMeter()
        try {
          await execute((bytes) => {
            state.bytesTransferred = bytes
            const now = Date.now()
            rate.note(bytes, now)
            if (now - lastPublished > PROGRESS_INTERVAL) {
              lastPublished = now
              const perSecond = rate.perSecond()
              if (perSecond !== null) state.bytesPerSecond = perSecond
              this.publish({ ...state })
            }
          })
          this.patch(state, {
            bytesTransferred: totalBytes || state.bytesTransferred,
            status: 'done',
            // A finished transfer has no speed; leaving the last reading on it
            // would leave a number that looks live sitting under a done row.
            bytesPerSecond: undefined,
            finishedAt: Date.now()
          })
        } catch (err) {
          this.patch(state, {
            status: 'error',
            message: err instanceof Error ? err.message : String(err),
            bytesPerSecond: undefined,
            finishedAt: Date.now()
          })
        }
      }
    })
  }

  /** Runs queued work sequentially; safe to call while already draining. */
  private async drain(): Promise<void> {
    if (this.draining) {
      while (this.draining) await new Promise((resolve) => setTimeout(resolve, 25))
      return
    }

    this.draining = true
    try {
      while (this.pending.length > 0) {
        const work = this.pending.shift()
        if (work) await work.run()
      }
    } finally {
      this.draining = false
    }
  }

  private fastPut(
    sftp: SftpService,
    localPath: string,
    remotePath: string,
    onProgress: (bytes: number) => void
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      sftp.wrapper.fastPut(
        localPath,
        remotePath,
        {
          chunkSize: CHUNK_SIZE,
          concurrency: CONCURRENCY,
          step: (transferred: number) => onProgress(transferred)
        },
        (err) => (err ? reject(err) : resolve())
      )
    })
  }

  private fastGet(
    sftp: SftpService,
    remotePath: string,
    localPath: string,
    onProgress: (bytes: number) => void
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      sftp.wrapper.fastGet(
        remotePath,
        localPath,
        {
          chunkSize: CHUNK_SIZE,
          concurrency: CONCURRENCY,
          step: (transferred: number) => onProgress(transferred)
        },
        (err) => (err ? reject(err) : resolve())
      )
    })
  }

  private patch(state: TransferState, changes: Partial<TransferState>): void {
    Object.assign(state, changes)
    this.publish({ ...state })
  }
}
