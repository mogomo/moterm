/**
 * Routes terminal output to the right xterm instance.
 *
 * A shell starts producing output the moment it opens — usually before React
 * has mounted the view for it — so anything that arrives early is buffered and
 * drained when the view attaches. Without this the login banner and first
 * prompt are lost.
 */

type Sink = (bytes: Uint8Array) => void

const sinks = new Map<string, Sink>()
const buffers = new Map<string, Uint8Array[]>()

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
}
