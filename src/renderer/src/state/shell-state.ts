import { create } from 'zustand'
import { isSafeRemotePath } from '../../../shared/names.js'
import type { ShellActivity } from '../../../shared/shell-report.js'

/**
 * What is known about each live shell: where it is, and whether it is busy.
 *
 * Both answers are only ever *reported*, never worked out. A shell that says
 * nothing has an unknown directory and unknown activity, and everything that
 * shows a destination — the drop overlay, the confirmation panel, the Send to…
 * menu — says "unknown" in those words rather than filling the gap in with the
 * file panel's folder or the last place anyone looked.
 *
 * Two things do the reporting:
 *
 *   the shell   escape sequences in its own output (see lib/shell-report.ts),
 *               which is the only way a shell on a server can be asked
 *   the OS      for a shell on this Mac, whose process the main process can
 *               simply look at — no shell integration needed
 */
export interface ShellFacts {
  /** Absolute path, or null when nothing has said where this shell is. */
  cwd: string | null
  /** Who said so. Shown so "unknown" and "reported" are never confused. */
  cwdSource: 'shell' | 'os' | null
  activity: ShellActivity
}

export const UNKNOWN_SHELL: ShellFacts = { cwd: null, cwdSource: null, activity: 'unknown' }

interface ShellStateStore {
  shells: Record<string, ShellFacts>
  /** Record what a shell said about itself. */
  note: (sessionId: string, facts: Partial<ShellFacts>) => void
  /** Ask this Mac where a local shell is. Silent when it cannot be answered. */
  probe: (sessionId: string) => Promise<void>
  /** Ask about every session that might be answerable, before showing a target. */
  probeAll: (sessionIds: string[]) => Promise<void>
  forget: (sessionId: string) => void
}

export const useShellState = create<ShellStateStore>((set, get) => ({
  shells: {},

  note: (sessionId, facts) => {
    set((prev) => {
      const current = prev.shells[sessionId] ?? UNKNOWN_SHELL
      const next: ShellFacts = { ...current, ...facts }
      if (
        next.cwd === current.cwd &&
        next.cwdSource === current.cwdSource &&
        next.activity === current.activity
      ) {
        // Shells report their directory on every prompt; most reports say
        // exactly what the last one did, and re-rendering on each of them
        // would put a store write in the path of every keystroke's echo.
        return prev
      }
      return { shells: { ...prev.shells, [sessionId]: next } }
    })
  },

  probe: async (sessionId) => {
    const answer = await window.moterm.shell.sessionCwd(sessionId).catch(() => null)
    // A shell that has told us itself is the better source: it is the shell
    // speaking rather than the process it happens to be running.
    if (!answer || !isSafeRemotePath(answer)) return
    if (get().shells[sessionId]?.cwdSource === 'shell') return
    get().note(sessionId, { cwd: answer, cwdSource: 'os' })
  },

  probeAll: async (sessionIds) => {
    await Promise.all(sessionIds.map((id) => get().probe(id)))
  },

  forget: (sessionId) => {
    set((prev) => {
      if (!(sessionId in prev.shells)) return prev
      const shells = { ...prev.shells }
      delete shells[sessionId]
      return { shells }
    })
  }
}))

/** What is known about one shell, without subscribing to the whole store. */
export function shellFactsFor(sessionId: string): ShellFacts {
  return useShellState.getState().shells[sessionId] ?? UNKNOWN_SHELL
}
