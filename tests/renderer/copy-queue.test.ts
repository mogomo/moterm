import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { progressOf, useCopyQueue } from '../../src/renderer/src/state/copy-queue.js'
import { useSessions } from '../../src/renderer/src/state/sessions.js'
import type { DeliveryPlan } from '../../src/renderer/src/lib/delivery.js'
import type { SendTarget } from '../../src/renderer/src/lib/send-targets.js'
import { LOCAL_CONNECTION_ID, type TransferState } from '../../src/shared/types.js'

/**
 * A copy that has been agreed to is work handed over, not a modal to sit
 * through. What that has to mean, to be worth anything:
 *
 *   the window is free       the moment it is agreed to, not when it lands
 *   a second one waits       links are not faster for being shared
 *   either can be stopped    including one already running
 *   stopping undoes it       what was sent is in a staging folder, and goes
 *
 * These drive the real store against a stubbed bridge, so what is tested is the
 * queue's own behaviour rather than a description of it.
 */

/** Lets a test hold a step open and decide when it finishes. */
function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

function target(overrides: Partial<SendTarget> = {}): SendTarget {
  return {
    sessionId: 's1',
    title: 'Beta',
    host: 'beta.example',
    connectionId: 'c-beta',
    local: false,
    directory: { known: false, path: null, label: 'not reported', source: null },
    activity: 'unknown',
    usable: true,
    reason: null,
    ...overrides
  }
}

/** A copy from this Mac to a server: one upload, then one command. */
function crossingPlan(id: string, files = ['a.txt']): DeliveryPlan {
  return {
    id,
    files,
    source: {
      connectionId: LOCAL_CONNECTION_ID,
      paths: files.map((name) => `/Users/mo/${name}`),
      label: 'this Mac',
      folder: '/Users/mo'
    },
    target: target(),
    destination: { kind: 'shell' },
    action: 'copy',
    crossesNetwork: true
  }
}

/** A copy that never leaves one machine: one command and nothing else. */
function localPlan(id: string): DeliveryPlan {
  return {
    ...crossingPlan(id),
    source: {
      connectionId: 'c-beta',
      paths: ['/srv/a.txt'],
      label: 'beta.example',
      folder: '/srv'
    },
    crossesNetwork: false
  }
}

interface Bridge {
  upload: ReturnType<typeof vi.fn>
  mkdir: ReturnType<typeof vi.fn>
  remove: ReturnType<typeof vi.fn>
  cancelJob: ReturnType<typeof vi.fn>
  write: ReturnType<typeof vi.fn>
  /** Pushes a transfer event the way the main process would. */
  emit: (state: TransferState) => void
}

let bridge: Bridge

function installBridge(): Bridge {
  const listeners: ((state: TransferState) => void)[] = []
  const api = {
    upload: vi.fn(async () => ['/tmp/staging/a.txt']),
    mkdir: vi.fn(async () => undefined),
    remove: vi.fn(async () => undefined),
    cancelJob: vi.fn(async () => 0),
    write: vi.fn(async () => undefined),
    emit: (state: TransferState) => listeners.forEach((listener) => listener(state))
  }

  ;(globalThis as { window?: unknown }).window = {
    moterm: {
      sftp: {
        upload: api.upload,
        mkdir: api.mkdir,
        remove: api.remove,
        cancelJob: api.cancelJob
      },
      ssh: { write: api.write },
      shell: { stageForDrag: vi.fn(async () => ({ stagingDir: '', localPaths: [] })) },
      on: {
        transfer: (cb: (state: TransferState) => void) => {
          listeners.push(cb)
          return () => {}
        }
      }
    }
  }

  return api
}

beforeEach(() => {
  bridge = installBridge()
  useCopyQueue.setState({ jobs: [], transfers: {} })
  useCopyQueue.getState().init()

  // The terminal a copy is aimed at, open and connected.
  useSessions.setState({
    sessions: [
      { id: 's1', connectionId: 'c-beta', profileId: 'p-beta', title: 'Beta', status: 'connected' }
    ],
    connections: {
      'c-beta': { id: 'c-beta', profileId: 'p-beta', status: 'connected', sessionCount: 1 }
    },
    notice: null
  })
})

afterEach(() => {
  delete (globalThis as { window?: unknown }).window
})

describe('handing a copy over', () => {
  it('takes it and returns at once, without waiting for anything', async () => {
    const held = deferred<string[]>()
    bridge.upload.mockReturnValue(held.promise)

    const id = useCopyQueue.getState().enqueue(crossingPlan('p1'))
    // enqueue returned; nothing has been awaited. That is the whole point.
    expect(useCopyQueue.getState().jobs).toHaveLength(1)

    await flush()
    expect(useCopyQueue.getState().jobs[0]!.status).toBe('running')

    held.resolve(['/tmp/staging/a.txt'])
    await flush()
    await flush()
    expect(useCopyQueue.getState().jobs.find((j) => j.id === id)!.status).toBe('done')
  })

  it('ends as a command typed into the target shell', async () => {
    useCopyQueue.getState().enqueue(localPlan('p1'))
    await flush()
    await flush()

    expect(bridge.write).toHaveBeenCalledTimes(1)
    expect(bridge.write.mock.calls[0]![0]).toBe('s1')
  })
})

describe('a second copy asked for while the first is running', () => {
  it('waits its turn rather than sharing the link', async () => {
    const first = deferred<string[]>()
    const second = deferred<string[]>()
    bridge.upload.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)

    useCopyQueue.getState().enqueue(crossingPlan('p1'))
    await flush()
    useCopyQueue.getState().enqueue(crossingPlan('p2'))
    await flush()

    const [a, b] = useCopyQueue.getState().jobs
    expect(a!.status).toBe('running')
    expect(b!.status).toBe('queued')
    // Only the first has been asked to upload anything: the second is not
    // sharing the link, it is waiting for it.
    expect(bridge.upload).toHaveBeenCalledTimes(1)

    first.resolve(['/tmp/staging/a.txt'])
    await flush()
    await flush()
    await flush()

    expect(useCopyQueue.getState().jobs[0]!.status).toBe('done')
    expect(useCopyQueue.getState().jobs[1]!.status).toBe('running')
    expect(bridge.upload).toHaveBeenCalledTimes(2)

    second.resolve(['/tmp/staging/a.txt'])
    await flush()
    await flush()
    expect(useCopyQueue.getState().jobs[1]!.status).toBe('done')
  })
})

describe('stopping a copy', () => {
  it('takes a waiting one out of the queue, and it never runs', async () => {
    const first = deferred<string[]>()
    bridge.upload.mockReturnValueOnce(first.promise)

    useCopyQueue.getState().enqueue(crossingPlan('p1'))
    await flush()
    const second = useCopyQueue.getState().enqueue(crossingPlan('p2'))

    useCopyQueue.getState().cancel(second)
    expect(useCopyQueue.getState().jobs[1]!.status).toBe('cancelled')

    first.resolve(['/tmp/staging/a.txt'])
    await flush()
    await flush()
    await flush()

    // One upload, one command: the cancelled copy did nothing whatsoever.
    expect(bridge.upload).toHaveBeenCalledTimes(1)
    expect(bridge.write).toHaveBeenCalledTimes(1)
  })

  it('stops one that is running, and never puts the files in place', async () => {
    const held = deferred<string[]>()
    bridge.upload.mockReturnValue(held.promise)

    const id = useCopyQueue.getState().enqueue(crossingPlan('p1'))
    await flush()

    useCopyQueue.getState().cancel(id)
    expect(useCopyQueue.getState().jobs[0]!.stopping).toBe(true)
    // Files not yet started are dropped straight away rather than at the next
    // step: there is no reason to send them.
    expect(bridge.cancelJob).toHaveBeenCalledWith(id)

    held.resolve(['/tmp/staging/a.txt'])
    await flush()
    await flush()

    expect(useCopyQueue.getState().jobs[0]!.status).toBe('cancelled')
    // The command was never typed, so nothing appeared in anybody's folder.
    expect(bridge.write).not.toHaveBeenCalled()
  })

  it('takes away what it had already sent', async () => {
    const held = deferred<string[]>()
    bridge.upload.mockReturnValue(held.promise)

    const id = useCopyQueue.getState().enqueue(crossingPlan('p1'))
    await flush()
    useCopyQueue.getState().cancel(id)
    held.resolve(['/tmp/staging/a.txt'])
    await flush()
    await flush()

    // The staging folder is the reason a stop is clean: the bytes that did
    // arrive go with it, so the copy leaves nothing behind on either machine.
    const removed = bridge.remove.mock.calls.map((call) => call[1])
    expect(removed.some((path: string) => String(path).includes('moterm-drop-'))).toBe(true)
  })

  it('will not stop one that has already finished', async () => {
    const id = useCopyQueue.getState().enqueue(localPlan('p1'))
    await flush()
    await flush()
    expect(useCopyQueue.getState().jobs[0]!.status).toBe('done')

    useCopyQueue.getState().cancel(id)
    expect(useCopyQueue.getState().jobs[0]!.status).toBe('done')
  })
})

describe('a target that goes away while the copy waits', () => {
  it('refuses rather than reporting a copy that went nowhere', async () => {
    const held = deferred<string[]>()
    bridge.upload.mockReturnValueOnce(held.promise)

    useCopyQueue.getState().enqueue(crossingPlan('p1'))
    await flush()
    useCopyQueue.getState().enqueue(crossingPlan('p2'))

    // The tab is closed while the second copy is still waiting its turn.
    useSessions.setState({ sessions: [] })

    held.resolve(['/tmp/staging/a.txt'])
    await flush()
    await flush()
    await flush()

    const second = useCopyQueue.getState().jobs[1]!
    expect(second.status).toBe('error')
    expect(second.message).toMatch(/no longer open/i)
    // Writing to a session that has gone succeeds silently, which would have
    // left a row saying "done" about a file that went nowhere at all.
    expect(bridge.write).toHaveBeenCalledTimes(1)
  })

  it('refuses when the connection behind it has dropped', async () => {
    useSessions.setState({
      connections: {
        'c-beta': {
          id: 'c-beta',
          profileId: 'p-beta',
          status: 'error',
          sessionCount: 1,
          message: 'link went away'
        }
      }
    })

    useCopyQueue.getState().enqueue(crossingPlan('p1'))
    await flush()
    await flush()

    expect(useCopyQueue.getState().jobs[0]!.status).toBe('error')
    expect(bridge.upload).not.toHaveBeenCalled()
  })
})

describe('what the queue can say about progress', () => {
  it('adds up the files of one copy', () => {
    const files: TransferState[] = [
      transfer({ bytesTransferred: 500, totalBytes: 1000, status: 'done' }),
      transfer({ bytesTransferred: 250, totalBytes: 1000, status: 'active', bytesPerSecond: 100 })
    ]
    const progress = progressOf(files)
    expect(progress.bytesTransferred).toBe(750)
    expect(progress.totalBytes).toBe(2000)
    expect(progress.fraction).toBeCloseTo(0.375)
  })

  it('adds up only the speeds of what is actually moving', () => {
    // A finished file has no speed. Counting its last reading would leave the
    // number high long after the link went quiet.
    const progress = progressOf([
      transfer({ status: 'done', bytesPerSecond: 9_000_000 }),
      transfer({ status: 'active', bytesPerSecond: 1000 }),
      transfer({ status: 'active', bytesPerSecond: 2000 })
    ])
    expect(progress.bytesPerSecond).toBe(3000)
  })

  it('says nothing about speed when nothing is moving', () => {
    expect(progressOf([transfer({ status: 'queued' })]).bytesPerSecond).toBeNull()
    expect(progressOf([]).bytesPerSecond).toBeNull()
    expect(progressOf(undefined).fraction).toBeNull()
  })

  it('has no fraction for a copy that never travels', () => {
    // Both ends on one machine: one command, no bytes, and a progress bar would
    // be a picture of nothing.
    expect(progressOf([]).fraction).toBeNull()
  })

  it('collects the transfers the main process reports against their copy', () => {
    bridge.emit(transfer({ id: 't1', jobId: 'copy-1', bytesTransferred: 10 }))
    bridge.emit(transfer({ id: 't2', jobId: 'copy-1', bytesTransferred: 20 }))
    // A transfer with no copy behind it belongs to the panel's own buttons and
    // is left for the list that shows those.
    bridge.emit(transfer({ id: 't3', bytesTransferred: 30 }))

    expect(useCopyQueue.getState().transfers['copy-1']).toHaveLength(2)
    expect(Object.keys(useCopyQueue.getState().transfers)).toEqual(['copy-1'])
  })

  it('replaces a transfer as it progresses rather than listing it twice', () => {
    bridge.emit(transfer({ id: 't1', jobId: 'copy-1', bytesTransferred: 10 }))
    bridge.emit(transfer({ id: 't1', jobId: 'copy-1', bytesTransferred: 90 }))

    const files = useCopyQueue.getState().transfers['copy-1']!
    expect(files).toHaveLength(1)
    expect(files[0]!.bytesTransferred).toBe(90)
  })
})

describe('clearing the list', () => {
  it('keeps what is still to happen and forgets the rest', async () => {
    const held = deferred<string[]>()
    bridge.upload.mockReturnValue(held.promise)

    useCopyQueue.getState().enqueue(crossingPlan('p1'))
    await flush()
    const waiting = useCopyQueue.getState().enqueue(crossingPlan('p2'))
    useCopyQueue.getState().cancel(waiting)

    bridge.emit(transfer({ id: 't1', jobId: waiting }))
    useCopyQueue.getState().clearFinished()

    expect(useCopyQueue.getState().jobs.map((job) => job.status)).toEqual(['running'])
    // The files of a copy nobody can see any more are forgotten with it.
    expect(useCopyQueue.getState().transfers[waiting]).toBeUndefined()

    held.resolve([])
  })
})

function transfer(overrides: Partial<TransferState> = {}): TransferState {
  return {
    id: 't',
    connectionId: 'c-beta',
    direction: 'upload',
    localPath: '/Users/mo/a.txt',
    remotePath: '/tmp/staging/a.txt',
    bytesTransferred: 0,
    totalBytes: 1000,
    status: 'active',
    startedAt: 0,
    ...overrides
  }
}
