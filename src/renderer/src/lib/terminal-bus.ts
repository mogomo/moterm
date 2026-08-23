/**
 * Routes terminal output to the right xterm instance.
 *
 * A shell starts producing output the moment it opens — usually before React
 * has mounted the view for it — so anything that arrives early is buffered and
 * drained when the view attaches. Without this the login banner and first
 * prompt are lost.
 */

import { scanShellReports } from '../../../shared/shell-report.js'
import { useShellState } from '../state/shell-state.js'

type Sink = (bytes: Uint8Array) => void

const sinks = new Map<string, Sink>()
const buffers = new Map<string, Uint8Array[]>()

/**
 * Per-session state for reading what a shell says about itself.
 *
 * The decoder is stateful because a chunk can end mid-character, and the carry
 * is stateful because it can end mid-escape-sequence. Both are per session, and
 * both go when the session does.
 */
interface Listener {
  decoder: TextDecoder
  carry: string
}

const listeners = new Map<string, Listener>()

/**
 * Watch a chunk go past for what the shell is saying about itself.
 *
 * This only ever reads: the bytes reach xterm exactly as they arrived, and
 * nothing here changes what is written to a terminal or what a transfer does.
 */
function observe(sessionId: string, bytes: Uint8Array): void {
  let listener = listeners.get(sessionId)
  if (!listener) {
    listener = { decoder: new TextDecoder('utf-8', { fatal: false }), carry: '' }
    listeners.set(sessionId, listener)
  }

  const text = listener.decoder.decode(bytes, { stream: true })
  // The overwhelming majority of output holds no escape sequence at all, and
  // this runs on every chunk of every terminal.
  if (!listener.carry && !text.includes('\u001b')) return

  const { reports, carry } = scanShellReports(listener.carry, text)
  listener.carry = carry

  const note = useShellState.getState().note
  for (const report of reports) {
    if (report.cwd) note(sessionId, { cwd: report.cwd, cwdSource: 'shell' })
    if (report.activity) note(sessionId, { activity: report.activity })
  }
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function stringToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

export function pushSessionData(sessionId: string, base64: string): void {
  const bytes = base64ToBytes(base64)
  observe(sessionId, bytes)
  const sink = sinks.get(sessionId)
  if (sink) {
    sink(bytes)
    return
  }
  const pending = buffers.get(sessionId)
  if (pending) pending.push(bytes)
  else buffers.set(sessionId, [bytes])
}

export function attachSink(sessionId: string, sink: Sink): void {
  sinks.set(sessionId, sink)
  const pending = buffers.get(sessionId)
  if (pending) {
    buffers.delete(sessionId)
    for (const chunk of pending) sink(chunk)
  }
}

export function detachSink(sessionId: string): void {
  sinks.delete(sessionId)
}

export function forgetSession(sessionId: string): void {
  sinks.delete(sessionId)
  buffers.delete(sessionId)
  listeners.delete(sessionId)
  useShellState.getState().forget(sessionId)
}
