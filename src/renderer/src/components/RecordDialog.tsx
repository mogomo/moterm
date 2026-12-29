import { useEffect, useState } from 'react'
import {
  MAX_VIDEO_LIMIT_SECONDS,
  parseVideoLimit,
  videoNameProblem,
  type VideoTarget
} from '../../../shared/demo-video.js'
import { useDemo } from '../state/demo.js'

interface RecordDialogProps {
  onCancel: () => void
  /** Rejects when recording cannot start, which is shown here. */
  onRecord: (target: VideoTarget, limitSeconds: number) => Promise<void>
}

function messageOf(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  // Electron puts the channel's name in front of what the main process said.
  return message.replace(/^Error invoking remote method '[^']*': (Error: )?/, '')
}

/** Where to save the video of a demo, and how long it may get. */
export function RecordDialog({ onCancel, onRecord }: RecordDialogProps): React.JSX.Element {
  const [dir, setDir] = useState(() => useDemo.getState().videoDir)
  const [name, setName] = useState('')
  /** A name someone typed is theirs, and stays when the folder changes. */
  const [named, setNamed] = useState(false)
  const [limit, setLimit] = useState(() => String(useDemo.getState().videoLimit))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let closed = false
    window.moterm.demo.video.suggest(dir).then(
      (suggested) => {
        if (closed) return
        if (dir === null) setDir(suggested.dir)
        if (!named) setName(suggested.name)
      },
      (err: unknown) => !closed && setError(messageOf(err))
    )
    return () => {
      closed = true
    }
    // Only another folder calls for another suggestion.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dir])

  const seconds = parseVideoLimit(limit)
  const problem =
    seconds === null
      ? `Type a time limit from 1 to ${MAX_VIDEO_LIMIT_SECONDS} seconds.`
      : name || named
        ? videoNameProblem(name)
        : null

  const chooseFolder = async (): Promise<void> => {
    const chosen = await window.moterm.shell.pickDirectory()
    if (!chosen) return
    setError(null)
    setDir(chosen)
  }

  const record = async (): Promise<void> => {
    if (busy || problem || seconds === null || dir === null) return
    setBusy(true)
    setError(null)
    try {
      await onRecord({ dir, name }, seconds)
    } catch (err) {
      setError(messageOf(err))
      setBusy(false)
    }
  }

  return (
    <div
      className="sheet-backdrop color-backdrop"
      tabIndex={-1}
      onKeyDown={(e) => {
        // The panel behind has an Escape of its own.
        e.stopPropagation()
        if (e.key === 'Escape' && !busy) onCancel()
      }}
    >
      <form
        className="sheet record-dialog"
        role="dialog"
        aria-label="Save demo as MP4"
        onSubmit={(e) => {
          e.preventDefault()
          void record()
        }}
      >
        <h2>Save demo as MP4</h2>
        <p>
          Only the terminal pane is recorded, without sound. You still press <kbd>Enter</kbd> to
          run each statement. Recording ends when the last statement has finished, when you stop
          the demo, or at the time limit, whichever comes first.
        </p>

        <div className="field-grid">
          <label htmlFor="record-dir">Folder</label>
          <div className="split-row">
            <input id="record-dir" value={dir ?? ''} title={dir ?? ''} readOnly />
            <button type="button" disabled={busy} onClick={() => void chooseFolder()}>
              Choose…
            </button>
          </div>

          <label htmlFor="record-name">File name</label>
          <input
            id="record-name"
            value={name}
            spellCheck={false}
            autoComplete="off"
            autoFocus
            onChange={(e) => {
              setName(e.target.value)
              setNamed(true)
              setError(null)
            }}
          />

          <label htmlFor="record-limit">Time limit</label>
          <div className="record-limit">
            <input
              id="record-limit"
              inputMode="numeric"
              autoComplete="off"
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
            />
            seconds
          </div>
        </div>

        {(error ?? problem) && <p className="error">{error ?? problem}</p>}

        <div className="sheet-actions">
          <span className="spacer" />
          <button type="button" className="secondary" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button
            type="submit"
            className="primary"
            disabled={busy || problem !== null || dir === null || !name}
          >
            Start recording
          </button>
        </div>
      </form>
    </div>
  )
}
