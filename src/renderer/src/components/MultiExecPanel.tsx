import { useEffect, useRef, useState } from 'react'
import type { SessionState, TerminalPrefs } from '../../../shared/types.js'
import { activeTargetsOf, useMultiExec } from '../state/multiexec.js'

interface MultiExecPanelProps {
  sessions: SessionState[]
  /** The terminal preferences, so the console matches the real terminals. */
  prefs: TerminalPrefs
  /** True when the Multi-Exec tab is the one in front. */
  active: boolean
}

/**
 * The Multi-Exec console.
 *
 * It is a pane in the terminal area with its own tab, the same size and shape
 * as any open terminal, so switching to it feels like switching to a shell —
 * one that happens to type into several servers at once. The amber framing is
 * kept from the old banner: broadcasting to many hosts should never be a quiet
 * state, and Escape always disarms.
 */
export function MultiExecPanel({
  sessions,
  prefs,
  active
}: MultiExecPanelProps): React.JSX.Element | null {
  const { enabled, targets, excluded, history, log, disable, toggleTarget, sendCommand } =
    useMultiExec()
  const [command, setCommand] = useState('')
  const [historyIndex, setHistoryIndex] = useState<number | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const consoleRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (active && enabled) inputRef.current?.focus()
  }, [active, enabled])

  // Keep the newest line in view, the way a terminal does.
  useEffect(() => {
    const view = consoleRef.current
    if (view) view.scrollTop = view.scrollHeight
  }, [log, active])

  if (!enabled) return null

  // What is shown everywhere in the console is who input actually reaches: the
  // chosen sessions, minus anything that has opted out in its own pane.
  const live = activeTargetsOf(targets, excluded)
  const targeted = sessions.filter((s) => live.includes(s.id))

  const submit = (): void => {
    const trimmed = command.trim()
    if (!trimmed) return
    void sendCommand(
      trimmed,
      targeted.map((s) => s.title)
    )
    setCommand('')
    setHistoryIndex(null)
  }

  const recallHistory = (direction: -1 | 1): void => {
    if (history.length === 0) return
    const nextIndex =
      historyIndex === null
        ? direction === -1
          ? history.length - 1
          : null
        : Math.min(Math.max(historyIndex + direction, 0), history.length - 1)

    if (nextIndex === null) {
      setHistoryIndex(null)
      setCommand('')
      return
    }
    setHistoryIndex(nextIndex)
    setCommand(history[nextIndex] ?? '')
  }

  return (
    // Showing and hiding is the pane group's job, the same as for a terminal.
    <div className="terminal-pane multiexec-pane">
      <div className="multiexec-head">
        <span className="multiexec-flag">MULTI-EXEC</span>
        <span className="multiexec-count">
          {live.length} of {sessions.length} {sessions.length === 1 ? 'session' : 'sessions'}
        </span>
        <span className="spacer" />
        <button className="multiexec-off" onClick={() => void disable()} title="Disable (Esc)">
          Turn off
        </button>
      </div>

      <div
        ref={consoleRef}
        className="multiexec-console"
        style={{
          fontFamily: prefs.fontFamily,
          fontSize: prefs.fontSize,
          lineHeight: prefs.lineHeight
        }}
      >
        {log.length === 0 && (
          <p className="multiexec-blank">
            Type a command below and it runs on every selected server at once. Each server’s own
            output stays in its own tab.
          </p>
        )}
        {log.map((line) => (
          <div key={line.id} className={`multiexec-line ${line.kind}`}>
            <span className="multiexec-time">{line.at}</span>
            {line.kind === 'sent' ? (
              <>
                <span className="multiexec-caret">⇶</span>
                <span className="multiexec-command">{line.text}</span>
                <span className="multiexec-to">
                  →{' '}
                  {line.targets.length > 0
                    ? line.targets.join(', ')
                    : `${line.count} ${line.count === 1 ? 'session' : 'sessions'}`}
                </span>
              </>
            ) : (
              <span className="multiexec-note">{line.text}</span>
            )}
          </div>
        ))}
      </div>

      <div className="multiexec-picker">
        {sessions.length === 0 && <span className="hint">No open sessions.</span>}
        {sessions.map((session) => {
          const isExcluded = excluded.includes(session.id)
          return (
            <label
              key={session.id}
              className={`multiexec-target ${isExcluded ? 'excluded' : ''}`}
              title={isExcluded ? 'Excluded from Multi-Exec in its own tab' : session.title}
            >
              <input
                type="checkbox"
                checked={live.includes(session.id)}
                disabled={isExcluded}
                onChange={() => void toggleTarget(session.id)}
              />
              {session.title}
              {isExcluded && <span className="multiexec-excluded-tag">excluded</span>}
            </label>
          )
        })}
      </div>

      <div className="multiexec-prompt">
        <span className="multiexec-caret">⇶</span>
        <input
          ref={inputRef}
          className="multiexec-input"
          value={command}
          style={{ fontFamily: prefs.fontFamily, fontSize: prefs.fontSize }}
          placeholder={
            live.length === 0
              ? 'No sessions selected — pick targets above'
              : `Run on ${live.length} server${live.length === 1 ? '' : 's'}…`
          }
          onChange={(e) => {
            setCommand(e.target.value)
            setHistoryIndex(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit()
            else if (e.key === 'Escape') void disable()
            else if (e.key === 'ArrowUp') {
              e.preventDefault()
              recallHistory(-1)
            } else if (e.key === 'ArrowDown') {
              e.preventDefault()
              recallHistory(1)
            }
          }}
        />
        <button
          className="multiexec-send"
          onClick={submit}
          disabled={live.length === 0}
          title={
            live.length === 0
              ? 'Select at least one terminal to send a command to'
              : `Run this line in ${live.length === 1 ? 'the selected terminal' : `all ${live.length} selected terminals`} (⌘↩)`
          }
        >
          Send
        </button>
      </div>
    </div>
  )
}
