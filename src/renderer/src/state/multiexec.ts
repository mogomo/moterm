import { create } from 'zustand'
import { stringToBase64 } from '../lib/terminal-bus.js'

/** One line in the Multi-Exec console: a broadcast, or a note about state. */
export interface BroadcastLine {
  id: number
  kind: 'sent' | 'info'
  text: string
  /** Titles the command was delivered to; empty for notes. */
  targets: string[]
  /** How many sessions it went to — the truth even when no titles were given. */
  count: number
  at: string
}

/**
 * The sessions that actually receive input: the chosen ones, minus every
 * opt-out.
 *
 * Exclusion is applied here and nowhere else. Keeping the opt-out separate from
 * the choice is what lets the tick be *lifted*: the chosen set still remembers
 * the session, so clearing the box puts it straight back into the broadcast
 * instead of leaving it stranded outside a set it was deleted from.
 */
export function activeTargetsOf(targets: string[], excluded: string[]): string[] {
  return targets.filter((id) => !excluded.includes(id))
}

interface MultiExecStore {
  enabled: boolean
  /**
   * Sessions chosen to receive the broadcast. An excluded session stays on this
   * list — see `activeTargetsOf` — so that lifting its opt-out restores it.
   */
  targets: string[]
  /**
   * Sessions the user has opted out of broadcasts, by session id. An excluded
   * session can never reach the target set the main process is given, however
   * it was chosen — including by "arm with everything selected".
   */
  excluded: string[]
  /** Commands sent through the broadcast bar, newest last. */
  history: string[]
  /** Transcript shown in the Multi-Exec pane. */
  log: BroadcastLine[]
  /** True when the Multi-Exec pane, rather than a terminal, is in front. */
  paneFocused: boolean

  toggle: (availableSessionIds: string[]) => Promise<void>
  disable: () => Promise<void>
  setTargets: (targets: string[]) => Promise<void>
  toggleTarget: (sessionId: string) => Promise<void>
  /** Opt a session in or out of every broadcast, with immediate effect. */
  setExcluded: (sessionId: string, excluded: boolean) => Promise<void>
  isExcluded: (sessionId: string) => boolean
  /** The chosen sessions minus every opt-out: who input is really going to. */
  activeTargets: () => string[]
  /** Raw keystrokes from a focused terminal. */
  sendKeys: (data: string) => Promise<void>
  /** A whole command line from the broadcast bar. */
  sendCommand: (command: string, targetTitles?: string[]) => Promise<void>
  isTarget: (sessionId: string) => boolean
  /** Bring the Multi-Exec pane forward, or step back to the terminals. */
  focusPane: (focused: boolean) => void
  prune: (liveSessionIds: string[]) => void
  clearLog: () => void
}

let lineId = 0

/** Build a console line; `at` is stamped here so callers stay declarative. */
function line(
  kind: BroadcastLine['kind'],
  text: string,
  targets: string[] = [],
  count = targets.length
): BroadcastLine {
  return {
    id: (lineId += 1),
    kind,
    text,
    targets,
    count,
    at: new Date().toLocaleTimeString([], { hour12: false })
  }
}

/** The console keeps a bounded transcript, like a terminal's scrollback. */
function append(log: BroadcastLine[], entry: BroadcastLine): BroadcastLine[] {
  return [...log, entry].slice(-500)
}

export const useMultiExec = create<MultiExecStore>((set, get) => {
  /**
   * The one place the main process is told who to broadcast to. Every route
   * goes through here, so the opt-out cannot be forgotten on any of them.
   */
  const publish = async (enabled: boolean, targets: string[], excluded: string[]): Promise<void> => {
    await window.moterm.multiExec.set({ enabled, targets: activeTargetsOf(targets, excluded) })
  }

  return {
    enabled: false,
    targets: [],
    excluded: [],
    history: [],
    log: [],
    paneFocused: false,

    toggle: async (availableSessionIds) => {
      const { enabled, targets, excluded } = get()
      if (enabled) return get().disable()

      // Arming with nothing chosen targets every open session — the useful
      // default. Sessions that have gone away drop out of an older choice.
      const chosen =
        targets.length > 0
          ? targets.filter((id) => availableSessionIds.includes(id))
          : availableSessionIds
      const live = activeTargetsOf(chosen, excluded)

      set((prev) => ({
        enabled: true,
        targets: chosen,
        // Arming brings the console forward, the way opening a tab does.
        paneFocused: true,
        log: append(
          prev.log,
          line(
            'info',
            `Armed — ${live.length} ${live.length === 1 ? 'session' : 'sessions'} will receive input.`
          )
        )
      }))
      await publish(true, chosen, excluded)
    },

    disable: async () => {
      set((prev) => ({
        enabled: false,
        paneFocused: false,
        log: append(prev.log, line('info', 'Disarmed.'))
      }))
      await publish(false, get().targets, get().excluded)
    },

    setTargets: async (targets) => {
      set({ targets })
      await publish(get().enabled, targets, get().excluded)
    },

    toggleTarget: async (sessionId) => {
      // The picker cannot choose an opted-out session; the tick in its own pane
      // is what governs that.
      if (get().excluded.includes(sessionId)) return
      const targets = get().targets.includes(sessionId)
        ? get().targets.filter((id) => id !== sessionId)
        : [...get().targets, sessionId]
      await get().setTargets(targets)
    },

    setExcluded: async (sessionId, excluded) => {
      const next = excluded
        ? [...new Set([...get().excluded, sessionId])]
        : get().excluded.filter((id) => id !== sessionId)
      set({ excluded: next })

      // The chosen set is deliberately left alone — the tick is an opt-out, not
      // a choice. That is what makes it reversible: the session is still chosen
      // while it is excluded, so clearing the box returns it to the broadcast at
      // once, and an empty choice still means "everything".
      await publish(get().enabled, get().targets, next)
    },

    isExcluded: (sessionId) => get().excluded.includes(sessionId),

    activeTargets: () => activeTargetsOf(get().targets, get().excluded),

    sendKeys: async (data) => {
      if (!get().enabled) return
      await window.moterm.multiExec.broadcast(stringToBase64(data))
    },

    sendCommand: async (command, targetTitles = []) => {
      const live = get().activeTargets()
      if (!get().enabled || live.length === 0) return
      await window.moterm.multiExec.broadcast(stringToBase64(`${command}\n`))
      set((prev) => ({
        history: [...prev.history.filter((entry) => entry !== command), command].slice(-100),
        log: append(prev.log, line('sent', command, targetTitles, live.length))
      }))
    },

    isTarget: (sessionId) =>
      get().enabled && get().targets.includes(sessionId) && !get().excluded.includes(sessionId),

    focusPane: (focused) => set({ paneFocused: focused }),

    prune: (liveSessionIds) => {
      const excluded = get().excluded.filter((id) => liveSessionIds.includes(id))
      if (excluded.length !== get().excluded.length) set({ excluded })

      const targets = get().targets.filter((id) => liveSessionIds.includes(id))
      if (targets.length === get().targets.length) return
      const enabled = activeTargetsOf(targets, excluded).length > 0 && get().enabled
      set({ targets, enabled, paneFocused: enabled && get().paneFocused })
      void publish(enabled, targets, excluded)
    },

    clearLog: () => set({ log: [] })
  }
})
