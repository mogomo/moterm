/**
 * Which xterm instance lives in which pane.
 *
 * Copy and paste have to reach a terminal from outside the component that owns
 * it — from a menu command, a context menu, or a middle-click — so every live
 * pane registers itself here and is found again by the `data-session-id` on its
 * DOM node. Nothing else is kept: the pane element is the source of truth for
 * where a terminal is, and this map only says what it is.
 */

import type { Terminal } from '@xterm/xterm'

const terminals = new Map<string, Terminal>()

export function registerTerminal(sessionId: string, term: Terminal): void {
  terminals.set(sessionId, term)
}

export function unregisterTerminal(sessionId: string): void {
  terminals.delete(sessionId)
}

export function terminalFor(sessionId: string): Terminal | null {
  return terminals.get(sessionId) ?? null
}

/** The pane an element sits in, if it sits in one. */
export function sessionIdAt(node: Node | EventTarget | null): string | null {
  const element =
    node instanceof Element ? node : node instanceof Node ? node.parentElement : null
  const pane = element?.closest<HTMLElement>('[data-session-id]')
  return pane?.dataset['sessionId'] ?? null
}
