import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ALL_AT_ONCE } from '../../src/shared/demo-statements.js'
import {
  DemoPlayer,
  looksLikePrompt,
  QUIET_DELAY,
  type DemoProgress
} from '../../src/renderer/src/lib/demo-player.js'

const SPEED = 5
const ZSH = 'mo@Mac ~ % '

/** A terminal reduced to its cursor line, with a shell that echoes. */
class FakeShell {
  line = ''
  fullScreen = false
  sent = ''
  progress: (DemoProgress | null)[] = []
  readonly player: DemoPlayer

  constructor(statements: string[], prompt = ZSH, speed = SPEED, seeLastOneFinish = false) {
    this.line = prompt
    this.player = new DemoPlayer(
      statements,
      {
        beginStatement: () => {},
        send: (data) => {
          this.sent += data
          if (data !== '\u0003') this.print(this.line + data)
        },
        promptLine: () => (this.fullScreen ? null : this.line)
      },
      speed,
      (progress) => this.progress.push(progress),
      seeLastOneFinish
    )
  }

  print(line: string): void {
    this.line = line
    this.player.output()
  }

  /** The user presses a key; true when it got as far as the shell. */
  press(key: string): boolean {
    return !this.player.input(key)
  }

  /** Enter, the shell moving to a new line, and the command's output ending. */
  run(then: string): void {
    this.press('\r')
    this.print('')
    this.print(then)
    vi.advanceTimersByTime(QUIET_DELAY)
  }

  get over(): boolean {
    return this.progress.at(-1) === null
  }
}

const typeOut = (): void => void vi.advanceTimersByTime(10_000)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('DemoPlayer', () => {
  it('types a character at a time, then waits for Enter for as long as it takes', () => {
    const shell = new FakeShell(['echo one', 'echo two'])
    shell.player.start()
    vi.advanceTimersByTime(1000)
    expect(shell.sent.length).toBeGreaterThan(0)
    expect(shell.sent.length).toBeLessThan('echo one'.length)

    typeOut()
    vi.advanceTimersByTime(3_600_000)
    expect(shell.sent).toBe('echo one')
  })

  it('types at the speed it is given', () => {
    const shell = new FakeShell(['x'.repeat(100)])
    shell.player.start()
    vi.advanceTimersByTime(10_000)
    expect(shell.sent.length).toBeGreaterThan(SPEED * 10 * 0.8)
    expect(shell.sent.length).toBeLessThan(SPEED * 10 * 1.2)
  })

  it('can show each statement all at once, and still waits for Enter', () => {
    const shell = new FakeShell(['echo one', 'echo two'], ZSH, ALL_AT_ONCE)
    shell.player.start()
    expect(shell.sent).toBe('echo one')
    typeOut()
    expect(shell.sent).toBe('echo one')
    shell.run(ZSH)
    expect(shell.sent).toBe('echo oneecho two')
    shell.player.stop()
    expect(shell.sent).toBe('echo oneecho two\u0003')
  })

  it('never sends Enter itself', () => {
    const shell = new FakeShell(['a', 'b'])
    shell.player.start()
    typeOut()
    shell.run(ZSH)
    typeOut()
    shell.press('\r')
    expect(shell.sent).toBe('ab')
  })

  it('types the next statement when the prompt is back, and ends after the last', () => {
    const shell = new FakeShell(['echo one', 'echo two'])
    shell.player.start()
    typeOut()
    shell.run(ZSH)
    typeOut()
    expect(shell.sent).toBe('echo oneecho two')
    expect(shell.over).toBe(false)
    expect(shell.press('\r')).toBe(true)
    expect(shell.over).toBe(true)
    expect(shell.progress).toEqual([
      { current: 1, total: 2 },
      { current: 2, total: 2 },
      null
    ])
  })

  it('can last until the last statement has finished, as a recording needs', () => {
    const shell = new FakeShell(['echo one', 'sleep 100'], ZSH, SPEED, true)
    shell.player.start()
    typeOut()
    shell.run(ZSH)
    typeOut()
    shell.press('\r')
    shell.print('')
    typeOut()
    expect(shell.over).toBe(false)
    shell.print(ZSH)
    typeOut()
    expect(shell.over).toBe(true)
    expect(shell.sent).toBe('echo onesleep 100')
    expect(shell.progress).toEqual([{ current: 1, total: 2 }, { current: 2, total: 2 }, null])
  })

  it('waits through a slow command, a password and a pager', () => {
    const shell = new FakeShell(['vsql', 'select 1;'])
    shell.player.start()
    typeOut()
    shell.run('Password: ')
    typeOut()
    // An empty password is asked for again; that is still not a prompt.
    shell.run('Password: ')
    typeOut()
    shell.press('s')
    shell.press('\r')
    shell.print('')
    shell.fullScreen = true
    shell.player.output()
    typeOut()
    expect(shell.sent).toBe('vsql')

    shell.fullScreen = false
    shell.print('mydb=> ')
    typeOut()
    expect(shell.sent).toBe('vsqlselect 1;')
  })

  it('does not mistake its own line for a prompt when the server is slow', () => {
    const shell = new FakeShell(['date +%', 'ls'])
    shell.player.start()
    typeOut()
    shell.press('\r')
    shell.player.output()
    typeOut()
    expect(shell.sent).toBe('date +%')
  })

  it('stops on Ctrl-C at every stage, and lets the shell have it too', () => {
    for (const stage of ['typing', 'ready', 'running']) {
      const shell = new FakeShell(['sleep 100', 'ls'])
      shell.player.start()
      vi.advanceTimersByTime(stage === 'typing' ? 60 : 10_000)
      if (stage === 'running') {
        shell.press('\r')
        shell.print('')
      }
      const sent = shell.sent
      expect(shell.press('\u0003')).toBe(true)
      expect(shell.over).toBe(true)
      shell.print(ZSH)
      typeOut()
      expect(shell.sent).toBe(sent)
    }
  })

  it('clears a statement that was not run when stopped, but not one that is running', () => {
    const waiting = new FakeShell(['rm important'])
    waiting.player.start()
    typeOut()
    waiting.player.stop()
    expect(waiting.sent).toBe('rm important\u0003')

    const running = new FakeShell(['sleep 100', 'ls'])
    running.player.start()
    typeOut()
    running.press('\r')
    running.print('')
    running.player.stop()
    expect(running.sent).toBe('sleep 100')
    expect(running.over).toBe(true)
  })

  it('keeps stray keys out of a statement being typed, but not terminal replies', () => {
    const shell = new FakeShell(['echo one'])
    shell.player.start()
    vi.advanceTimersByTime(60)
    expect(shell.press('x')).toBe(false)
    expect(shell.press('\r')).toBe(false)
    expect(shell.press('\u001b[A')).toBe(false)
    expect(shell.press('\u001b[12;1R')).toBe(true)
    expect(shell.press('\u001b[?1;2c')).toBe(true)
    typeOut()
    expect(shell.press('x')).toBe(true)
    expect(shell.over).toBe(false)
  })

  it('starts by itself in a terminal whose prompt has not appeared yet', () => {
    const shell = new FakeShell(['ls'], '')
    shell.player.start()
    typeOut()
    expect(shell.sent).toBe('')
    shell.print('$ ')
    typeOut()
    expect(shell.sent).toBe('ls')
  })

  it('moves on from a prompt it does not know once Enter is pressed at it', () => {
    const shell = new FakeShell(['strange', 'ls'])
    shell.player.start()
    typeOut()
    shell.run('ready!')
    typeOut()
    expect(shell.sent).toBe('strange')
    shell.run('ready!')
    typeOut()
    expect(shell.sent).toBe('strangels')
  })
})

describe('looksLikePrompt', () => {
  it.each(['mo@Mac ~ % ', '[admin@node1 ~]$ ', '# ', 'mydb=> ', 'mydb-> ', "vdb('> ", '❯ '])(
    'takes %j for a prompt',
    (line) => expect(looksLikePrompt(line, [])).toBe(true)
  )

  it.each(['', '   ', 'Password: ', '--More--', '(END)', ' 45% ', 'done 99.5 % ', '45%', '<b>'])(
    'does not take %j for one',
    (line) => expect(looksLikePrompt(line, [])).toBe(false)
  )

  it('knows an unusual prompt again after its folder changes', () => {
    expect(looksLikePrompt('mo@Mac 2024 % ', ['mo@Mac ~ % '])).toBe(true)
    expect(looksLikePrompt('➜  src ✗ ', ['➜  ~ ✗ '])).toBe(true)
  })
})
