import { useEffect, useRef, useState } from 'react'
import { parseDemoStatements, type DemoPrefs } from '../../../shared/demo-statements.js'
import { pasteAtCursor } from '../lib/edit-actions.js'
import { terminalFor } from '../lib/terminal-registry.js'
import { terminalTheme, type ResolvedAppearance } from '../lib/theme.js'
import { demoBlockedReason, useDemo } from '../state/demo.js'
import { useSessions } from '../state/sessions.js'
import { ColorDialog } from './ColorDialog.js'
import { RecordDialog } from './RecordDialog.js'
import { SpeedSlider } from './SpeedSlider.js'

/** Put the keyboard back in the terminal the panel was covering. */
function returnToTerminal(): void {
  const { activeId } = useSessions.getState()
  if (activeId) terminalFor(activeId)?.focus()
}

/** The path as a shell needs it: Application Support has a space in it. */
function shellQuote(path: string): string {
  return `'${path.replaceAll("'", `'\\''`)}'`
}

/**
 * Edit › Demo Statements…
 *
 * The list of statements a demo types out, over the whole window. It edits the
 * file on disk and nothing else, so the same list can be kept in vi instead.
 */
export function DemoPanel(props: DemoPanelProps): React.JSX.Element | null {
  const open = useDemo((state) => state.panelOpen)
  return open ? <DemoEditor {...props} /> : null
}

interface DemoPanelProps {
  appearance: ResolvedAppearance
  /** Keep the chosen speed, colour and weight. */
  onPrefsChange: (prefs: DemoPrefs) => void
}

function DemoEditor({ appearance, onPrefsChange }: DemoPanelProps): React.JSX.Element {
  const { closePanel, start, record } = useDemo()
  const running = useDemo((state) => state.running)
  const recording = useDemo((state) => state.recording)
  const { sessions, activeId } = useSessions()
  const fieldRef = useRef<HTMLTextAreaElement | null>(null)

  const [path, setPath] = useState('')
  /** What the file held when it was last read; null until it has been. */
  const [onDisk, setOnDisk] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [prefs, setPrefs] = useState(() => useDemo.getState().prefs)
  const [choosingColor, setChoosingColor] = useState(false)
  const [namingVideo, setNamingVideo] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const edited = onDisk !== null && text !== onDisk
  const editedRef = useRef(edited)
  editedRef.current = edited
  const onDiskRef = useRef(onDisk)
  onDiskRef.current = onDisk

  /*
   * Read when the panel opens, and again whenever the window comes back to the
   * front — which is when someone has been editing the file elsewhere. Text
   * that has been changed here and not saved is never replaced.
   */
  useEffect(() => {
    let closed = false
    const load = async (): Promise<void> => {
      try {
        const file = await window.moterm.demo.read()
        if (closed) return
        setPath(file.path)
        // So that pasting at the end always starts on a line of its own.
        const loaded = file.text === '' || file.text.endsWith('\n') ? file.text : `${file.text}\n`
        if (editedRef.current) {
          if (loaded !== onDiskRef.current) {
            setError(
              'The file was also changed outside MOTERM. Save or Run replaces that version with ' +
                'the text here; Cancel keeps it.'
            )
          }
          return
        }
        setOnDisk(loaded)
        setText(loaded)
        setError(null)
      } catch (err) {
        if (!closed) setError(err instanceof Error ? err.message : String(err))
      }
    }
    const onFocus = (): void => void load()

    void load()
    window.addEventListener('focus', onFocus)
    return () => {
      closed = true
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  // The keyboard starts at the end of the list, where the next one goes.
  const ready = onDisk !== null
  useEffect(() => {
    const field = fieldRef.current
    if (!ready || !field) return
    field.focus()
    field.setSelectionRange(field.value.length, field.value.length)
  }, [ready])

  const close = (): void => {
    closePanel()
    returnToTerminal()
  }

  const save = async (): Promise<boolean> => {
    setBusy(true)
    try {
      await window.moterm.demo.write(text)
      // Here as well as in the preferences, because Run starts typing at once.
      useDemo.setState({ prefs })
      onPrefsChange(prefs)
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      return false
    } finally {
      setBusy(false)
    }
  }

  const run = async (firstOnly: boolean): Promise<void> => {
    if (!activeId || !(await save())) return
    closePanel()
    start(activeId, text, { firstOnly })
  }

  const { foreground = '#000000', background = '#ffffff' } = terminalTheme(appearance)
  const count = parseDemoStatements(text).length
  const target = sessions.find((s) => s.id === activeId)
  // `running` is read above so this is worked out again when a demo ends.
  const blocked =
    (running ? 'A demo is already running' : demoBlockedReason(activeId)) ??
    (count === 0 ? 'Add a statement first' : null)
  const recordBlocked = blocked ?? (recording ? 'A demo is being recorded' : null)

  return (
    <div
      className="demo-panel"
      // Keeps Escape working after a click on something that is not a control.
      tabIndex={-1}
      role="dialog"
      aria-label="Demo statements"
      onKeyDown={(e) => {
        // Escape leaves, but never at the price of something just written.
        if (e.key === 'Escape' && !edited) close()
      }}
    >
      <h2>Demo statements</h2>
      <p>
        Paste or type your statements below, one on each line. Blank lines and lines that start
        with <code>#</code> are skipped. <strong>Run all</strong> types each statement into the
        terminal as if you were typing it, then waits: press <kbd>Enter</kbd> to run it. The next
        one appears when the prompt is back. To stop, press <kbd>Ctrl</kbd>+<kbd>C</kbd> or
        right-click the terminal and choose <strong>Stop Demo</strong>.
      </p>
      <p>
        To edit this list outside MOTERM: <code className="demo-path">vi {shellQuote(path)}</code>
      </p>

      <textarea
        ref={fieldRef}
        className="demo-text"
        // Selecting here must not replace what is waiting to be pasted here.
        data-no-select-copy
        aria-label="Statements, one on each line"
        value={text}
        disabled={!ready}
        spellCheck={false}
        autoCapitalize="off"
        autoCorrect="off"
        onChange={(e) => setText(e.target.value)}
      />

      <div className="demo-style">
        <SpeedSlider
          value={prefs.speed}
          onChange={(speed) => setPrefs((current) => ({ ...current, speed }))}
        />
        <button
          className="color-button"
          title="Choose the color the statements are typed in"
          onClick={() => setChoosingColor(true)}
        >
          <span className="color-chip" style={{ background: prefs.color ?? foreground }} />
          Color: {prefs.color ?? 'Default'}
        </button>
        <label className="weight-switch" title="Type the statements in bold">
          <span className={prefs.bold ? '' : 'on'}>Regular</span>
          <input
            type="checkbox"
            role="switch"
            aria-label="Bold"
            checked={prefs.bold}
            onChange={(e) => {
              const bold = e.target.checked
              setPrefs((current) => ({ ...current, bold }))
            }}
          />
          <span className={prefs.bold ? 'on' : ''}>
            <b>Bold</b>
          </span>
        </label>
      </div>

      {error && <p className="error">{error}</p>}

      <div className="sheet-actions">
        <span className="demo-summary">
          {count} {count === 1 ? 'statement' : 'statements'}
          {target ? ` · runs in ${target.title}` : ''}
        </span>
        <span className="spacer" />
        <button className="secondary" onClick={close} title="Close without saving">
          Cancel
        </button>
        <button
          className="secondary"
          disabled={!ready || busy}
          title="Save the list and close"
          onClick={() => void save().then((saved) => saved && close())}
        >
          Save
        </button>
        <button
          className="secondary"
          disabled={!ready || busy}
          title="Paste the clipboard at the cursor"
          onClick={() => void pasteAtCursor(fieldRef.current)}
        >
          Paste
        </button>
        <button
          className="primary"
          disabled={!ready || busy || blocked !== null}
          title={blocked ?? 'Save, then type each statement and wait for Enter'}
          onClick={() => void run(false)}
        >
          Run all
        </button>
        <button
          className="primary"
          disabled={!ready || busy || blocked !== null}
          title={blocked ?? 'Save, then type only the first statement and wait for Enter'}
          onClick={() => void run(true)}
        >
          Run 1st
        </button>
        <button
          className="primary"
          disabled={!ready || busy || recordBlocked !== null}
          title={recordBlocked ?? 'Choose where to save the video, then run the demo and record it'}
          onClick={() => setNamingVideo(true)}
        >
          Run all and save as MP4…
        </button>
      </div>

      {namingVideo && (
        <RecordDialog
          onCancel={() => setNamingVideo(false)}
          onRecord={async (target, limitSeconds) => {
            if (!activeId) return
            if (!(await save())) return setNamingVideo(false)
            await record(activeId, text, target, limitSeconds)
          }}
        />
      )}

      {choosingColor && (
        <ColorDialog
          color={prefs.color}
          bold={prefs.bold}
          customColors={prefs.customColors}
          foreground={foreground}
          background={background}
          onCancel={() => setChoosingColor(false)}
          onOk={(color, customColors) => {
            setPrefs((current) => ({ ...current, color, customColors }))
            setChoosingColor(false)
          }}
        />
      )}
    </div>
  )
}
