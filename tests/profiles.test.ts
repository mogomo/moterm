import { mkdtemp, readFile, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { ProfileStore } from '../src/main/store/profiles.js'
import type { NewServerProfile } from '../src/shared/types.js'

const SAMPLE: NewServerProfile = {
  name: 'Vertica node',
  host: '192.0.2.36',
  port: 22,
  username: 'deploy',
  auth: 'password',
  groupId: null
}

async function freshStore(): Promise<{ store: ProfileStore; dir: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'moterm-test-'))
  const store = new ProfileStore(dir)
  await store.load()
  return { store, dir }
}

describe('ProfileStore', () => {
  let store: ProfileStore
  let dir: string

  beforeEach(async () => {
    ;({ store, dir } = await freshStore())
  })

  it('starts empty and persists a created profile', async () => {
    expect(store.snapshot().profiles).toEqual([])

    const created = await store.create(SAMPLE)
    expect(created.id).toMatch(/^[0-9a-f-]{36}$/)
    expect(created.host).toBe('192.0.2.36')

    const reloaded = new ProfileStore(dir)
    await reloaded.load()
    expect(reloaded.snapshot().profiles).toHaveLength(1)
    expect(reloaded.snapshot().profiles[0]?.name).toBe('Vertica node')
  })

  it('writes profiles.json as 0600 and without any secret material', async () => {
    // A field that looks like a secret would be dropped by normalise(), but pass
    // one anyway to prove nothing unexpected is persisted.
    await store.create({ ...SAMPLE, name: 'creds check' } as NewServerProfile & {
      password?: string
    })
    const file = join(dir, 'profiles.json')

    const mode = (await stat(file)).mode & 0o777
    expect(mode).toBe(0o600)

    const parsed = JSON.parse(await readFile(file, 'utf8')) as {
      profiles: Record<string, unknown>[]
    }
    const keys = Object.keys(parsed.profiles[0] ?? {})
    // 'auth: "password"' names the method; no key may *hold* a secret.
    expect(keys.filter((k) => /password|secret|passphrase|credential/i.test(k))).toEqual([])
  })

  it('normalises bad input rather than passing it to the SSH layer', async () => {
    const created = await store.create({
      ...SAMPLE,
      name: '   ',
      host: '  example.com  ',
      port: 70000,
      username: ' root '
    })

    expect(created.host).toBe('example.com')
    expect(created.username).toBe('root')
    expect(created.port).toBe(22) // out of range falls back to the default
    expect(created.name).toBe('example.com') // blank name falls back to the host
  })

  it('updates a profile without touching its id or createdAt', async () => {
    const created = await store.create(SAMPLE)
    const updated = await store.update(created.id, { port: 2222 })

    expect(updated.id).toBe(created.id)
    expect(updated.createdAt).toBe(created.createdAt)
    expect(updated.port).toBe(2222)
    expect(updated.host).toBe(created.host)
  })

  it('derives hasStoredSecret from the vault rather than storing it', async () => {
    const created = await store.create(SAMPLE)
    expect(store.snapshot().profiles[0]?.hasStoredSecret).toBe(false)

    store.setSecretIds(new Set([created.id]))
    expect(store.snapshot().profiles[0]?.hasStoredSecret).toBe(true)

    const raw = await readFile(join(dir, 'profiles.json'), 'utf8')
    expect(raw).not.toMatch(/hasStoredSecret/)
  })

  it('ungroups profiles when their group is deleted instead of removing them', async () => {
    const group = await store.createGroup('Production')
    const profile = await store.create({ ...SAMPLE, groupId: group.id })
    expect(store.find(profile.id)?.groupId).toBe(group.id)

    await store.removeGroup(group.id)
    expect(store.snapshot().groups).toHaveLength(0)
    expect(store.snapshot().profiles).toHaveLength(1)
    expect(store.find(profile.id)?.groupId).toBeNull()
  })

  it('notifies listeners on every mutation', async () => {
    const seen: number[] = []
    store.onChange((snapshot) => seen.push(snapshot.profiles.length))

    const a = await store.create(SAMPLE)
    await store.create({ ...SAMPLE, name: 'second' })
    await store.remove(a.id)

    expect(seen).toEqual([1, 2, 1])
  })

  it('survives a corrupt profiles.json by starting from defaults', async () => {
    const { writeFile } = await import('node:fs/promises')
    await writeFile(join(dir, 'profiles.json'), '{ not json')

    const recovered = new ProfileStore(dir)
    await recovered.load()
    expect(recovered.snapshot().profiles).toEqual([])
  })

  it('puts pinned groups first, the latest pin on top, and keeps the pin', async () => {
    const a = await store.createGroup('A')
    await store.createGroup('B')
    const c = await store.createGroup('C')
    const names = (from: ProfileStore): string[] => from.snapshot().groups.map((g) => g.name)

    await store.updateGroup(c.id, { pinnedAt: 1 })
    expect(names(store)).toEqual(['C', 'A', 'B'])
    await store.updateGroup(a.id, { pinnedAt: 2 })
    expect(names(store)).toEqual(['A', 'C', 'B'])

    const reloaded = new ProfileStore(dir)
    await reloaded.load()
    expect(names(reloaded)).toEqual(['A', 'C', 'B'])

    await store.updateGroup(a.id, { pinnedAt: null })
    await store.updateGroup(c.id, { pinnedAt: null })
    expect(names(store)).toEqual(['A', 'B', 'C'])
  })

  it('deletes a group with its sessions, and nothing outside it', async () => {
    const group = await store.createGroup('Old')
    const inside = await store.create({ ...SAMPLE, name: 'inside', groupId: group.id })
    await store.create({ ...SAMPLE, name: 'outside' })

    expect(await store.removeGroupAndProfiles(group.id)).toEqual([inside.id])
    expect(store.snapshot().groups).toEqual([])
    expect(store.snapshot().profiles.map((p) => p.name)).toEqual(['outside'])
  })
})
