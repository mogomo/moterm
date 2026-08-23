import { useMemo } from 'react'
import { formatRate, formatSize } from '../lib/sftp-entry.js'
import { progressOf, useCopyQueue, type CopyJob } from '../state/copy-queue.js'

/**
 * Copies that are running, waiting, or finished.
 *
 * This is where a copy goes once it has been agreed to. It sits at the bottom
 * of the file panel because that is where the app already answers "what is
 * happening to my files", and because it has to be somewhere that is not in the
 * way — the whole point of handing a copy over is not having to watch it.
 *
 * Everything here can be stopped. A copy that has not started never does; one
 * that is running is stopped at the next point where stopping is clean, and
 * what it has sent so far is taken away with it, because it is sitting in a
 * staging folder rather than anywhere the user can see.
 */
export function CopyQueue(): React.JSX.Element | null {
  const jobs = useCopyQueue((state) => state.jobs)
  const clearFinished = useCopyQueue((state) => state.clearFinished)

  if (jobs.length === 0) return null

  const live = jobs.filter((job) => job.status === 'queued' || job.status === 'running')
  const waiting = jobs.filter((job) => job.status === 'queued').length

  return (
    <div className="copy-queue">
      <div className="copy-queue-head">
        <strong>
          Copies
          {live.length > 0 ? ` · ${live.length} to go` : ''}
        </strong>
        {jobs.length > live.length && (
          <button
            className="link-button"
            onClick={clearFinished}
            title="Remove the copies that have already finished from this list"
          >
            Clear finished
          </button>
        )}
      </div>

      {waiting > 0 && (
        <div className="copy-queue-note">One at a time — a link is one link.</div>
      )}

      {/* Newest last, so a queue reads in the order it will run. */}
      {jobs.slice(-6).map((job) => (
        <CopyRow key={job.id} job={job} />
      ))}
    </div>
  )
}

/** What a copy is doing, in as few words as will do. */
function phraseFor(job: CopyJob): string {
  if (job.status === 'queued') return 'waiting'
  if (job.status === 'done') return 'done'
  if (job.status === 'cancelled') return 'stopped'
  if (job.status === 'error') return (job.message ?? 'failed')
  if (job.stopping) return 'stopping…'

  switch (job.phase) {
    case 'preparing':
      return 'fetching'
    case 'sending':
      return 'sending'
    case 'finishing':
      return 'putting it in place'
    default:
      return 'starting'
  }
}

function CopyRow({ job }: { job: CopyJob }): React.JSX.Element {
  // The files themselves, which is a stable array, and the arithmetic done
  // here — a selector that returns a fresh object re-renders without end.
  const files = useCopyQueue((state) => state.transfers[job.id])
  const progress = useMemo(() => progressOf(files), [files])
  const cancel = useCopyQueue((state) => state.cancel)

  const what =
    job.plan.files.length === 1 ? job.plan.files[0]! : `${job.plan.files.length} files`
  const running = job.status === 'running'
  const stoppable = running || job.status === 'queued'
  const percent = progress.fraction === null ? null : Math.round(progress.fraction * 100)

  return (
    <div className={`copy-job copy-job-${job.status}`}>
      <div className="copy-job-line">
        <span className="copy-job-name" title={job.plan.files.join('\n')}>
          {what}
        </span>
        <span className="copy-job-target" title={`${job.plan.target.host}`}>
          → {job.plan.target.title}
        </span>
        <span className="copy-job-state">{phraseFor(job)}</span>
        {stoppable && (
          <button
            className="link-button"
            onClick={() => cancel(job.id)}
            disabled={job.stopping}
            title={
              job.status === 'queued'
                ? 'Take this copy out of the queue — it has not started'
                : 'Stop this copy. What has been sent goes with it: it is in a staging folder, not in your files yet.'
            }
          >
            {job.stopping ? 'Stopping…' : 'Cancel'}
          </button>
        )}
      </div>

      {running && (
        <div className="copy-job-meter">
          {/* A copy that never leaves one machine has no bytes to count: it is
              one command, and it is over before a bar could be read. */}
          {percent === null ? (
            <span className="copy-job-figures">on the far machine — nothing to send</span>
          ) : (
            <>
              <div className="transfer-bar">
                <div className="transfer-fill" style={{ width: `${percent}%` }} />
              </div>
              <span className="copy-job-figures">
                {formatSize(progress.bytesTransferred)} of {formatSize(progress.totalBytes)}
                <span className="copy-job-rate"> · {formatRate(progress.bytesPerSecond)}</span>
              </span>
            </>
          )}
        </div>
      )}
    </div>
  )
}
