/**
 * Selecting text is copying it.
 *
 * Terminals have worked this way for decades — highlight a path and it is on
 * the clipboard — and in MOTERM the rest of the window works the same, so a
 * host name in the sidebar or a line in the transfer log needs no ⌘C either.
 *
 * Terminals arrange this themselves, in TerminalView: xterm's selection is not
 * a document selection, so it has its own event. This installs the half that
 * covers everything else.
 */

import { copyText, isSecretField, isTextField } from './edit-actions.js'
import { sessionIdAt } from './terminal-registry.js'

/**
 * A drag emits a selection change per pixel of travel. Copying only once the
 * pointer has settled means one clipboard write per selection rather than
 * hundreds, and the text copied is the selection the user actually stopped on.
 */
export const SELECT_TO_COPY_DELAY = 150

/**
 * A field that is there to be pasted into. Selecting its old contents in order
 * to replace them must not overwrite the very thing about to be pasted.
 */
function optedOut(node: Element | null): boolean {
  return node?.hasAttribute('data-no-select-copy') ?? false
}

export function installSelectToCopy(): () => void {
  let timer: number | undefined

  const later = (text: string): void => {
    window.clearTimeout(timer)
    if (!text.trim()) return
    timer = window.setTimeout(() => void copyText(text), SELECT_TO_COPY_DELAY)
  }

  // Page text: headings, host names, log lines, anything not in a field.
  const onSelectionChange = (): void => {
    if (isSecretField(document.activeElement) || optedOut(document.activeElement)) return
    const selection = document.getSelection()
    if (!selection || selection.isCollapsed) return
    later(selection.toString())
  }

  // Text fields report their selection separately — a document selection never
  // reaches inside one — and a password box is left out of this on purpose.
  const onSelect = (event: Event): void => {
    const field = event.target
    if (!isTextField(field) || isSecretField(field) || optedOut(field)) return
    // xterm keeps a hidden textarea for the keyboard; its selection is an
    // implementation detail and never the user's.
    if (sessionIdAt(field)) return
    later(field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0))
  }

  document.addEventListener('selectionchange', onSelectionChange)
  document.addEventListener('select', onSelect, true)

  return () => {
    window.clearTimeout(timer)
    document.removeEventListener('selectionchange', onSelectionChange)
    document.removeEventListener('select', onSelect, true)
  }
}
