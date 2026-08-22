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
  removeGroup: (id: string) => Promise<void>
}

export const useProfiles = create<ProfilesState>((set, get) => ({
  profiles: [],
  groups: [],
  loaded: false,
  selectedId: null,
  editing: null,
  groupPrompt: false,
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

  removeGroup: async (id) => {
    await window.moterm.profiles.removeGroup(id)
  }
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
