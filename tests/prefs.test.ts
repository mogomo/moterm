import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { PrefsStore } from '../src/main/store/prefs.js'
import { DEFAULT_PREFS, type AppPrefs } from '../src/shared/types.js'

/**
 * Preferences have to survive a restart, and "Don't ask again" is the one that
 * proves it: it is ticked inside a panel that is about to close, in the middle
 * of a drag, and if it did not stick the panel would be back the very next
 * time — which is the same as the checkbox doing nothing.
 *
 * A fresh store reading the same folder is exactly what a restart is.
 */

let userData: string

async function freshStore(): Promise<PrefsStore> {
  const store = new PrefsStore(userData)
  await store.load()
  return store
}

async function restart(): Promise<AppPrefs> {
  return (await freshStore()).get()
}

beforeEach(async () => {
  userData = await mkdtemp(join(tmpdir(), 'moterm-prefs-'))
})

describe('confirming file drops', () => {
  it('is on before anyone has said otherwise', async () => {
    expect(DEFAULT_PREFS.confirmFileDrops).toBe(true)
    expect((await restart()).confirmFileDrops).toBe(true)
  })

  it('stays off across a restart once it has been turned off', async () => {
    const store = await freshStore()
    await store.set({ ...store.get(), confirmFileDrops: false })

    expect((await restart()).confirmFileDrops).toBe(false)
  })

  it('comes back on across a restart when it is turned back on', async () => {
    const first = await freshStore()
    await first.set({ ...first.get(), confirmFileDrops: false })

    const second = await freshStore()
    await second.set({ ...second.get(), confirmFileDrops: true })

    expect((await restart()).confirmFileDrops).toBe(true)
  })

  it('is written to disk, not just held in memory', async () => {
    const store = await freshStore()
    await store.set({ ...store.get(), confirmFileDrops: false })

    const onDisk = JSON.parse(await readFile(join(userData, 'prefs.json'), 'utf8')) as AppPrefs
    expect(onDisk.confirmFileDrops).toBe(false)
  })

  it('does not disturb the settings around it', async () => {
    const store = await freshStore()
    await store.set({ ...store.get(), keepaliveInterval: 15, confirmOnClose: false })
    await store.set({ ...store.get(), confirmFileDrops: false })

    const after = await restart()
    expect(after.keepaliveInterval).toBe(15)
    expect(after.confirmOnClose).toBe(false)
    expect(after.confirmFileDrops).toBe(false)
  })

  it('turns itself on for someone upgrading from a version that had no such setting', async () => {
    // The file an older MOTERM left behind. A missing setting is not "off": it
    // is a setting nobody has expressed a view about, and the safe view is to
    // ask before typing commands into somebody's shell.
    await writeFile(
      join(userData, 'prefs.json'),
      JSON.stringify({ appearance: 'dark', confirmOnClose: false, keepaliveInterval: 45 })
    )

    const prefs = await restart()
    expect(prefs.confirmFileDrops).toBe(true)
    expect(prefs.appearance).toBe('dark')
    expect(prefs.confirmOnClose).toBe(false)
    expect(prefs.keepaliveInterval).toBe(45)
  })

  it('survives a preferences file that has been damaged', async () => {
    await writeFile(join(userData, 'prefs.json'), '{ not json at all')
    expect((await restart()).confirmFileDrops).toBe(true)
  })
})
