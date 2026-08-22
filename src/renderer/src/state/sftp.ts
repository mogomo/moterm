import { create } from 'zustand'
import type { SftpEntry, TransferState } from '../../../shared/types.js'
import { normalizeRemotePath, parentOfRemotePath } from '../lib/remote-path.js'
import { DEFAULT_SORT, nextSort, type SftpSort, type SftpSortKey } from '../lib/sftp-sort.js'

/**
 * What the panel is asking the user for.
 *
 * Electron's renderer has no window.prompt() — calling it throws — so naming a
 * new folder and renaming a file both ask in a sheet of the app's own, the same
 * way the sidebar asks for a group name.
 */
export interface SftpPrompt {
  kind: 'mkdir' | 'rename'
  /** The path being renamed; unused when a folder is being created. */
  target: string
  initial: string
}

/**
 * Folders already visited, so going back into one paints immediately.
 *
 * A listing is worth keeping because it is almost always still true: the folder
 * is re-read from the server the moment it is shown, and what was cached only
 * fills the panel while that answer is on its way. It lives outside the store
 * because nothing renders from it directly.
 */
const listings = new Map<string, SftpEntry[]>()

const cacheKey = (connectionId: string, path: string): string => `${connectionId} ${path}`

function remember(connectionId: string, path: string, entries: SftpEntry[]): void {
  listings.set(cacheKey(connectionId, path), entries)
}

function recall(connectionId: string, path: string): SftpEntry[] | undefined {
  return listings.get(cacheKey(connectionId, path))
}

/** Drop what was remembered about a server once it is no longer connected. */
export function forgetSftpCache(connectionId: string): void {
  for (const key of [...listings.keys()]) {
    if (key.startsWith(`${connectionId} `)) listings.delete(key)
  }
}

/**
 * Only the newest listing is allowed to land.
 *
 * Clicking quickly through folders leaves several readdirs in the air at once,
 * and they do not have to come back in the order they went out.
 */
let latestRequest = 0

/** Refreshes asked for by finished transfers are collapsed into one. */
let refreshTimer: number | undefined

interface SftpStore {
  open: boolean
  /** Connection the panel is browsing; follows the active terminal tab. */
  connectionId: string | null
  cwd: string
  entries: SftpEntry[]
  selected: string[]
  loading: boolean
  error: string | null
  /** A short line about what just happened, shown where the error would be. */
  status: string | null
  sort: SftpSort
  /** Names of the actions currently running, so their buttons can say so. */
  busy: string[]
  prompt: SftpPrompt | null
  transfers: TransferState[]

  init: () => void
  toggle: () => void
  setConnection: (connectionId: string | null) => Promise<void>
  navigate: (path: string) => Promise<void>
  refresh: () => Promise<void>
  up: () => Promise<void>
  select: (path: string, additive: boolean) => void
  setSort: (key: SftpSortKey) => void
  openPrompt: (prompt: SftpPrompt) => void
  closePrompt: () => void
  submitPrompt: (value: string) => Promise<void>
  mkdir: (name: string) => Promise<void>
  rename: (from: string, to: string) => Promise<void>
  remove: (paths: string[]) => Promise<void>
  upload: (localPaths: string[], remoteDir?: string) => Promise<void>
  download: (remotePaths: string[]) => Promise<void>
  say: (status: string | null) => void
  fail: (message: string) => void
  clearFinishedTransfers: () => void
}

export const useSftp = create<SftpStore>((set, get) => ({
  open: false,
  connectionId: null,
  cwd: '',
  entries: [],
  selected: [],
  loading: false,
  error: null,
  status: null,
  sort: DEFAULT_SORT,
  busy: [],
  prompt: null,
  transfers: [],

  init: () => {
    window.moterm.on.transfer((state) => {
      set((prev) => {
        const known = prev.transfers.some((t) => t.id === state.id)
        return {
          transfers: known
            ? prev.transfers.map((t) => (t.id === state.id ? state : t))
            : [...prev.transfers, state]
        }
      })

      // A finished transfer changes what is on the server, so reflect it — but
      // a batch finishes one file at a time, and re-reading the folder after
      // every one of them is what made a multi-file transfer crawl.
      if (state.status === 'done') {
        window.clearTimeout(refreshTimer)
        refreshTimer = window.setTimeout(() => void get().refresh(), 300)
      }
    })
  },

  toggle: () => {
    const next = !get().open
    set({ open: next })
    if (next && get().connectionId && get().entries.length === 0) void get().refresh()
  },

  setConnection: async (connectionId) => {
    if (connectionId === get().connectionId) return
    set({ connectionId, entries: [], selected: [], cwd: '', error: null, status: null })
    if (connectionId && get().open) await get().navigate('.')
  },

  /** Show a folder. Anything that was selected belonged to the old one. */
  navigate: async (path) => {
    await load(set, get, path, { keepSelection: false })
  },

  /** Re-read the folder on screen, leaving the selection where it was. */
  refresh: async () => {
    if (!get().connectionId) return
    await load(set, get, get().cwd || '.', { keepSelection: true })
  },

  up: async () => {
    const { cwd } = get()
    if (!cwd) return
    await get().navigate(parentOfRemotePath(cwd))
  },

  select: (path, additive) => {
    set((prev) => {
      if (!additive) return { selected: [path] }
      return {
        selected: prev.selected.includes(path)
          ? prev.selected.filter((p) => p !== path)
          : [...prev.selected, path]
      }
    })
  },

  // Sorting happens here, on entries already in hand, so a heading responds in
  // the frame it was clicked in and never asks the server anything.
  setSort: (key) => set((prev) => ({ sort: nextSort(prev.sort, key) })),

  openPrompt: (prompt) => set({ prompt, error: null }),
  closePrompt: () => set({ prompt: null }),

  submitPrompt: async (value) => {
    const prompt = get().prompt
    if (!prompt) return
    set({ prompt: null })

    const name = value.trim()
    if (!name || name === prompt.initial) return

    if (prompt.kind === 'mkdir') await get().mkdir(name)
    else await get().rename(prompt.target, normalizeRemotePath(`${get().cwd}/${name}`))
  },

  mkdir: async (name) => {
    const { connectionId, cwd } = get()
    if (!connectionId || !name.trim()) return
    await act(set, get, 'mkdir', async () => {
      await window.moterm.sftp.mkdir(connectionId, normalizeRemotePath(`${cwd}/${name.trim()}`))
      await get().refresh()
      set({ status: `Created ${name.trim()}` })
    })
  },

  rename: async (from, to) => {
    const { connectionId } = get()
    if (!connectionId) return
    await act(set, get, 'rename', async () => {
      await window.moterm.sftp.rename(connectionId, from, to)
      // What was selected was the old name, and it no longer exists.
      set({ selected: [to] })
      await get().refresh()
    })
  },

  remove: async (paths) => {
    const { connectionId } = get()
    if (!connectionId) return
    await act(set, get, 'remove', async () => {
      for (const path of paths) {
        await window.moterm.sftp.remove(connectionId, path, true)
      }
      set({ selected: [] })
      await get().refresh()
      set({ status: `Deleted ${paths.length === 1 ? '1 item' : `${paths.length} items`}` })
    })
  },

  upload: async (localPaths, remoteDir) => {
    const { connectionId, cwd } = get()
    if (!connectionId || localPaths.length === 0) return
    const target = remoteDir ?? cwd
    await act(set, get, 'upload', async () => {
      await window.moterm.sftp.upload(connectionId, localPaths, target)
      await get().refresh()
    })
  },

  download: async (remotePaths) => {
    const { connectionId } = get()
    if (!connectionId || remotePaths.length === 0) return
    const target = await window.moterm.shell.pickDirectory()
    if (!target) return
    await act(set, get, 'download', async () => {
      await window.moterm.sftp.download(connectionId, remotePaths, target)
      set({ status: `Downloaded to ${target}` })
    })
  },

  say: (status) => set({ status }),
  fail: (message) => set({ error: message, status: null }),

  clearFinishedTransfers: () =>
    set((prev) => ({
      transfers: prev.transfers.filter((t) => t.status === 'active' || t.status === 'queued')
    }))
}))

type SetStore = (partial: Partial<SftpStore>) => void
type GetStore = () => SftpStore

/**
 * Read a folder and show it.
 *
 * One call to the server, not two: `listDir` answers with the resolved path and
 * its contents together, so a navigation costs one round trip over the link
 * rather than a realpath followed by a readdir.
 */
async function load(
  set: SetStore,
  get: GetStore,
  path: string,
  options: { keepSelection: boolean }
): Promise<void> {
  const connectionId = get().connectionId
  if (!connectionId) return

  const request = ++latestRequest

  // A folder that has been seen before is painted from what is remembered while
  // the fresh listing is on its way, so moving around feels immediate even on a
  // link where every answer takes a moment.
  const known = path.startsWith('/') ? recall(connectionId, normalizeRemotePath(path)) : undefined
  set({
    loading: true,
    error: null,
    ...(known ? { cwd: normalizeRemotePath(path), entries: known } : {}),
    ...(options.keepSelection ? {} : { selected: [] })
  })

  try {
    const listing = await window.moterm.sftp.listDir(connectionId, path)
    if (request !== latestRequest) return

    const resolved = normalizeRemotePath(listing.path)
    remember(connectionId, resolved, listing.entries)

    const live = listing.entries.map((entry) => entry.path)
    set({
      cwd: resolved,
      entries: listing.entries,
      loading: false,
      // A selected file that has been deleted or renamed away stops being
      // selected; the rest of the selection survives a refresh untouched.
      selected: options.keepSelection ? get().selected.filter((p) => live.includes(p)) : []
    })

    prefetchParent(connectionId, resolved)
  } catch (err) {
    if (request !== latestRequest) return
    set({ loading: false, error: err instanceof Error ? err.message : String(err) })
  }
}

/**
 * Read the folder above this one in the background.
 *
 * Going up is the one move that is always available, so the answer to it is
 * usually already in hand by the time the button is pressed.
 */
function prefetchParent(connectionId: string, path: string): void {
  const parent = parentOfRemotePath(path)
  if (parent === path || recall(connectionId, parent)) return

  void window.moterm.sftp
    .listDir(connectionId, parent)
    .then((listing) => remember(connectionId, normalizeRemotePath(listing.path), listing.entries))
    .catch(() => {
      // No permission to read the folder above, most likely. Nothing to report
      // here: pressing the button will say so itself if it comes to that.
    })
}

/**
 * Run one of the panel's actions, marking it as running so its button can say
 * so, and turning a failure into the message shown under the toolbar.
 */
async function act(
  set: SetStore,
  get: GetStore,
  name: string,
  work: () => Promise<void>
): Promise<void> {
  set({ busy: [...get().busy, name], error: null, status: null })
  try {
    await work()
  } catch (err) {
    set({ error: err instanceof Error ? err.message : String(err) })
  } finally {
    set({ busy: get().busy.filter((entry) => entry !== name) })
  }
}
