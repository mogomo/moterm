import { describe, expect, it } from 'vitest'
import { scanShellReports } from '../../src/shared/shell-report.js'

/**
 * Reading what a shell says about itself.
 *
 * This is the only way to learn where a shell on a server is: there is no back
 * channel to an interactive session, only the bytes it prints. Which means the
 * input is chosen by whatever is running in that shell — so what comes out of
 * here is checked as carefully as a filename from a directory listing, and a
 * shell that says nothing must leave its folder unknown rather than assumed.
 */

// Built rather than written, so no raw control character ever sits in the file.
const ESC = String.fromCharCode(27)
const BEL = String.fromCharCode(7)

/** OSC <body> terminated by BEL, the form most shells send. */
const osc = (body: string): string => `${ESC}]${body}${BEL}`
/** The same, terminated by a string terminator instead. */
const oscSt = (body: string): string => `${ESC}]${body}${ESC}\\`

function reportsIn(...chunks: string[]): ReturnType<typeof scanShellReports>['reports'] {
  let carry = ''
  const all: ReturnType<typeof scanShellReports>['reports'] = []
  for (const chunk of chunks) {
    const result = scanShellReports(carry, chunk)
    carry = result.carry
    all.push(...result.reports)
  }
  return all
}

describe('the working directory a shell announces', () => {
  it('reads OSC 7, the form with a host in front of the path', () => {
    expect(reportsIn(osc('7;file://tethys/srv/app'))).toEqual([{ cwd: '/srv/app' }])
  })

  it('reads a bare path, which some shells send instead', () => {
    expect(reportsIn(osc('7;/var/log'))).toEqual([{ cwd: '/var/log' }])
  })

  it('undoes the percent-encoding, so a folder with a space is that folder', () => {
    expect(reportsIn(osc('7;file://host/Users/mo/My%20Files'))).toEqual([
      { cwd: '/Users/mo/My Files' }
    ])
  })

  it("reads iTerm's OSC 1337 as well", () => {
    expect(reportsIn(osc('1337;CurrentDir=/opt/tools'))).toEqual([{ cwd: '/opt/tools' }])
  })

  it('accepts a string terminator in place of the bell', () => {
    expect(reportsIn(oscSt('7;/srv'))).toEqual([{ cwd: '/srv' }])
  })

  it('drops a trailing slash so one folder has one name', () => {
    expect(reportsIn(osc('7;/srv/app/'))).toEqual([{ cwd: '/srv/app' }])
    expect(reportsIn(osc('7;/'))).toEqual([{ cwd: '/' }])
  })
})

describe('what a shell says that cannot be believed', () => {
  it('refuses a path that is not absolute', () => {
    expect(reportsIn(osc('7;relative/path'))).toEqual([])
  })

  it('refuses a path that traverses out of itself', () => {
    expect(reportsIn(osc('7;/srv/../../etc'))).toEqual([])
  })

  it('refuses a path carrying an escape sequence of its own', () => {
    // Without this, a hostile server could write its own text into the drop
    // overlay and the confirmation panel — the two places whose whole job is
    // to say truthfully where a file is about to go.
    expect(reportsIn(osc(`7;/tmp/${ESC}[2Kfake`))).toEqual([])
  })

  it('refuses a malformed percent-escape rather than showing it raw', () => {
    expect(reportsIn(osc('7;/tmp/%zz'))).toEqual([])
  })

  it('ignores escape sequences that are not about any of this', () => {
    expect(reportsIn(osc('0;window title'), osc('2;another title'))).toEqual([])
  })
})

describe('whether the shell is at a prompt', () => {
  it('reads the prompt and command marks', () => {
    expect(reportsIn(osc('133;A'))).toEqual([{ activity: 'prompt' }])
    expect(reportsIn(osc('133;B'))).toEqual([{ activity: 'prompt' }])
    expect(reportsIn(osc('133;C'))).toEqual([{ activity: 'running' }])
    expect(reportsIn(osc('133;D;0'))).toEqual([{ activity: 'prompt' }])
  })

  it('follows a command from the prompt, through running, and back', () => {
    const transcript = [
      osc('133;A'),
      'mo@tethys ~ $ ',
      osc('133;B'),
      'sleep 5\r\n',
      osc('133;C'),
      osc('133;D;0'),
      osc('7;/home/mo')
    ].join('')

    expect(reportsIn(transcript)).toEqual([
      { activity: 'prompt' },
      { activity: 'prompt' },
      { activity: 'running' },
      { activity: 'prompt' },
      { cwd: '/home/mo' }
    ])
  })
})

describe('sequences split across the chunks they arrive in', () => {
  it('reads one that is cut in half by the network', () => {
    expect(reportsIn(`${ESC}]7;file://host/sr`, `v/app${BEL}`)).toEqual([{ cwd: '/srv/app' }])
  })

  it('reads one cut at the escape character itself', () => {
    expect(reportsIn(`some output${ESC}`, `]7;/srv${BEL}`)).toEqual([{ cwd: '/srv' }])
  })

  it('carries only the unfinished part, not the whole chunk', () => {
    const result = scanShellReports('', `${osc('7;/a')}plain text${ESC}]7;/b`)
    expect(result.reports).toEqual([{ cwd: '/a' }])
    expect(result.carry).toBe(`${ESC}]7;/b`)
  })

  it('gives up on a sequence that never ends, rather than growing for ever', () => {
    // A server that opens an escape sequence and never closes it must not be
    // able to make the renderer hold an ever-growing string.
    const result = scanShellReports('', `${ESC}]7;${'x'.repeat(9000)}`)
    expect(result.reports).toEqual([])
    expect(result.carry).toBe('')
  })

  it('keeps nothing at all when the output holds no sequence', () => {
    const result = scanShellReports('', 'total 48\r\ndrwxr-xr-x  6 mo staff\r\n')
    expect(result).toEqual({ reports: [], carry: '' })
  })
})
