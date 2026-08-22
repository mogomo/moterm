import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { ClientChannel } from 'ssh2'
import { fromSshChannel } from '../src/main/terminal/adapters.js'
import { TerminalSession } from '../src/main/terminal/session.js'
import type { SessionState } from '../src/shared/types.js'

/**
 * A shell channel is a stream, and a stream that fails with nobody listening
 * for 'error' throws where it stands — in the main process, that is a crash
 * dialog instead of a closed tab.
 */
class FakeChannel extends EventEmitter {
  readonly stderr = new EventEmitter()
  writable = true
  readonly written: Buffer[] = []
  windows: [number, number][] = []
  ended = false

  write(data: Buffer): boolean {
    this.written.push(data)
    return true
  }

  setWindow(rows: number, cols: number): void {
    this.windows.push([rows, cols])
  }

  end(): void {
    this.ended = true
  }
}

function build(): { channel: FakeChannel; session: TerminalSession; states: SessionState[] } {
  const channel = new FakeChannel()
  const states: SessionState[] = []
  const session = new TerminalSession(
    'connection-1',
    'profile-1',
    'web-01',
    // Through the adapter, which is how a real SSH channel reaches a session.
    fromSshChannel(channel as unknown as ClientChannel),
    { onData: () => {}, onState: (state) => states.push(state) }
  )
  return { channel, session, states }
}

describe('a terminal session whose transport fails', () => {
  it('does not throw when the channel errors', () => {
    const { channel } = build()
    expect(() =>
      channel.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' }))
    ).not.toThrow()
  })

  it('closes the tab and says so, rather than leaving it looking live', () => {
    const { channel, session, states } = build()
    channel.emit('error', new Error('write EPIPE'))

    expect(session.status).toBe('closed')
    expect(states.at(-1)).toMatchObject({ id: session.id, status: 'closed' })
  })

  it('reports the close once, however many times the channel complains', () => {
    const { channel, states } = build()
    channel.emit('error', new Error('write EPIPE'))
    channel.emit('error', new Error('read ECONNRESET'))
    expect(states).toHaveLength(1)
  })

  it('stops writing to a channel that can no longer be written to', () => {
    const { channel, session } = build()
    channel.writable = false
    session.write(Buffer.from('ls\n'))
    session.resize(120, 40)

    expect(channel.written).toHaveLength(0)
    expect(channel.windows).toHaveLength(0)
  })

  it('closes without complaint when the channel is already gone', () => {
    const { channel, session } = build()
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    channel.end = () => {
      throw new Error('not connected')
    }
    expect(() => session.close()).not.toThrow()
    expect(session.status).toBe('closed')
    warn.mockRestore()
  })
})
