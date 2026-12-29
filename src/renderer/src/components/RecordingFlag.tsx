import { useEffect, useState } from 'react'
import { useDemo } from '../state/demo.js'

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`
}

/** "Recording 0:12 / 1:00", under the pane and so outside the picture. */
export function RecordingFlag({ sessionId }: { sessionId: string }): React.JSX.Element | null {
  const recording = useDemo((state) =>
    state.recording?.sessionId === sessionId ? state.recording : null
  )
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!recording) return
    setNow(Date.now())
    const timer = setInterval(() => setNow(Date.now()), 250)
    return () => clearInterval(timer)
  }, [recording])

  if (!recording) return null
  const elapsed = Math.max(0, Math.floor((now - recording.startedAt) / 1000))
  const { limitSeconds } = recording
  return (
    <span className="pane-recording" title="This terminal is being recorded; this strip is not">
      ● Recording {clock(Math.min(elapsed, limitSeconds))} / {clock(limitSeconds)}
    </span>
  )
}
