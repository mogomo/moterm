import type { Terminal } from '@xterm/xterm'
import { create } from 'zustand'
import {
  DEFAULT_DEMO_PREFS,
  parseDemoStatements,
  type DemoPrefs
} from '../../../shared/demo-statements.js'
import type { SessionState } from '../../../shared/types.js'
import { DemoPlayer, type DemoProgress } from '../lib/demo-player.js'
import { StatementPainter, unfinishedEscape } from '../lib/statement-painter.js'
import { attachSink, stringToBase64 } from '../lib/terminal-bus.js'
import { terminalFor } from '../lib/terminal-registry.js'
import { useMultiExec } from './multiexec.js'
import { useSessions } from './sessions.js'

/**
 * The demo that is running, if one is, and the panel its statements are
 * written in. There is one demo at a time: it is driven by one person's Enter.
 *
 * Nothing on screen says a demo is running, apart from the right-click menu.
 * It is there to be recorded, and should look like someone typing.
 */
interface DemoState {
  panelOpen: boolean
  running: ({ sessionId: string } & DemoProgress) | null

  /** The saved preferences, which App keeps this equal to. */
  prefs: DemoPrefs

  openPanel: () => void
  closePanel: () => void
  /** Type out the statements in `text`; only the first one if `firstOnly`. */
  start: (sessionId: string, text: string, firstOnly?: boolean) => void
  /** The same, with the statements that are in the file now. */
  startFromFile: (sessionId: string) => Promise<void>
  stop: () => void
}

let player: DemoPlayer | null = null
let release: (() => void) | null = null

function warn(message: string, detail: string): void {
  useSessions.setState({ notice: { level: 'warn', message, detail } })
}

function isLive(session: SessionState | undefined): boolean {
  return session?.status === 'connected'
}

/** Why a demo cannot be started in this terminal, or null when it can. */
export function demoBlockedReason(sessionId: string | null): string | null {
  if (useDemo.getState().running) return 'A demo is already running'
  const session = useSessions.getState().sessions.find((s) => s.id === sessionId)
  if (!session) return 'Open a terminal first'
  return isLive(session) ? null : 'That terminal is not connected'
}

/**
 * Paint the statement each time the terminal has caught up with its output.
 *
 * Returns what puts the terminal's ordinary output route back.
 */
function paintAsDrawn(sessionId: string, term: Terminal, painter: StatementPainter): () => void {
  let undrawn = 0
  let tail = ''
  attachSink(sessionId, (bytes) => {
    undrawn += 1
    tail = unfinishedEscape(tail, bytes)
    term.write(bytes, () => {
      undrawn -= 1
      if (undrawn === 0 && !tail) painter.paint()
    })
  })
  return () => {
    painter.dispose()
    // Unless the terminal has gone, and its route with it.
    if (terminalFor(sessionId) === term) attachSink(sessionId, (bytes) => term.write(bytes))
  }
}

/**
 * Give the running demo first sight of a keystroke. True means it was swallowed.
 */
export function demoTakesInput(sessionId: string, data: string): boolean {
  if (useDemo.getState().running?.sessionId !== sessionId) return false
  return player?.input(data) ?? false
}

export const useDemo = create<DemoState>((set, get) => ({
  panelOpen: false,
  running: null,
  prefs: DEFAULT_DEMO_PREFS,

  openPanel: () => set({ panelOpen: true }),
  closePanel: () => set({ panelOpen: false }),

  start: (sessionId, text, firstOnly = false) => {
    const blocked = demoBlockedReason(sessionId)
    const term = terminalFor(sessionId)
    if (blocked || !term) {
      return warn('The demo did not start', `${blocked ?? 'Open a terminal first'}.`)
    }

    const all = parseDemoStatements(text)
    const statements = firstOnly ? all.slice(0, 1) : all
    if (statements.length === 0) {
      return warn(
        'There are no demo statements yet',
        'Add them in Edit › Demo Statements…, one on each line.'
      )
    }

    const promptLine = (): string | null => {
      const buffer = term.buffer.active
      if (buffer.type === 'alternate') return null
      const line = buffer.getLine(buffer.baseY + buffer.cursorY)
      return line?.translateToString(false, 0, buffer.cursorX) ?? ''
    }
    if (promptLine() === null) {
      return warn(
        'The demo did not start',
        'That terminal is showing a full-screen program. Leave it, then start the demo.'
      )
    }

    const { speed, color, bold } = get().prefs
    const painter = color || bold ? new StatementPainter(term, { color, bold }) : null

    const send = (data: string): void => {
      painter?.sent(data)
      // The same fork the user's own keystrokes take, so a demo in a Multi-Exec
      // target is broadcast exactly as typing there would be.
      const multiExec = useMultiExec.getState()
      if (multiExec.isTarget(sessionId)) void multiExec.sendKeys(data)
      else void window.moterm.ssh.write(sessionId, stringToBase64(data))
    }

    const terminal = { send, promptLine, beginStatement: () => painter?.begin() }
    const current = new DemoPlayer(statements, terminal, speed, (progress) => {
      if (progress) return set({ running: { sessionId, ...progress } })
      release?.()
      release = null
      player = null
      set({ running: null })
    })
    player = current

    const restoreSink = painter ? paintAsDrawn(sessionId, term, painter) : null
    const output = term.onWriteParsed(() => current.output())
    const unsubscribe = useSessions.subscribe(({ sessions }) => {
      if (!isLive(sessions.find((s) => s.id === sessionId))) current.abandon()
    })
    release = () => {
      restoreSink?.()
      output.dispose()
      unsubscribe()
    }

    // The Enter that runs each statement has to land in this terminal.
    useMultiExec.getState().focusPane(false)
    useSessions.getState().activate(sessionId)
    term.focus()
    current.start()
  },

  startFromFile: async (sessionId) => {
    try {
      const { text } = await window.moterm.demo.read()
      get().start(sessionId, text)
    } catch (err) {
      warn(
        'Could not read the demo statements',
        err instanceof Error ? err.message : String(err)
      )
    }
  },

  stop: () => player?.stop()
}))
