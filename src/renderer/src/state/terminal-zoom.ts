import { create } from 'zustand'
import { MAX_FONT_SIZE, MIN_FONT_SIZE } from '../../../shared/types.js'

/**
 * Per-terminal text size.
 *
 * ⌘+/⌘− move the app-wide preference; ⌃-scroll inside one terminal overrides it
 * for that terminal only. An override sticks until it is reset (⌘0, or the
 * badge in the terminal's footer), so a tab you have zoomed in on stays zoomed
 * when the global size changes.
 */
interface TerminalZoomStore {
  /** Session id -> font size. Absent means "follow the preference". */
  sizes: Record<string, number>
  /** Step a terminal's size, starting from `base` if it has no override yet. */
  nudge: (sessionId: string, base: number, steps: number) => void
  reset: (sessionId: string) => void
  /** Drop every override — used by Actual Size. */
  clear: () => void
}

const clamp = (size: number): number => Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, size))

export const useTerminalZoom = create<TerminalZoomStore>((set, get) => ({
  sizes: {},

  nudge: (sessionId, base, steps) => {
    const current = get().sizes[sessionId] ?? base
    const next = clamp(current + steps)
    if (next === current) return
    set((prev) => ({ sizes: { ...prev.sizes, [sessionId]: next } }))
  },

  reset: (sessionId) =>
    set((prev) => {
      if (prev.sizes[sessionId] === undefined) return prev
      const { [sessionId]: _dropped, ...rest } = prev.sizes
      return { sizes: rest }
    }),

  clear: () => set({ sizes: {} })
}))
