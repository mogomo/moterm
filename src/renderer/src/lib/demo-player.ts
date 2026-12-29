/**
 * Types a list of statements into a terminal, one at a time.
 *
 * Each statement appears a character at a time and then waits: the person
 * giving the demo presses Enter to run it, exactly as if they had typed it.
 * The next one starts once the prompt is back, so a slow query, a password
 * question or a pager is never typed into.
 *
 * Nothing here ever sends Enter. A statement only runs because someone ran it.
 */

import { ALL_AT_ONCE } from '../../../shared/demo-statements.js'

/** What the player needs from a terminal, and no more. */
export interface DemoTerminal {
  /** A statement is about to be typed at the cursor. */
  beginStatement: () => void
  /** Send keystrokes, by whichever route the user's own would take. */
  send: (data: string) => void
  /**
   * The line the cursor is on, up to the cursor. Null while a full-screen
   * program (vi, less, top) has the terminal.
   */
  promptLine: () => string | null
}

export interface DemoProgress {
  /** The statement being shown or run, counting from 1. */
  current: number
  total: number
}

/** Output has to have stopped for this long before a line is taken for a prompt. */
export const QUIET_DELAY = 400

const ENTER = '\r'
const CTRL_C = '\u0003'

/**
 * Data xterm sends by itself, in answer to a question from the program running
 * in it: where the cursor is, what the terminal can do, whether it has focus.
 * They arrive the same way keystrokes do but nobody typed them, and a shell
 * whose question goes unanswered can hang.
 */
// eslint-disable-next-line no-control-regex
const TERMINAL_REPLY = /^\u001b(\[[?>=]?[\d;]*[cnRt]|\[[?\d;]*\$y|\[[IO]|\]|P)/

/** Prompts as shells and SQL clients write them: a mark, then a space. */
const PROMPT_MARK = /[$#>%❯»λ] +$/
/** "45% " is a download's progress, not a prompt. */
const PERCENTAGE = /(^|\s)\d+([.,]\d+)?\s*% +$/
/** A line that is asking for something: "Password: ", "Continue? ". */
const QUESTION = /[:?]\s*$/

/**
 * Whether a line looks like a prompt.
 *
 * `seen` holds the prompts this demo has already typed at. They are how an
 * unusual prompt is recognised after its folder has changed: it still starts
 * and ends the same way.
 */
export function looksLikePrompt(line: string, seen: readonly string[]): boolean {
  const text = line.trimEnd()
  if (!text) return false
  const familiar = seen.some((prompt) => {
    const known = prompt.trimEnd()
    return (
      known === text || (known.slice(0, 3) === text.slice(0, 3) && known.at(-1) === text.at(-1))
    )
  })
  return familiar || (PROMPT_MARK.test(line) && !PERCENTAGE.test(line))
}

type Phase =
  /** Something is running, or no prompt has appeared yet. */
  | 'waiting'
  | 'typing'
  /** The statement is on screen, waiting for Enter. */
  | 'ready'
  | 'over'

export class DemoPlayer {
  private phase: Phase = 'waiting'
  private index = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private readonly seen: string[] = []
  /** The line as it was when Enter was last pressed. */
  private lineAtEnter: string | null = null
  /** That Enter was pressed while waiting, rather than to run a statement. */
  private nudged = false

  constructor(
    private readonly statements: readonly string[],
    private readonly terminal: DemoTerminal,
    /** Characters per second, on average, or `ALL_AT_ONCE`. */
    private readonly speed: number,
    /** Called as each statement begins, and with null when the demo is over. */
    private readonly onProgress: (progress: DemoProgress | null) => void,
    /** Whether the demo lasts until the last statement has finished running. */
    private readonly seeLastOneFinish = false
  ) {}

  start(): void {
    this.report()
    // At a prompt already, usual or not: whoever started the demo here could
    // see it. An empty line means a shell still starting, or a command running.
    const line = this.terminal.promptLine()
    if (line?.trim()) this.type(line)
  }

  /** The terminal has just drawn some output. */
  output(): void {
    if (this.phase !== 'waiting') return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.lookForPrompt(), QUIET_DELAY)
  }

  /**
   * Something was typed in the demo's terminal. Returns true when it must not
   * reach the shell, which is only while a statement is being typed out: a
   * stray key would land in the middle of it.
   */
  input(data: string): boolean {
    if (this.phase === 'over' || TERMINAL_REPLY.test(data)) return false

    if (data.includes(CTRL_C)) {
      this.finish()
      return false
    }
    if (this.phase === 'typing') return true
    if (!data.includes(ENTER)) return false

    this.nudged = this.phase === 'waiting'
    this.lineAtEnter = this.terminal.promptLine()
    if (this.phase === 'ready') {
      this.index += 1
      if (this.index >= this.statements.length && !this.seeLastOneFinish) {
        this.finish()
        return false
      }
      this.phase = 'waiting'
      if (this.index < this.statements.length) this.report()
    }
    return false
  }

  /**
   * Stop from outside the keyboard. A statement that is on the line but was
   * never run is cleared, as Ctrl-C would; one that is running is left to it.
   */
  stop(): void {
    const unfinished = this.phase === 'typing' || this.phase === 'ready'
    this.finish()
    if (unfinished) this.terminal.send(CTRL_C)
  }

  /** The terminal has gone; there is nothing left to type into. */
  abandon(): void {
    this.finish()
  }

  private lookForPrompt(): void {
    const line = this.terminal.promptLine()
    if (!line?.trim()) return

    if (line === this.lineAtEnter) {
      // Unchanged since Enter was pressed to run a statement, so the shell has
      // not answered yet. But Enter pressed while waiting, answered by the very
      // same line, is what a prompt does — which is how the demo moves on from
      // a prompt it does not recognise.
      if (!this.nudged || QUESTION.test(line)) return
    } else if (!looksLikePrompt(line, this.seen)) {
      return
    }
    this.type(line)
  }

  private type(prompt: string): void {
    if (this.index >= this.statements.length) return this.finish()
    if (!this.seen.includes(prompt)) this.seen.push(prompt)
    this.phase = 'typing'
    this.nudged = false
    this.terminal.beginStatement()

    if (this.speed === ALL_AT_ONCE) {
      clearTimeout(this.timer)
      this.phase = 'ready'
      this.terminal.send(this.statements[this.index] ?? '')
      return
    }

    const delay = 1000 / this.speed
    const characters = Array.from(this.statements[this.index] ?? '')
    const next = (): void => {
      const character = characters.shift()
      if (character !== undefined) this.terminal.send(character)
      if (characters.length === 0) {
        this.phase = 'ready'
        return
      }
      // Slightly uneven, because hands are.
      this.timer = setTimeout(next, delay * (0.6 + Math.random() * 0.8))
    }
    clearTimeout(this.timer)
    this.timer = setTimeout(next, delay)
  }

  private finish(): void {
    if (this.phase === 'over') return
    clearTimeout(this.timer)
    this.phase = 'over'
    this.onProgress(null)
  }

  private report(): void {
    this.onProgress({ current: this.index + 1, total: this.statements.length })
  }
}
