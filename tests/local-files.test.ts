import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { LocalFileService } from '../src/main/local/files.js'

/**
 * The file panel does not know whether it is looking at a server or at this
 * Mac — it was written once, against the shape SFTP answers in, and the local
 * service has to answer in exactly that shape or the panel quietly misreads it.
 */
describe('browsing this Mac', () => {
  const files = new LocalFileService()
  let root = ''

  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'moterm-localfiles-'))
    await mkdir(join(root, 'beta'))
    await mkdir(join(root, 'Alpha'))
    await writeFile(join(root, 'notes.txt'), 'hello')
    await writeFile(join(root, 'zebra.log'), 'x'.repeat(100))
    await symlink(join(root, 'Alpha'), join(root, 'to-alpha'))
    await symlink(join(root, 'nowhere'), join(root, 'broken'))
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('answers with the resolved folder and its contents together', async () => {
    const listing = await files.listDir(root)
    // The same one-call shape the SFTP side answers with, so the panel costs
    // one round trip there and one call here.
    expect(listing.path).toBe(await files.realpath(root))
    expect(listing.entries.map((e) => e.name).sort()).toEqual([
      'Alpha',
      'beta',
      'broken',
      'notes.txt',
      'to-alpha',
      'zebra.log'
    ])
  })

  it('puts folders first and ignores case, as the server listing does', async () => {
    const names = (await files.listDir(root)).entries.map((e) => e.name)
    // Alpha and beta are folders; the symlink to a folder is not one itself.
    expect(names.slice(0, 2)).toEqual(['Alpha', 'beta'])
  })

  it('reports a symlink as itself, and says when it points at a folder', async () => {
    const entries = (await files.listDir(root)).entries
    const link = entries.find((e) => e.name === 'to-alpha')
    expect(link?.kind).toBe('symlink')
    expect(link?.linkTarget).toBe('directory')

    // A link with nothing on the end of it is still a link, not an error.
    const broken = entries.find((e) => e.name === 'broken')
    expect(broken?.kind).toBe('symlink')
    expect(broken?.linkTarget).toBeUndefined()
  })

  it('carries the size, the mode and a modified time the panel can format', async () => {
    const file = (await files.listDir(root)).entries.find((e) => e.name === 'zebra.log')
    expect(file?.kind).toBe('file')
    expect(file?.size).toBe(100)
    expect(file?.mode).toBeGreaterThan(0)
    // Milliseconds since the epoch, like the SFTP side — not seconds.
    expect(file?.modifiedAt).toBeGreaterThan(1_000_000_000_000)
  })

  it('resolves the shorthands a shell would', async () => {
    expect(await files.realpath('~')).toBe(await files.realpath(homedir()))
    expect(await files.realpath('')).toBe(await files.realpath(homedir()))
    expect(await files.realpath('.')).toBe(await files.realpath(homedir()))
  })

  it('still spells out a path that does not exist yet', async () => {
    // Creating a folder asks for its path before anything is there.
    const missing = join(root, 'not-yet')
    expect(await files.realpath(missing)).toBe(missing)
  })

  it('creates, renames and deletes', async () => {
    const made = join(root, 'made')
    await files.mkdir(made)
    expect(await files.isDirectory(made)).toBe(true)

    const moved = join(root, 'moved')
    await files.rename(made, moved)
    expect(await files.exists(made)).toBe(false)
    expect(await files.isDirectory(moved)).toBe(true)

    await files.remove(moved, false)
    expect(await files.exists(moved)).toBe(false)
  })

  it('deletes a symlink as the link it is, never what it points at', async () => {
    const target = join(root, 'precious')
    await mkdir(target)
    await writeFile(join(target, 'keep.txt'), 'do not lose me')

    const link = join(root, 'link-to-precious')
    await symlink(target, link)

    // The panel always deletes recursively, so this is the dangerous case: a
    // link followed here would empty a folder somewhere else entirely.
    await files.remove(link, true)

    expect(await files.exists(link)).toBe(false)
    expect(await files.exists(join(target, 'keep.txt'))).toBe(true)
    await files.remove(target, true)
  })

  it('refuses to delete a folder with things in it unless told to recurse', async () => {
    const full = join(root, 'full')
    await mkdir(full)
    await writeFile(join(full, 'child.txt'), 'x')

    // These are the user's own files and there is no waste basket behind this,
    // so an unqualified delete must not take a tree with it.
    await expect(files.remove(full, false)).rejects.toThrow()
    expect(await files.exists(full)).toBe(true)

    await files.remove(full, true)
    expect(await files.exists(full)).toBe(false)
  })
})
