import { create } from 'zustand'
import {
  DEFAULT_SFTP_WIDTH,
  DEFAULT_SIDEBAR_WIDTH,
  MAX_SFTP_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_SFTP_WIDTH,
  MIN_SIDEBAR_WIDTH,
  type LayoutPrefs
} from '../../../shared/types.js'

/**
 * Where the panels are and how the terminal area is carved up.
 *
 * A *tab* is not always one terminal: splitting puts a second shell beside the
 * first one inside the same tab. The tab is led by its first session, and the
 * split is recorded here rather than in the session store, because it is a
 * layout choice — the sessions themselves are ordinary shells on the connection.
 */

export type SplitDirection = 'row' | 'column'

/** Room the terminal area keeps however far a divider is dragged. */
export const MIN_WORKSPACE_WIDTH = 360

export interface PanelRoom {
  /** Width of the window the panels are sharing. */
  windowWidth: number
  /** Width the panel on the other side is taking, or 0 when it is closed. */
  otherPanelWidth: number
}

/**
 * Where a dragged divider is allowed to come to rest.
 *
 * A panel has its own comfortable range, but the window has the last word: the
 * outer maximum gives way to whatever is left after the other panel and the
 * terminal area have had their share, so dragging a divider can never squeeze
 * the terminals out of the window. On a window too narrow to satisfy everyone
 * the panel's minimum wins, and the terminal area scrolls instead.
 */
export function clampPanelWidth(
  width: number,
  limits: { min: number; max: number },
  room: PanelRoom
): number {
  const spare = room.windowWidth - room.otherPanelWidth - MIN_WORKSPACE_WIDTH
  const upper = Math.max(limits.min, Math.min(limits.max, spare))
  return Math.round(Math.min(Math.max(width, limits.min), upper))
}

/** The two dividers, and how far each may travel. */
export const PANEL_LIMITS = {
  sidebar: { min: MIN_SIDEBAR_WIDTH, max: MAX_SIDEBAR_WIDTH, default: DEFAULT_SIDEBAR_WIDTH },
  sftp: { min: MIN_SFTP_WIDTH, max: MAX_SFTP_WIDTH, default: DEFAULT_SFTP_WIDTH }
} as const

export type PanelName = keyof typeof PANEL_LIMITS

export interface SplitGroup {
  direction: SplitDirection
  /** Session ids in visual order; the first one leads the tab. */
  members: string[]
}

/** A tab's worth of panes, ready to render. */
export interface PaneGroup {
  leaderId: string
  direction: SplitDirection
  members: string[]
}

/** The tab a session is shown in — itself, unless it was split into another. */
export function leaderIdOf(splits: Record<string, SplitGroup>, sessionId: string): string {
  for (const [leaderId, group] of Object.entries(splits)) {
    if (group.members.includes(sessionId)) return leaderId
  }
  return sessionId
}

/**
 * Turns the live sessions plus the recorded splits into one group per tab.
 * Sessions that belong to somebody else's split get no tab of their own, and a
 * split member that has not arrived yet (or has gone) is simply left out.
 */
export function paneGroups(
  sessionIds: string[],
  splits: Record<string, SplitGroup>
): PaneGroup[] {
  const claimed = new Set<string>()
  for (const [leaderId, group] of Object.entries(splits)) {
    for (const id of group.members) if (id !== leaderId) claimed.add(id)
  }

  const groups: PaneGroup[] = []
  for (const id of sessionIds) {
    if (claimed.has(id)) continue
    const split = splits[id]
    const members = split ? split.members.filter((member) => sessionIds.includes(member)) : [id]
    groups.push({
      leaderId: id,
      direction: split?.direction ?? 'row',
      members: members.length > 0 ? members : [id]
    })
  }
  return groups
}

interface LayoutStore {
  /** The saved-sessions panel on the left. */
  sidebarOpen: boolean
  /** Every tab shown at once as a wall of live terminals. */
  overview: boolean
  splits: Record<string, SplitGroup>
  /** Panel widths in CSS pixels, as left by the last drag of a divider. */
  sidebarWidth: number
  sftpWidth: number

  toggleSidebar: () => void
  setSidebar: (open: boolean) => void
  /** Take the widths saved in preferences, held to the allowed range. */
  adoptWidths: (layout: LayoutPrefs) => void
  /** Move a divider. Returns the width actually taken, once clamped. */
  resizePanel: (panel: PanelName, width: number, room: PanelRoom) => number
  toggleOverview: () => void
  setOverview: (on: boolean) => void
  /** Put `newSessionId` beside `sourceId`, in the tab `sourceId` is shown in. */
  split: (sourceId: string, newSessionId: string, direction: SplitDirection) => void
  /** Drop closed sessions; a surviving pane takes over the tab. */
  forget: (sessionIds: string[]) => void
  leaderOf: (sessionId: string) => string
  membersOf: (sessionId: string) => string[]
}

export const useLayout = create<LayoutStore>((set, get) => ({
  sidebarOpen: true,
  overview: false,
  splits: {},
  sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
  sftpWidth: DEFAULT_SFTP_WIDTH,

  toggleSidebar: () => set((prev) => ({ sidebarOpen: !prev.sidebarOpen })),
  setSidebar: (open) => set({ sidebarOpen: open }),

  adoptWidths: (layout) =>
    set({
      sidebarWidth: Math.round(
        Math.min(Math.max(layout.sidebarWidth, MIN_SIDEBAR_WIDTH), MAX_SIDEBAR_WIDTH)
      ),
      sftpWidth: Math.round(Math.min(Math.max(layout.sftpWidth, MIN_SFTP_WIDTH), MAX_SFTP_WIDTH))
    }),

  resizePanel: (panel, width, room) => {
    const clamped = clampPanelWidth(width, PANEL_LIMITS[panel], room)
    set(panel === 'sidebar' ? { sidebarWidth: clamped } : { sftpWidth: clamped })
    return clamped
  },

  toggleOverview: () => set((prev) => ({ overview: !prev.overview })),
  setOverview: (on) => set({ overview: on }),

  split: (sourceId, newSessionId, direction) =>
    set((prev) => {
      const leaderId = leaderIdOf(prev.splits, sourceId)
      const existing = prev.splits[leaderId]
      const members = existing ? [...existing.members] : [leaderId]
      if (members.includes(newSessionId)) return { splits: prev.splits }
      const at = members.indexOf(sourceId)
      members.splice(at === -1 ? members.length : at + 1, 0, newSessionId)
      return { splits: { ...prev.splits, [leaderId]: { direction, members } } }
    }),

  forget: (sessionIds) =>
    set((prev) => {
      const gone = new Set(sessionIds)
      const next: Record<string, SplitGroup> = {}
      let changed = false

      for (const [leaderId, group] of Object.entries(prev.splits)) {
        const members = group.members.filter((id) => !gone.has(id))
        if (members.length === group.members.length) {
          next[leaderId] = group
          continue
        }
        changed = true
        // One pane left is not a split any more: it goes back to being a plain
        // tab, which it already is once nothing claims it.
        if (members.length < 2) continue
        next[members[0] as string] = { direction: group.direction, members }
      }

      return { splits: changed ? next : prev.splits }
    }),

  leaderOf: (sessionId) => leaderIdOf(get().splits, sessionId),

  membersOf: (sessionId) => {
    const leaderId = leaderIdOf(get().splits, sessionId)
    return get().splits[leaderId]?.members ?? [sessionId]
  }
}))
