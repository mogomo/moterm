import { describe, expect, it } from 'vitest'
import { friendlyError } from '../src/main/ssh/connection.js'

/**
 * ssh2's errors are terse and code-shaped; what the user is told has to say
 * which of two very different things went wrong — the host would not have them,
 * or the network under a working connection went away.
 */
describe('explaining an SSH failure', () => {
  /**
   * The codes a connection that *was* working fails with. They mean something
   * different from the connect-time ones — nothing about the host changed, the
   * link under it went away — and the message has to say so.
   */
  it('explains a network that disappeared under a working connection', () => {
    const drop = (code: string): string =>
      friendlyError(Object.assign(new Error(`read ${code}`), { code }))

    expect(drop('EADDRNOTAVAIL')).toMatch(/network went away/i)
    expect(drop('ENETDOWN')).toMatch(/network went away/i)
    expect(drop('ECONNRESET')).toMatch(/connection to the host was lost/i)
    expect(drop('EPIPE')).toMatch(/connection to the host was lost/i)
  })

  it('still explains the connect-time failures it always did', () => {
    const at = (code: string): string =>
      friendlyError(Object.assign(new Error('nope'), { code }))

    expect(at('ECONNREFUSED')).toMatch(/refused/i)
    expect(at('ENOTFOUND')).toMatch(/not found/i)
    expect(at('EHOSTUNREACH')).toMatch(/unreachable/i)
    expect(
      friendlyError(Object.assign(new Error('nope'), { level: 'client-authentication' }))
    ).toMatch(/Authentication failed/i)
  })
})
