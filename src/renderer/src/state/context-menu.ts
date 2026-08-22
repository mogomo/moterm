import { create } from 'zustand'

/** One line of the right-click menu; a separator carries no action. */
export interface MenuAction {
  id: string
  label: string
  enabled: boolean
  run: () => void
}

export interface MenuSeparator {
  id: string
  separator: true
}

export type MenuEntry = MenuAction | MenuSeparator

export function isSeparator(entry: MenuEntry): entry is MenuSeparator {
  return 'separator' in entry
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
