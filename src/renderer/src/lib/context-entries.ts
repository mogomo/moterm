/**
 * What the right-click menu offers, decided from what was right-clicked.
 *
 * Copy and Paste are always there so the menu never changes shape under the
 * pointer; what varies is whether they are enabled and whether the thing under
 * the pointer has a name of its own worth copying — a remote path, a tab title
 * — which it says by carrying `data-copy-text`.
 */

import {
  copySelection,
  copyText,
  cutSelection,
  pasteAtCursor,
  readClipboard,
  resolveEditTarget,
  selectAll,
  selectionTextOf
} from './edit-actions.js'
import type { MenuEntry } from '../state/context-menu.js'

/** An element that offers its own text to the menu, or the nearest one above it. */
function copySource(node: EventTarget | null): HTMLElement | null {
  const element = node instanceof Element ? node : null
  return element?.closest<HTMLElement>('[data-copy-text]') ?? null
}

export async function buildContextEntries(node: EventTarget | null): Promise<MenuEntry[]> {
  const target = resolveEditTarget(node)
  const selection = selectionTextOf(target)
  const clipboard = await readClipboard()

  const writable =
    target.kind === 'field' && !target.element.readOnly && !target.element.disabled
  const canPaste = clipboard.length > 0 && (target.kind === 'terminal' || writable)

  const entries: MenuEntry[] = []

  const source = copySource(node)
  if (source) {
    const text = source.dataset['copyText'] ?? ''
    entries.push({
      id: 'copy-text',
      label: source.dataset['copyLabel'] ?? 'Copy',
      enabled: text.length > 0,
      run: () => void copyText(text)
    })

    const alt = source.dataset['copyAltText'] ?? ''
    if (alt) {
      entries.push({
        id: 'copy-alt-text',
        label: source.dataset['copyAltLabel'] ?? 'Copy Name',
        enabled: true,
        run: () => void copyText(alt)
      })
    }
    entries.push({ id: 'sep-source', separator: true })
  }

  entries.push(
    {
      id: 'cut',
      label: 'Cut',
      enabled: writable && selection.length > 0,
      run: () => void cutSelection(node)
    },
    {
      id: 'copy',
      label: 'Copy',
      enabled: selection.length > 0,
      run: () => void copySelection(node)
    },
    {
      id: 'paste',
      label: 'Paste',
      enabled: canPaste,
      // The click aimed somewhere: paste there, never into a pane the pointer
      // was nowhere near.
      run: () => void pasteAtCursor(node, { fallBackToActiveTerminal: false })
    },
    { id: 'sep-edit', separator: true },
    {
      id: 'select-all',
      label: 'Select All',
      enabled: target.kind !== 'page',
      run: () => void selectAll(node)
    }
  )

  return entries
}
