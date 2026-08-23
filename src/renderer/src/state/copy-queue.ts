import { create } from 'zustand'
import type { TransferState } from '../../../shared/types.js'
import {
  performDelivery,
  type DeliveryPhase,
  type DeliveryPlan
} from '../lib/delivery.js'
import { targetFor } from '../lib/send-targets.js'
import { useProfiles } from './profiles.js'
import { useSessions } from './sessions.js'
import { useShellState } from './shell-state.js'

/**
 * Copies that have been agreed to, and are now none of the user's concern.
 *
 * Agreeing to a copy used to mean waiting for it: the panel stayed up, holding
 * the window, until the last byte had gone. That is the wrong shape for the
 * thing being asked. A copy is work to be handed over, not a modal to sit
 * through — so the panel closes the moment it is confirmed, the copy joins this
 * queue, and the person who asked for it goes back to what they were doing and
 * can ask for another.
 *
 * They run one at a time and in order. A link is one link: two copies sharing
 * it finish no sooner together than one after another, and each of them halves
 * the speed the other reports.
 */

export type CopyJobStatus = 'queued' | 'running' | 'done' | 'error' | 'cancelled'

export interface CopyJob {
  id: string
  plan: DeliveryPlan
  status: CopyJobStatus
  /** What it is doing, while it is running. */
  phase: DeliveryPhase | null
  /** Why it failed, when it did. */
  message?: string
  /** Set the moment the user asks it to stop; the copy notices between steps. */
  stopping: boolean
  queuedAt: number
  startedAt?: number
  finishedAt?: number
}

/** What the queue can say about how far along a copy is. */
export interface CopyProgress {
  /** 0–1, or null when there is nothing to measure — a copy that never travels. */
  fraction: number | null
  bytesTransferred: number
  totalBytes: number
  /** Bytes per second right now, or null when it cannot be said yet. */
  bytesPerSecond: number | null
}

interface CopyQueueStore {
  jobs: CopyJob[]
  /** The files each running copy has in flight, by job. */
  transfers: Record<string, TransferState[]>

  init: () => void
  /** Hand a copy over. Returns its id; it starts when the queue reaches it. */
  enqueue: (plan: DeliveryPlan) => string
  cancel: (jobId: string) => void
  clearFinished: () => void
}

let counter = 0
/** True while the pump is working through the queue. */
let pumping = false

export const useCopyQueue = create<CopyQueueStore>((set, get) => ({
  jobs: [],
  transfers: {},

  /**
   * Watch the transfers the main process reports, keeping the ones that belong
   * to a copy. They are what a queue row's progress and speed are made of; the
   * rest belong to the file panel's own Upload and Download buttons.
   */
  init: () => {
    window.moterm.on.transfer((state) => {
      if (!state.jobId) return
      const jobId = state.jobId
      set((prev) => {
        const forJob = prev.transfers[jobId] ?? []
        const known = forJob.some((t) => t.id === state.id)
        return {
          transfers: {
            ...prev.transfers,
            [jobId]: known ? forJob.map((t) => (t.id === state.id ? state : t)) : [...forJob, state]
          }
        }
      })
    })
  },

  enqueue: (plan) => {
    counter += 1
    const id = `copy-${counter}`
    set((prev) => ({
      jobs: [
        ...prev.jobs,
        { id, plan, status: 'queued', phase: null, stopping: false, queuedAt: Date.now() }
      ]
    }))
    void pump()
    return id
  },

  /**
   * Stop a copy.
   *
   * One that has not started simply never does. One that is running is told to
   * stop, and stops at the next point where stopping is clean — which is also
   * where it undoes what it has done, because the files it has sent are sitting
   * in a staging folder rather than anywhere the user can see. The file
   * actually on the wire at that moment finishes its bytes; it then goes with
   * the rest of the staging folder.
   */
  cancel: (jobId) => {
    const job = get().jobs.find((entry) => entry.id === jobId)
    if (!job || job.status === 'done' || job.status === 'cancelled') return

    if (job.status === 'queued') {
      set((prev) => ({
        jobs: prev.jobs.map((entry) =>
          entry.id === jobId
            ? { ...entry, status: 'cancelled', phase: null, finishedAt: Date.now() }
            : entry
        )
      }))
      return
    }

    set((prev) => ({
      jobs: prev.jobs.map((entry) => (entry.id === jobId ? { ...entry, stopping: true } : entry))
    }))
    // Every file of this copy that has not started yet is dropped now, rather
    // than at the next step boundary: there is no reason to send them.
    void window.moterm.sftp.cancelJob(jobId).catch(() => {
      // The queue notices on its own at the next step; this is only the sooner
      // of the two ways it stops.
    })
  },

  clearFinished: () =>
    set((prev) => {
      const keep = prev.jobs.filter((job) => job.status === 'queued' || job.status === 'running')
      const live = new Set(keep.map((job) => job.id))
      const transfers: Record<string, TransferState[]> = {}
      for (const [jobId, list] of Object.entries(prev.transfers)) {
        if (live.has(jobId)) transfers[jobId] = list
      }
      return { jobs: keep, transfers }
    })
}))

/**
 * How far along a copy is, from the files it has in flight.
 *
 * A plain function rather than a method on the store: a selector that builds a
 * fresh object every time it is called makes React re-render for ever, so the
 * component selects the files — a stable array — and works this out from them.
 */
export function progressOf(files: TransferState[] | undefined): CopyProgress {
  if (!files || files.length === 0) {
    return { fraction: null, bytesTransferred: 0, totalBytes: 0, bytesPerSecond: null }
  }

  let bytesTransferred = 0
  let totalBytes = 0
  let perSecond = 0
  let moving = false

  for (const file of files) {
    bytesTransferred += file.bytesTransferred
    totalBytes += file.totalBytes
    // Only what is actually moving contributes: a finished file has no speed,
    // and counting its last reading would leave the number high for ever.
    if (file.status === 'active' && file.bytesPerSecond !== undefined) {
      perSecond += file.bytesPerSecond
      moving = true
    }
  }

  return {
    fraction: totalBytes > 0 ? Math.min(1, bytesTransferred / totalBytes) : null,
    bytesTransferred,
    totalBytes,
    bytesPerSecond: moving ? perSecond : null
  }
}

/**
 * Work through the queue, one copy at a time, until there is nothing left.
 *
 * Called on every enqueue and returns immediately if it is already running, so
 * "start the queue" and "add to the queue" are the same gesture.
 */
async function pump(): Promise<void> {
  if (pumping) return
  pumping = true
  try {
    for (;;) {
      const next = useCopyQueue.getState().jobs.find((job) => job.status === 'queued')
      if (!next) return
      await runJob(next.id)
    }
  } finally {
    pumping = false
  }
}

async function runJob(jobId: string): Promise<void> {
  const job = useCopyQueue.getState().jobs.find((entry) => entry.id === jobId)
  if (!job) return

  /*
   * A copy can wait in the queue for a while, and a terminal can close or drop
   * its connection in that time. Writing to a session that is gone succeeds
   * silently — there is simply nothing to write to — which would leave a row
   * saying "done" about a file that went nowhere.
   */
  const target = targetFor(
    {
      sessions: useSessions.getState().sessions,
      connections: useSessions.getState().connections,
      profiles: useProfiles.getState().profiles,
      shells: useShellState.getState().shells
    },
    job.plan.target.sessionId
  )

  if (!target || !target.usable) {
    const message = target?.reason ?? `${job.plan.target.title} is no longer open.`
    patch(jobId, { status: 'error', phase: null, message, finishedAt: Date.now() })
    useSessions.setState({
      notice: {
        level: 'error',
        message: `Did not copy to ${job.plan.target.title}`,
        detail: message
      }
    })
    return
  }

  patch(jobId, { status: 'running', startedAt: Date.now() })

  try {
    const result = await performDelivery(job.plan, {
      jobId,
      cancelled: () =>
        useCopyQueue.getState().jobs.find((entry) => entry.id === jobId)?.stopping ?? false,
      phase: (phase) => patch(jobId, { phase })
    })

    if (result.cancelled) {
      patch(jobId, { status: 'cancelled', phase: null, finishedAt: Date.now() })
      say(job.plan, 'Stopped', 'warn')
      return
    }

    patch(jobId, { status: 'done', phase: null, finishedAt: Date.now() })
    say(job.plan, job.plan.action === 'move' ? 'Moved' : 'Copied', 'info')
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    patch(jobId, { status: 'error', phase: null, message, finishedAt: Date.now() })
    useSessions.setState({
      notice: {
        level: 'error',
        message: `Could not copy to ${job.plan.target.title}`,
        detail: message
      }
    })
  }
}

function patch(jobId: string, changes: Partial<CopyJob>): void {
  useCopyQueue.setState((prev) => ({
    jobs: prev.jobs.map((job) => (job.id === jobId ? { ...job, ...changes } : job))
  }))
}

/** One line in the notice bar when a copy is over, however it ended. */
function say(plan: DeliveryPlan, verb: string, level: 'info' | 'warn'): void {
  const what = plan.files.length === 1 ? plan.files[0]! : `${plan.files.length} files`
  const where =
    plan.destination.kind === 'folder'
      ? plan.destination.path
      : plan.target.directory.known
        ? plan.target.directory.label
        : 'the folder it is in'

  useSessions.setState({
    notice: {
      level,
      message: `${verb} ${what} · ${plan.target.title}`,
      detail: `${plan.target.host} · ${where}`
    }
  })
}
