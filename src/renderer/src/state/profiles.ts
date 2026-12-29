import { create } from 'zustand'
import type { NewServerProfile, ServerGroup, ServerProfile } from '../../../shared/types.js'

interface ProfilesState {
  profiles: ServerProfile[]
  groups: ServerGroup[]
  loaded: boolean
  /** Profile currently highlighted in the sidebar. */
  selectedId: string | null
  /** Profile open in the editor sheet; 'new' opens a blank form. */
  editing: ServerProfile | 'new' | null
  /** True while the New Group sheet is up. */
  groupPrompt: boolean
  /** The group whose deletion is waiting to be confirmed. */
  deletingGroupId: string | null
  filter: string

  init: () => Promise<void>
  select: (id: string | null) => void
  setFilter: (filter: string) => void
  openEditor: (target: ServerProfile | 'new') => void
  closeEditor: () => void
  openGroupPrompt: () => void
  closeGroupPrompt: () => void
  save: (input: NewServerProfile, secret: string | null, id?: string) => Promise<ServerProfile>
  remove: (id: string) => Promise<void>
  addGroup: (name: string) => Promise<ServerGroup>
  toggleGroup: (group: ServerGroup) => Promise<void>
  /** Keep a group above everything else in the sidebar, or stop doing so. */
  pinGroup: (id: string, pinned: boolean) => Promise<void>
  removeGroup: (id: string, withSessions: boolean) => Promise<void>
  /** Delete an empty group at once; ask first about one with sessions in it. */
  requestDeleteGroup: (id: string) => Promise<void>
  cancelDeleteGroup: () => void
}

export const useProfiles = create<ProfilesState>((set, get) => ({
  profiles: [],
  groups: [],
  loaded: false,
  selectedId: null,
  editing: null,
  groupPrompt: false,
  deletingGroupId: null,
  filter: '',

  init: async () => {
    const snapshot = await window.moterm.profiles.snapshot()
    set({ profiles: snapshot.profiles, groups: snapshot.groups, loaded: true })
    // Main pushes a fresh snapshot after every mutation.
    window.moterm.on.profiles((next) => set({ profiles: next.profiles, groups: next.groups }))
  },

  select: (id) => set({ selectedId: id }),
  setFilter: (filter) => set({ filter }),
  openEditor: (target) => set({ editing: target }),
  closeEditor: () => set({ editing: null }),
  openGroupPrompt: () => set({ groupPrompt: true }),
  closeGroupPrompt: () => set({ groupPrompt: false }),

  save: async (input, secret, id) => {
    const saved = id
      ? await window.moterm.profiles.update(id, input)
      : await window.moterm.profiles.create(input)

    if (secret !== null) {
      if (secret === '') await window.moterm.credentials.clear(saved.id)
      else await window.moterm.credentials.set(saved.id, secret)
    }
    set({ editing: null, selectedId: saved.id })
    return saved
  },

  remove: async (id) => {
    await window.moterm.profiles.remove(id)
    if (get().selectedId === id) set({ selectedId: null })
  },

  addGroup: async (name) => {
    const group = await window.moterm.profiles.createGroup(name)
    // Merge it straight away rather than waiting for the snapshot event, so a
    // caller can select the new group in the same tick it was created.
    set((prev) =>
      prev.groups.some((g) => g.id === group.id) ? prev : { groups: [...prev.groups, group] }
    )
    return group
  },

  toggleGroup: async (group) => {
    await window.moterm.profiles.updateGroup(group.id, { collapsed: !group.collapsed })
  },

  pinGroup: async (id, pinned) => {
    await window.moterm.profiles.updateGroup(id, { pinnedAt: pinned ? Date.now() : null })
  },

  removeGroup: async (id, withSessions) => {
    await window.moterm.profiles.removeGroup(id, withSessions)
    const { selectedId, profiles } = get()
    if (selectedId && !profiles.some((p) => p.id === selectedId)) set({ selectedId: null })
  },

  requestDeleteGroup: async (id) => {
    if (get().profiles.some((p) => p.groupId === id)) return set({ deletingGroupId: id })
    await get().removeGroup(id, false)
  },
  cancelDeleteGroup: () => set({ deletingGroupId: null })
}))

/** Case-insensitive match across the fields a user would search by. */
export function matchesFilter(profile: ServerProfile, filter: string): boolean {
  if (!filter.trim()) return true
  const needle = filter.trim().toLowerCase()
  return (
    profile.name.toLowerCase().includes(needle) ||
    profile.host.toLowerCase().includes(needle) ||
    profile.username.toLowerCase().includes(needle)
  )
}
