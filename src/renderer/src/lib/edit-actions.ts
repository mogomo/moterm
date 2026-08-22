/**
 * Copy, cut and paste for the whole window.
 *
 * Three different surfaces have to behave like one: a terminal, whose selection
 * xterm paints itself and which the document knows nothing about; the app's own
 * text fields; and ordinary page text. Everything that can start an edit — the
 * Edit menu, ⌘C/⌘V/⌘X, the context menu, a middle-click — comes through here,
 * so all of them agree on what "the selection" and "the cursor" mean.
 *
 * The clipboard itself is the real system pasteboard, reached through the main
 * process, so a copy in MOTERM pastes into any other Mac app and back.
 */

import type { Terminal } from '@xterm/xterm'
import { selectedTextOf, spliceSelection } from './editing.js'
import { sessionIdAt, terminalFor } from './terminal-registry.js'
import { useSessions } from '../state/sessions.js'

type TextField = HTMLInputElement | HTMLTextAreaElement

export type EditTarget =
  | { kind: 'terminal'; sessionId: string; term: Terminal }
  | { kind: 'field'; element: TextField }
  | { kind: 'page' }

/** Input types that hold text a caret can sit in. */
const TEXTUAL_INPUT_TYPES = new Set([
  'text',
  'search',
  'url',
  'tel',
  'email',
  'password',
  'number'
])

export function isTextField(node: unknown): node is TextField {
  if (node instanceof HTMLTextAreaElement) return true
  if (node instanceof HTMLInputElement) return TEXTUAL_INPUT_TYPES.has(node.type)
  return false
}

/**
 * A field whose contents must never be copied without being asked for.
 *
 * Select-to-copy is convenient precisely because it is silent, which is exactly
 * why it may not reach a password box: the point of one is that its contents do
 * not leak somewhere the user did not look.
 */
export function isSecretField(node: unknown): boolean {
  return node instanceof HTMLInputElement && node.type === 'password'
}

function activeTerminalTarget(): EditTarget {
  const sessionId = useSessions.getState().activeId
  const term = sessionId ? terminalFor(sessionId) : null
  return term && sessionId ? { kind: 'terminal', sessionId, term } : { kind: 'page' }
}

/**
 * What an edit command should act on.
 *
 * `from` is the node the user aimed at — the element under a right-click or a
 * middle-click. Without one the keyboard decides, which is what a menu command
 * or an accelerator means.
 */
export function resolveEditTarget(from?: EventTarget | null): EditTarget {
  const node = from ?? document.activeElement

  // A terminal first: xterm's own textarea is a text field, and answering
  // "field" for it would copy an empty string instead of the selection.
  const sessionId = sessionIdAt(node)
  if (sessionId) {
    const term = terminalFor(sessionId)
    if (term) return { kind: 'terminal', sessionId, term }
  }

  if (isTextField(node)) return { kind: 'field', element: node }
  return { kind: 'page' }
}

/** The selected text on whichever surface the target names. */
export function selectionTextOf(target: EditTarget): string {
  switch (target.kind) {
    case 'terminal':
      return target.term.hasSelection() ? (target.term.getSelection() ?? '') : ''
    case 'field':
      return isSecretField(target.element)
        ? ''
        : selectedTextOf({
            value: target.element.value,
            start: target.element.selectionStart ?? 0,
            end: target.element.selectionEnd ?? 0
          })
    default:
      return document.getSelection()?.toString() ?? ''
  }
}

/** Put text on the system pasteboard. An empty string is left alone. */
export async function copyText(text: string): Promise<void> {
  if (!text) return
  await window.moterm.clipboard.write(text)
}

export function readClipboard(): Promise<string> {
  return window.moterm.clipboard.read()
}

/**
 * Write into a React-controlled field.
 *
 * React installs its own `value` property on the element, so assigning to it
 * would change what is on screen while leaving component state behind. Calling
 * the prototype setter and then dispatching `input` is what makes React see the
 * edit as if it had been typed.
 */
function setFieldValue(element: TextField, value: string, caret: number): void {
  const prototype =
    element instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set
  if (setter) setter.call(element, value)
  else element.value = value
  element.setSelectionRange(caret, caret)
  element.dispatchEvent(new Event('input', { bubbles: true }))
}

/** ⌘C, Edit › Copy, and the context menu's Copy. */
export async function copySelection(from?: EventTarget | null): Promise<boolean> {
  const text = selectionTextOf(resolveEditTarget(from))
  if (!text) return false
  await copyText(text)
  return true
}

/**
 * ⌘X. Only a text field can actually give text up; a terminal's scrollback is
 * output, so cutting there is a copy and nothing more.
 */
export async function cutSelection(from?: EventTarget | null): Promise<boolean> {
  const target = resolveEditTarget(from)
  const text = selectionTextOf(target)
  if (!text) return false
  await copyText(text)

  if (target.kind === 'field' && !target.element.readOnly && !target.element.disabled) {
    const spliced = spliceSelection(
      {
        value: target.element.value,
        start: target.element.selectionStart ?? 0,
        end: target.element.selectionEnd ?? 0
      },
      ''
    )
    setFieldValue(target.element, spliced.value, spliced.caret)
  }
  return true
}

export interface PasteOptions {
  /**
   * With no editable surface under the pointer, send the paste to the terminal
   * in front. True for the menu and the keyboard, where "the cursor" means the
   * focused pane; false for a click, which aimed at something specific.
   */
  fallBackToActiveTerminal?: boolean
}

/** ⌘V, Edit › Paste, the context menu's Paste, and a middle-click. */
export async function pasteAtCursor(
  from?: EventTarget | null,
  options: PasteOptions = {}
): Promise<boolean> {
  const text = await readClipboard()
  if (!text) return false

  let target = resolveEditTarget(from)
  if (target.kind === 'page' && options.fallBackToActiveTerminal !== false) {
    target = activeTerminalTarget()
  }

  if (target.kind === 'terminal') {
    // `paste` is xterm's own: it strips the line endings a shell would choke on
    // and honours bracketed-paste mode, and the text leaves through onData —
    // which means a paste into a Multi-Exec target is broadcast like typing.
    target.term.focus()
    target.term.paste(text)
    return true
  }

  if (target.kind === 'field' && !target.element.readOnly && !target.element.disabled) {
    const spliced = spliceSelection(
      {
        value: target.element.value,
        start: target.element.selectionStart ?? 0,
        end: target.element.selectionEnd ?? 0
      },
      text
    )
    target.element.focus()
    setFieldValue(target.element, spliced.value, spliced.caret)
    return true
  }

  return false
}

/** ⌘A. In a terminal that means the scrollback, not the surrounding page. */
export function selectAll(from?: EventTarget | null): boolean {
  let target = resolveEditTarget(from)
  if (target.kind === 'page') target = activeTerminalTarget()

  if (target.kind === 'terminal') {
    target.term.selectAll()
    return true
  }
  if (target.kind === 'field') {
    target.element.select()
    return true
  }
  return false
}
