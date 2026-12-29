import { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import type { TerminalPrefs } from '../../../shared/types.js'
import { copyText } from '../lib/edit-actions.js'
import { carriesFiles, dropOntoTerminal, localPathsFrom } from '../lib/file-drop.js'
import { UNKNOWN_DIRECTORY_SHORT } from '../lib/send-targets.js'
import { useSendTarget } from '../lib/use-targets.js'
import { demoTakesInput } from '../state/demo.js'
import { useFileDrag } from '../state/file-drag.js'
import { useSessions } from '../state/sessions.js'
import { useShellState } from '../state/shell-state.js'
import { SELECT_TO_COPY_DELAY } from '../lib/select-to-copy.js'
import { attachSink, detachSink, stringToBase64 } from '../lib/terminal-bus.js'
import { registerTerminal, unregisterTerminal } from '../lib/terminal-registry.js'
import { terminalTheme, type ResolvedAppearance } from '../lib/theme.js'
import { RecordingFlag } from './RecordingFlag.js'
import { useMultiExec } from '../state/multiexec.js'
import { useTerminalZoom } from '../state/terminal-zoom.js'

interface TerminalViewProps {
  sessionId: string
  /** The tab this pane belongs to, for the label in the footer. */
  title: string
  /** True when the pane's tab is the one on screen. Split panes share this. */
  showing: boolean
  /** True when this pane, of the ones on screen, has the keyboard. */
  focused: boolean
  /**
   * True when more than one pane is visible — in a split or in the all-terminals
   * overview — so which pane the keyboard is in has to be marked.
   */
  marked: boolean
  prefs: TerminalPrefs
  appearance: ResolvedAppearance
  /** Clicking a pane hands it the keyboard, the way clicking a tab does. */
  onFocusRequest?: (sessionId: string) => void
  /** Multi-Exec swallows local input and sends it to every selected session. */
  onInput?: (sessionId: string, data: string) => boolean
}

/** Wheel travel that makes up one font-size step; a mouse notch is ~100. */
const WHEEL_STEP = 40

export function TerminalView({
  sessionId,
  title,
  showing,
  focused,
  marked,
  prefs,
  appearance,
  onFocusRequest,
  onInput
}: TerminalViewProps): React.JSX.Element {
  const paneRef = useRef<HTMLDivElement | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  // Kept in a ref so changing the handler never tears down the terminal.
  const inputRef = useRef(onInput)
  inputRef.current = onInput

  const zoomed = useTerminalZoom((state) => state.sizes[sessionId])
  const resetZoom = useTerminalZoom((state) => state.reset)
  const fontSize = zoomed ?? prefs.fontSize
  // The wheel handler is bound once, so it reads the current size from a ref.
  const baseSizeRef = useRef(prefs.fontSize)
  baseSizeRef.current = prefs.fontSize

  /*
   * Every pane is a drop target for as long as a file drag is in flight, and
   * says what it is: which session, on which machine, in which folder. Which
   * pane the pointer is over is decided once, centrally, from the pointer's
   * position — not by each pane watching the pointer cross its own children,
   * which is what used to make the highlight blink. See state/file-drag.ts.
   */
  const dragging = useFileDrag((state) => state.active)
  const dragOver = useFileDrag((state) => state.active && state.overSessionId === sessionId)
  const target = useSendTarget(sessionId)
  const canTakeDrop = target?.usable ?? false

  // A shell on this Mac can be asked where it is; one on a server can only be
  // taken at its word, and says nothing unless it has been set up to. Asking
  // when a drag starts keeps the overlay's answer current without polling.
  useEffect(() => {
    if (dragging) void useShellState.getState().probe(sessionId)
  }, [dragging, sessionId])

  const excluded = useMultiExec((state) => state.excluded.includes(sessionId))
  const broadcasting = useMultiExec(
    (state) =>
      state.enabled && state.targets.includes(sessionId) && !state.excluded.includes(sessionId)
  )
  const setExcluded = useMultiExec((state) => state.setExcluded)

  // The terminal is created once per session and never rebuilt: disposing it
  // would throw away the scrollback, so font and theme changes are applied to
  // the live instance below instead.
  useEffect(() => {
    const host = hostRef.current
    if (!host) return

    const term = new Terminal({
      fontFamily: prefs.fontFamily,
      fontSize: baseSizeRef.current,
      lineHeight: prefs.lineHeight,
      cursorBlink: prefs.cursorBlink,
      scrollback: prefs.scrollback,
      allowProposedApi: true,
      macOptionIsMeta: true,
      theme: terminalTheme(appearance)
    })

    const fit = new FitAddon()
    term.loadAddon(fit)
    term.loadAddon(new WebLinksAddon())
    term.open(host)

    termRef.current = term
    fitRef.current = fit
    // Copy, paste and the context menu reach this terminal from outside the
    // component — a menu command has no idea which pane is in front.
    registerTerminal(sessionId, term)

    attachSink(sessionId, (bytes) => term.write(bytes))

    /*
     * Selecting is copying.
     *
     * xterm paints its own selection, so no document selection ever exists for
     * the page-wide handler to see; this is the terminal's half of the same
     * behaviour. The copy waits for the drag to settle, so one selection is one
     * clipboard write and not one per pixel travelled.
     */
    let copyTimer: number | undefined
    const selectionListener = term.onSelectionChange(() => {
      window.clearTimeout(copyTimer)
      if (!term.hasSelection()) return
      copyTimer = window.setTimeout(() => {
        const selected = term.getSelection()
        if (selected) void copyText(selected)
      }, SELECT_TO_COPY_DELAY)
    })

    term.onData((data) => {
      // A demo typing in this terminal comes first: Enter and Ctrl-C drive it.
      if (demoTakesInput(sessionId, data)) return
      // Returning true means Multi-Exec has taken responsibility for this input.
      if (inputRef.current?.(sessionId, data)) return
      void window.moterm.ssh.write(sessionId, stringToBase64(data))
    })

    term.onResize(({ cols, rows }) => {
      void window.moterm.ssh.resize(sessionId, cols, rows)
    })

    const resize = (): void => {
      try {
        fit.fit()
      } catch {
        // The pane can be zero-sized while hidden; ignore and refit on show.
      }
    }
    resize()

    const observer = new ResizeObserver(resize)
    observer.observe(host)

    return () => {
      observer.disconnect()
      window.clearTimeout(copyTimer)
      selectionListener.dispose()
      detachSink(sessionId)
      unregisterTerminal(sessionId)
      term.dispose()
      termRef.current = null
      fitRef.current = null
    }
    // Intentionally only sessionId: prefs are applied live, not by rebuilding.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId])

  // ⌃-scroll resizes this terminal's text only. The listener is native and not
  // passive because the default action — page zoom — has to be prevented; a
  // trackpad pinch arrives as the same ctrlKey wheel event and works too.
  useEffect(() => {
    const pane = paneRef.current
    if (!pane) return

    let travel = 0
    const onWheel = (event: WheelEvent): void => {
      if (!event.ctrlKey) return
      event.preventDefault()
      event.stopPropagation()

      travel += event.deltaY
      const steps = Math.trunc(travel / WHEEL_STEP)
      if (steps === 0) return
      travel -= steps * WHEEL_STEP
      // Scrolling up is negative deltaY and should enlarge, as everywhere else.
      useTerminalZoom.getState().nudge(sessionId, baseSizeRef.current, -steps)
    }

    pane.addEventListener('wheel', onWheel, { passive: false, capture: true })
    return () => pane.removeEventListener('wheel', onWheel, { capture: true })
  }, [sessionId])

  // Apply font, cursor and scrollback changes to the running terminal, then
  // refit — the character cell size changes, so the PTY needs new dimensions.
  useEffect(() => {
    const term = termRef.current
    if (!term) return

    term.options.fontFamily = prefs.fontFamily
    term.options.fontSize = fontSize
    term.options.lineHeight = prefs.lineHeight
    term.options.cursorBlink = prefs.cursorBlink
    term.options.scrollback = prefs.scrollback

    try {
      fitRef.current?.fit()
    } catch {
      /* hidden pane; refits when shown */
    }
  }, [prefs, fontSize])

  useEffect(() => {
    const term = termRef.current
    if (term) term.options.theme = terminalTheme(appearance)
  }, [appearance])

  // A hidden pane has no size, so refit when it comes to the front — and take
  // the keyboard only if this is the pane the keyboard belongs to, which in a
  // split or in the overview is one of several on screen.
  useEffect(() => {
    if (!showing) return
    const id = window.setTimeout(() => {
      try {
        fitRef.current?.fit()
      } catch {
        /* not laid out yet */
      }
      if (focused) termRef.current?.focus()
    }, 0)
    return () => window.clearTimeout(id)
  }, [showing, focused])

  return (
    <div
      ref={paneRef}
      className={`terminal-pane ${marked ? 'marked' : ''} ${focused ? 'focused' : ''} ${
        dragOver && canTakeDrop ? 'drop-target' : ''
      }`}
      // How anything outside this component finds the terminal in this pane.
      data-session-id={sessionId}
      onMouseDown={() => onFocusRequest?.(sessionId)}
      /* Files dropped here land in whatever folder this shell is in — from the
         file panel, from another server's panel, or straight out of Finder.
         Nothing runs on the drop itself: it opens the confirmation panel. */
      onDragOver={(e) => {
        if (!carriesFiles(e.dataTransfer)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = canTakeDrop ? 'copy' : 'none'
      }}
      onDrop={(e) => {
        e.preventDefault()
        if (!canTakeDrop) {
          useSessions.setState({
            notice: {
              level: 'warn',
              message: 'That terminal cannot take files right now',
              detail: target?.reason ?? 'It is not connected.'
            }
          })
          return
        }
        onFocusRequest?.(sessionId)
        void dropOntoTerminal(sessionId, localPathsFrom(e.dataTransfer))
      }}
    >
      <div ref={hostRef} className="terminal-host" />

      {/*
        What this pane is, while something is being dragged over the window.
        Shown on every pane at once so the choice is between named places
        rather than between rectangles, and dimmed on the ones the pointer is
        not over. A pane that cannot take the drop says why instead of going
        quiet — a terminal whose connection has dropped is the case that
        matters, and silence there reads as a bug.
      */}
      {dragging && showing && target && (
        <div
          className={`pane-drop-overlay ${dragOver ? 'over' : ''} ${
            canTakeDrop ? '' : 'unavailable'
          }`}
        >
          <div className="pane-drop-card">
            <span className="pane-drop-name">{target.title}</span>
            {/* A tab named after its host does not need to say the host again. */}
            {target.title !== target.host && (
              <span className="pane-drop-host">{target.host}</span>
            )}
            <span className="pane-drop-dir" title={target.directory.label}>
              {target.directory.known ? target.directory.label : UNKNOWN_DIRECTORY_SHORT}
            </span>
            <span className="pane-drop-note">
              {canTakeDrop
                ? dragOver
                  ? 'Let go to send here'
                  : 'Drop here'
                : (target.reason ?? 'Not available.')}
            </span>
          </div>
        </div>
      )}

      <div className="pane-footer">
        <span className="pane-name" title={title} data-copy-text={title} data-copy-label="Copy Title">
          {title}
        </span>

        <label
          className="pane-toggle"
          title="Keep this terminal out of every Multi-Exec broadcast"
        >
          <input
            type="checkbox"
            checked={excluded}
            onChange={(e) => void setExcluded(sessionId, e.target.checked)}
          />
          Exclude from Multi-Exec
        </label>

        {broadcasting && (
          <span className="pane-flag" title="This terminal is receiving Multi-Exec input">
            ⇶ receiving
          </span>
        )}
        {excluded && <span className="pane-note">excluded</span>}
        <RecordingFlag sessionId={sessionId} />

        <span className="spacer" />

        {zoomed !== undefined && (
          <button
            className="pane-zoom"
            title="Reset this terminal's text size"
            onClick={() => resetZoom(sessionId)}
          >
            {zoomed} px ↺
          </button>
        )}
      </div>
    </div>
  )
}
