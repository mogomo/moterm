import type { Terminal } from '@xterm/xterm'
import { create } from 'zustand'
import {
  DEFAULT_DEMO_PREFS,
  parseDemoStatements,
  type DemoPrefs
} from '../../../shared/demo-statements.js'
import { DEFAULT_VIDEO_LIMIT_SECONDS, type VideoTarget } from '../../../shared/demo-video.js'
import type { SessionState } from '../../../shared/types.js'
import { DemoPlayer, type DemoProgress } from '../lib/demo-player.js'
import { PaneRecorder } from '../lib/pane-recorder.js'
import { StatementPainter, unfinishedEscape } from '../lib/statement-painter.js'
import { attachSink, stringToBase64 } from '../lib/terminal-bus.js'
import { terminalFor } from '../lib/terminal-registry.js'
import { useMultiExec } from './multiexec.js'
import { useSessions } from './sessions.js'

/**
 * The demo that is running, if one is, and the panel its statements are
 * written in. There is one demo at a time: it is driven by one person's Enter.
 *
 * Nothing in the terminal says a demo is running, apart from the right-click
 * menu. It is there to be recorded, and should look like someone typing.
 */
interface DemoState {
  panelOpen: boolean
  running: ({ sessionId: string } & DemoProgress) | null

  /** The saved preferences, which App keeps this equal to. */
  prefs: DemoPrefs

  openPanel: () => void
  closePanel: () => void
  /** The recording being made, until its file is closed. */
  recording: { sessionId: string; startedAt: number; limitSeconds: number } | null
  /** Where the last video went and its time limit, for as long as MOTERM is open. */
  videoDir: string | null
  videoLimit: number

  /** Type out the statements in `text`. False when the demo could not start. */
  start: (sessionId: string, text: string, options?: StartOptions) => boolean
  /**
   * Do that while recording the terminal's pane. Rejects, with nothing started,
   * if the file or the recording is refused; closes the panel once they are not.
   */
  record: (
    sessionId: string,
    text: string,
    target: VideoTarget,
    limitSeconds: number
  ) => Promise<void>
  /** The same, with the statements that are in the file now. */
  startFromFile: (sessionId: string) => Promise<void>
  stop: () => void
}

interface StartOptions {
  firstOnly?: boolean
  /** Called when the last statement has finished, not only been run. */
  onFinished?: () => void
}

/** Still picture before the typing starts, and after the last output. */
const LEAD_IN = 700
const LEAD_OUT = 1200
/** For the panel to be gone from the captured picture. */
const PANEL_GONE = 400

let player: DemoPlayer | null = null
let release: (() => void) | null = null

function warn(message: string, detail: string): void {
  useSessions.setState({ notice: { level: 'warn', message, detail } })
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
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

  recording: null,
  videoDir: null,
  videoLimit: DEFAULT_VIDEO_LIMIT_SECONDS,

  openPanel: () => set({ panelOpen: true }),
  closePanel: () => set({ panelOpen: false }),

  start: (sessionId, text, { firstOnly = false, onFinished } = {}) => {
    const refuse = (message: string, detail: string): false => {
      warn(message, detail)
      return false
    }
    const blocked = demoBlockedReason(sessionId)
    const term = terminalFor(sessionId)
    if (blocked || !term) {
      return refuse('The demo did not start', `${blocked ?? 'Open a terminal first'}.`)
    }

    const all = parseDemoStatements(text)
    const statements = firstOnly ? all.slice(0, 1) : all
    if (statements.length === 0) {
      return refuse(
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
      return refuse(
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
    const current = new DemoPlayer(
      statements,
      terminal,
      speed,
      (progress) => {
        if (progress) return set({ running: { sessionId, ...progress } })
        release?.()
        release = null
        player = null
        set({ running: null })
        onFinished?.()
      },
      onFinished !== undefined
    )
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
    return true
  },

  record: async (sessionId, text, target, limitSeconds) => {
    const blocked = get().recording ? 'A demo is being recorded' : demoBlockedReason(sessionId)
    if (blocked) throw new Error(`${blocked}.`)

    const recorder = await PaneRecorder.open()
    let id: string
    try {
      id = await window.moterm.demo.video.begin(target)
    } catch (err) {
      recorder.close()
      throw err
    }
    set({
      panelOpen: false,
      videoDir: target.dir,
      videoLimit: limitSeconds,
      recording: { sessionId, startedAt: Date.now(), limitSeconds }
    })

    // From here on the panel is gone, so what happens is told in a notice.
    let keep = false
    let cutShort = false
    let failure: string | null = null
    try {
      useMultiExec.getState().focusPane(false)
      useSessions.getState().activate(sessionId)
      await pause(PANEL_GONE)

      const term = terminalFor(sessionId)
      const host = term?.element?.parentElement
      if (!host) throw new Error('That terminal has been closed.')
      recorder.start(host, term?.options.theme?.background ?? '#000000', (piece) =>
        window.moterm.demo.video.write(id, piece)
      )
      set({ recording: { sessionId, startedAt: Date.now(), limitSeconds } })
      const limit = pause(limitSeconds * 1000)

      await pause(Math.min(LEAD_IN, limitSeconds * 500))
      let onFinished = (): void => {}
      const finished = new Promise<void>((resolve) => (onFinished = resolve))
      if (get().start(sessionId, text, { onFinished })) {
        keep = true
        await Promise.race([finished.then(() => pause(LEAD_OUT)), limit, recorder.failed])
        cutShort = get().running !== null
        await recorder.stop()
      }
    } catch (err) {
      failure = err instanceof Error ? err.message : String(err)
    }
    recorder.close()
    // After the picture has stopped, so clearing the line is not part of it.
    if (get().running?.sessionId === sessionId) get().stop()

    try {
      const path = await window.moterm.demo.video.end(id, keep)
      if (failure) warn('The demo video is incomplete', keep ? `${failure} ${path}` : failure)
      else if (keep) {
        useSessions.setState({
          notice: {
            level: 'info',
            message: cutShort
              ? `Demo video saved, stopped at the ${limitSeconds}-second limit`
              : 'Demo video saved',
            detail: path
          }
        })
      }
    } catch (err) {
      warn('The demo video could not be saved', err instanceof Error ? err.message : String(err))
    }
    set({ recording: null })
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
