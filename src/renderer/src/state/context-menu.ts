import { create } from 'zustand'

/** One line of the right-click menu; a separator carries no action. */
export interface MenuAction {
  id: string
  label: string
  enabled: boolean
  /**
   * The second line. On an enabled item it says where the action would land;
   * on a disabled one it says why it cannot be taken — which is why an item
   * that cannot be used is shown greyed rather than left out.
   */
  detail?: string
  run: () => void
}

/**
 * A line that opens a menu of its own.
 *
 * Its contents are built at the moment the menu is opened and thrown away with
 * it. Nothing is cached: between one right-click and the next a tab can close
 * and a connection can drop, and a submenu offering last time's answer would be
 * offering to put a file somewhere that no longer exists.
 */
export interface MenuSubmenu {
  id: string
  label: string
  enabled: boolean
  entries: MenuEntry[]
}

/** A name over a run of items — a host, say, over its terminals. */
export interface MenuHeading {
  id: string
  heading: string
}

export interface MenuSeparator {
  id: string
  separator: true
}

export type MenuEntry = MenuAction | MenuSubmenu | MenuHeading | MenuSeparator

export function isSeparator(entry: MenuEntry): entry is MenuSeparator {
  return 'separator' in entry
}

export function isHeading(entry: MenuEntry): entry is MenuHeading {
  return 'heading' in entry
}

export function isSubmenu(entry: MenuEntry): entry is MenuSubmenu {
  return 'entries' in entry
}

interface ContextMenuStore {
  open: boolean
  x: number
  y: number
  entries: MenuEntry[]
  show: (x: number, y: number, entries: MenuEntry[]) => void
  close: () => void
}

export const useContextMenu = create<ContextMenuStore>((set) => ({
  open: false,
  x: 0,
  y: 0,
  entries: [],
  show: (x, y, entries) => set({ open: true, x, y, entries }),
  close: () => set({ open: false, entries: [] })
}))
