import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { app } from 'electron'
import type {
  NewServerProfile,
  ProfileStoreSnapshot,
  ServerGroup,
  ServerProfile
} from '../../shared/types.js'
import { readJsonFile, writeJsonFile } from './json-file.js'

interface PersistedProfile extends Omit<ServerProfile, 'hasStoredSecret'> {}

interface PersistedShape {
  version: 1
  profiles: PersistedProfile[]
  groups: ServerGroup[]
}

const EMPTY: PersistedShape = { version: 1, profiles: [], groups: [] }

type SnapshotListener = (snapshot: ProfileStoreSnapshot) => void

/**
 * Saved sessions and their groups.
 *
 * Deliberately holds no secrets — `hasStoredSecret` is derived from the
 * credential vault when a snapshot is produced, so the two can never drift.
 */
export class ProfileStore {
  private readonly file: string
  private data: PersistedShape = structuredClone(EMPTY)
  private readonly listeners = new Set<SnapshotListener>()
  private secretIds: Set<string> = new Set()

  constructor(userDataPath = app.getPath('userData')) {
    this.file = join(userDataPath, 'profiles.json')
  }

  async load(): Promise<void> {
    const loaded = await readJsonFile<PersistedShape>(this.file, structuredClone(EMPTY))
    this.data = {
      version: 1,
      profiles: Array.isArray(loaded.profiles) ? loaded.profiles : [],
      groups: Array.isArray(loaded.groups) ? loaded.groups : []
    }
  }

  /** Kept in sync by the owner whenever the vault changes. */
  setSecretIds(ids: Set<string>): void {
    this.secretIds = ids
    this.emit()
  }

  onChange(listener: SnapshotListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  snapshot(): ProfileStoreSnapshot {
    return {
      profiles: this.data.profiles.map((p) => ({
        ...p,
        hasStoredSecret: this.secretIds.has(p.id)
      })),
      groups: [...this.data.groups].sort(byPinThenOrder)
    }
  }

  find(id: string): ServerProfile | undefined {
    const p = this.data.profiles.find((candidate) => candidate.id === id)
    return p ? { ...p, hasStoredSecret: this.secretIds.has(p.id) } : undefined
  }

  async create(input: NewServerProfile): Promise<ServerProfile> {
    const now = new Date().toISOString()
    const profile: PersistedProfile = {
      ...normalise(input),
      id: randomUUID(),
      createdAt: now,
      updatedAt: now
    }
    this.data.profiles.push(profile)
    await this.persist()
    return { ...profile, hasStoredSecret: false }
  }

  async update(id: string, patch: Partial<NewServerProfile>): Promise<ServerProfile> {
    const index = this.data.profiles.findIndex((p) => p.id === id)
    const existing = this.data.profiles[index]
    if (index === -1 || !existing) throw new Error(`No profile with id ${id}`)

    const merged: PersistedProfile = {
      ...existing,
      ...normalise({ ...toInput(existing), ...patch }),
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString()
    }
    this.data.profiles[index] = merged
    await this.persist()
    return { ...merged, hasStoredSecret: this.secretIds.has(id) }
  }

  async remove(id: string): Promise<void> {
    this.data.profiles = this.data.profiles.filter((p) => p.id !== id)
    await this.persist()
  }

  async createGroup(name: string): Promise<ServerGroup> {
    const group: ServerGroup = {
      id: randomUUID(),
      name: name.trim() || 'New Group',
      collapsed: false,
      order: this.data.groups.length
    }
    this.data.groups.push(group)
    await this.persist()
    return group
  }

  async updateGroup(id: string, patch: Partial<Omit<ServerGroup, 'id'>>): Promise<ServerGroup> {
    const index = this.data.groups.findIndex((g) => g.id === id)
    const existing = this.data.groups[index]
    if (index === -1 || !existing) throw new Error(`No group with id ${id}`)
    const merged: ServerGroup = { ...existing, ...patch, id: existing.id }
    this.data.groups[index] = merged
    await this.persist()
    return merged
  }

  /**
   * Remove a group together with every session in it, in one write.
   * Returns the ids that went, so their stored passwords can go too.
   */
  async removeGroupAndProfiles(id: string): Promise<string[]> {
    const removed = this.data.profiles.filter((p) => p.groupId === id).map((p) => p.id)
    this.data.groups = this.data.groups.filter((g) => g.id !== id)
    this.data.profiles = this.data.profiles.filter((p) => p.groupId !== id)
    await this.persist()
    return removed
  }

  /** Removing a group ungroups its profiles rather than deleting them. */
  async removeGroup(id: string): Promise<void> {
    this.data.groups = this.data.groups.filter((g) => g.id !== id)
    this.data.profiles = this.data.profiles.map((p) =>
      p.groupId === id ? { ...p, groupId: null } : p
    )
    await this.persist()
  }

  private async persist(): Promise<void> {
    await writeJsonFile(this.file, this.data)
    this.emit()
  }

  private emit(): void {
    const snapshot = this.snapshot()
    for (const listener of this.listeners) listener(snapshot)
  }
}

/** Pinned groups first, the latest pin on top; the rest in their own order. */
function byPinThenOrder(a: ServerGroup, b: ServerGroup): number {
  return (b.pinnedAt ?? 0) - (a.pinnedAt ?? 0) || a.order - b.order
}

function toInput(profile: PersistedProfile): NewServerProfile {
  const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = profile
  return rest
}

/** Clamp and tidy user-supplied values so bad input can't reach the SSH layer. */
function normalise(input: NewServerProfile): NewServerProfile {
  const port = Number.isFinite(input.port) ? Math.trunc(input.port) : 22
  const profile: NewServerProfile = {
    name: input.name.trim() || input.host.trim() || 'Untitled',
    host: input.host.trim(),
    port: port >= 1 && port <= 65535 ? port : 22,
    username: input.username.trim(),
    auth: input.auth,
    groupId: input.groupId ?? null
  }
  if (input.privateKeyPath?.trim()) profile.privateKeyPath = input.privateKeyPath.trim()
  if (input.initialCommand?.trim()) profile.initialCommand = input.initialCommand.trim()
  if (input.color?.trim()) profile.color = input.color.trim()
  return profile
}
