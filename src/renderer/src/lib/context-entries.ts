/**
 * What the right-click menu offers, decided from what was right-clicked.
 *
 * Copy and Paste are always there so the menu never changes shape under the
 * pointer; what varies is whether they are enabled and whether the thing under
 * the pointer has a name of its own worth copying — a remote path, a tab title
 * — which it says by carrying `data-copy-text`.
 *
 * An element that is a *file* says so with `data-file-path`, and gets a
 * "Send … to" submenu on top of that. The file panel's rows carry it; anything
 * else that comes to know it is showing a real file can carry it too, and needs
 * to change nothing here to be offered the same menu.
 */

import { displayName } from '../../../shared/names.js'
import { basename } from '../../../shared/names.js'
import { sourceFromPaths, sendMenuSections, sendToChoice } from './send-files.js'
import { sendMenuTitle } from './send-targets.js'
import { sessionIdAt } from './terminal-registry.js'
import { useSftp } from '../state/sftp.js'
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
import { demoBlockedReason, useDemo } from '../state/demo.js'
import { useProfiles } from '../state/profiles.js'

/**
 * The file that was right-clicked, if one was, and everything it is selected
 * alongside.
 *
 * A right-click inside a selection acts on the whole selection — the way it does
 * everywhere else — so several files chosen together are sent together, in one
 * action, after one question.
 */
function fileUnderPointer(node: EventTarget | null): {
  connectionId: string
  paths: string[]
  names: string[]
  sessionId: string | null
} | null {
  const element = node instanceof Element ? node : null
  const row = element?.closest<HTMLElement>('[data-file-path]')
  const path = row?.dataset['filePath']
  const connectionId = row?.dataset['fileConnection']
  if (!path || !connectionId) return null

  const sftp = useSftp.getState()
  const selection =
    sftp.connectionId === connectionId && sftp.selected.includes(path) && sftp.selected.length > 1
      ? sftp.selected
      : [path]

  return {
    connectionId,
    paths: selection,
    // The names came from a directory listing on a machine that is not this
    // one, so they are checked before they are put in a menu.
    names: selection.map((entry) => displayName(basename(entry))),
    sessionId: row?.dataset['fileSession'] ?? null
  }
}

/**
 * The "Send … to" submenu, built from scratch every single time.
 *
 * Every open terminal is here, grouped by the machine it is on and named with
 * the folder it is sitting in; then this Mac; then the saved sessions that are
 * not connected, which are connected to on demand. A terminal that cannot take
 * the files is greyed with the reason rather than left out, so a target that is
 * missing is missing because it does not exist — not because MOTERM decided
 * quietly that it would not do.
 */
async function sendSubmenu(
  file: NonNullable<ReturnType<typeof fileUnderPointer>>
): Promise<MenuEntry> {
  const sections = await sendMenuSections(file.sessionId)
  const entries: MenuEntry[] = []

  for (const section of sections) {
    entries.push({ id: `head:${section.id}`, heading: section.heading })
    for (const item of section.items) {
      entries.push({
        id: item.id,
        label: item.label,
        enabled: item.enabled,
        detail: item.reason ?? item.detail,
        run: () => {
          void sendToChoice(
            sourceFromPaths(file.connectionId, file.paths, { sessionId: file.sessionId }),
            item.choice
          )
        }
      })
    }
  }

  entries.push({ id: 'send-sep', separator: true })
  entries.push({
    id: 'send-cancel',
    label: 'Cancel',
    enabled: true,
    // Closing the menu is the whole action: nothing has been started.
    run: () => {}
  })

  return {
    id: 'send-to',
    label: sendMenuTitle(file.names),
    enabled: true,
    entries
  }
}

/** An element that offers its own text to the menu, or the nearest one above it. */
function copySource(node: EventTarget | null): HTMLElement | null {
  const element = node instanceof Element ? node : null
  return element?.closest<HTMLElement>('[data-copy-text]') ?? null
}

/** Pin, unpin and delete, when it was a group's heading that was clicked. */
function groupEntries(node: EventTarget | null): MenuEntry[] {
  const element = node instanceof Element ? node : null
  const id = element?.closest<HTMLElement>('[data-group-id]')?.dataset['groupId']
  const group = useProfiles.getState().groups.find((g) => g.id === id)
  if (!group) return []

  const { pinGroup, requestDeleteGroup } = useProfiles.getState()
  const pinned = Boolean(group.pinnedAt)
  return [
    {
      id: 'group-pin',
      label: 'Pin This Group to the Top',
      enabled: !pinned,
      run: () => void pinGroup(group.id, true)
    },
    {
      id: 'group-unpin',
      label: 'Unpin from the Top',
      enabled: pinned,
      run: () => void pinGroup(group.id, false)
    },
    { id: 'sep-group-pin', separator: true },
    {
      id: 'group-delete',
      label: 'Delete Group',
      enabled: true,
      run: () => void requestDeleteGroup(group.id)
    },
    { id: 'sep-group', separator: true }
  ]
}

/** Start and stop a demo, over a terminal or over the tab that stands for it. */
function demoEntries(node: EventTarget | null): MenuEntry[] {
  const element = node instanceof Element ? node : null
  const sessionId =
    sessionIdAt(node) ??
    element?.closest<HTMLElement>('[data-drop-session]')?.dataset['dropSession']
  if (!sessionId) return []

  const { running, startFromFile, stop } = useDemo.getState()
  const blocked = demoBlockedReason(sessionId)
  return [
    { id: 'sep-demo', separator: true },
    {
      id: 'demo-start',
      label: 'Start Demo',
      enabled: blocked === null,
      ...(blocked && !running ? { detail: blocked } : {}),
      run: () => void startFromFile(sessionId)
    },
    {
      id: 'demo-stop',
      label: 'Stop Demo',
      enabled: running !== null,
      ...(running ? { detail: `Statement ${running.current} of ${running.total}` } : {}),
      run: stop
    }
  ]
}

export async function buildContextEntries(node: EventTarget | null): Promise<MenuEntry[]> {
  const target = resolveEditTarget(node)
  const selection = selectionTextOf(target)
  const clipboard = await readClipboard()

  const writable =
    target.kind === 'field' && !target.element.readOnly && !target.element.disabled
  const canPaste = clipboard.length > 0 && (target.kind === 'terminal' || writable)

  const entries: MenuEntry[] = []

  entries.push(...groupEntries(node))

  const file = fileUnderPointer(node)
  if (file) {
    entries.push(await sendSubmenu(file))
    entries.push({ id: 'sep-send', separator: true })
  }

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
    },
    ...demoEntries(node)
  )

  return entries
}
