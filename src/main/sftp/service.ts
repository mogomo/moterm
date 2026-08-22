import { posix } from 'node:path'
import type { FileEntry, SFTPWrapper, Stats } from 'ssh2'
import type { SftpEntry, SftpEntryKind, SftpListing } from '../../shared/types.js'

/** Promisified wrappers around ssh2's callback-style SFTP API. */
function promisify1<A, R>(
  fn: (arg: A, cb: (err: Error | null | undefined, result: R) => void) => void,
  arg: A
): Promise<R> {
  return new Promise<R>((resolve, reject) => {
    fn(arg, (err, result) => (err ? reject(err) : resolve(result)))
  })
}

function promisifyVoid1<A>(
  fn: (arg: A, cb: (err: Error | null | undefined) => void) => void,
  arg: A
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    fn(arg, (err) => (err ? reject(err) : resolve()))
  })
}

/**
 * readdir hands back raw `Attributes` (no isDirectory() helpers), so the type
 * comes from the POSIX mode bits — the same S_IFMT mask the server used.
 */
const S_IFMT = 0o170000
const S_IFDIR = 0o040000
const S_IFREG = 0o100000
const S_IFLNK = 0o120000

function kindFromMode(mode: number | undefined): SftpEntryKind {
  switch ((mode ?? 0) & S_IFMT) {
    case S_IFDIR:
      return 'directory'
    case S_IFLNK:
      return 'symlink'
    case S_IFREG:
      return 'file'
    default:
      return 'other'
  }
}

/**
 * A directory entry name is chosen by the remote server, so it is untrusted
 * input. A name carrying a path separator or `..` would escape the directory it
 * was listed from — and, on download, escape the local folder the user picked.
 * Real servers never send these, so drop them rather than trying to repair them.
 */
export function isSafeRemoteName(name: string): boolean {
  if (name === '' || name === '.' || name === '..') return false
  if (name.includes('/') || name.includes('\\')) return false
  // Guards against NUL smuggling and stray control characters in a filename.
  if (/[\u0000-\u001f\u007f]/.test(name)) return false
  return true
}

/**
 * `longname` is the server's `ls -l` line. Owner and group are only available
 * there, so pull them out when the format is the familiar one and skip it
 * otherwise rather than guessing.
 */
function ownerFromLongname(longname: string): { owner?: string; group?: string } {
  const fields = longname.trim().split(/\s+/)
  if (fields.length < 4) return {}
  const owner = fields[2]
  const group = fields[3]
  return owner && group ? { owner, group } : {}
}

export class SftpService {
  constructor(private readonly sftp: SFTPWrapper) {}

  /** Resolve '.', '~' or a relative path to an absolute one. */
  async realpath(path: string): Promise<string> {
    return promisify1<string, string>((p, cb) => this.sftp.realpath(p, cb), path || '.')
  }

  async list(path: string): Promise<SftpEntry[]> {
    return (await this.listDir(path)).entries
  }

  /**
   * A folder and its contents in one call.
   *
   * Every round trip to the server costs the link's latency, and asking for a
   * realpath and then a readdir doubled that on every single navigation. The
   * resolved path comes back with the entries because the caller needs both and
   * the server has already worked it out.
   */
  async listDir(path: string): Promise<SftpListing> {
    const dir = await this.realpath(path)
    const raw = await promisify1<string, FileEntry[]>((p, cb) => this.sftp.readdir(p, cb), dir)

    const entries = await Promise.all(
      raw
        .filter((item) => isSafeRemoteName(item.filename))
        .map(async (item): Promise<SftpEntry> => {
          const full = posix.join(dir, item.filename)
          const stats = item.attrs
          const kind = kindFromMode(stats.mode)
          let linkTarget: string | undefined

          // readdir reports the link itself; resolve it so directories are navigable.
          if (kind === 'symlink') {
            try {
              const target = await promisify1<string, Stats>((p, cb) => this.sftp.stat(p, cb), full)
              if (target.isDirectory()) linkTarget = 'directory'
            } catch {
              // Broken link — leave it as a plain symlink.
            }
          }

          const entry: SftpEntry = {
            name: item.filename,
            path: full,
            kind,
            size: stats.size ?? 0,
            mode: stats.mode ?? 0,
            modifiedAt: (stats.mtime ?? 0) * 1000,
            ...ownerFromLongname(item.longname)
          }
          if (linkTarget) entry.linkTarget = linkTarget
          return entry
        })
    )

    // Directories first, then case-insensitive by name — the familiar ordering,
    // and the one the panel starts from before any column heading is clicked.
    entries.sort((a, b) => {
      const aDir = a.kind === 'directory' || a.linkTarget === 'directory'
      const bDir = b.kind === 'directory' || b.linkTarget === 'directory'
      if (aDir !== bDir) return aDir ? -1 : 1
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    })

    return { path: dir, entries }
  }

  async stat(path: string): Promise<Stats> {
    return promisify1<string, Stats>((p, cb) => this.sftp.stat(p, cb), path)
  }

  /** Like stat, but reports a symlink as itself rather than as its target. */
  async lstat(path: string): Promise<Stats> {
    return promisify1<string, Stats>((p, cb) => this.sftp.lstat(p, cb), path)
  }

  async isDirectory(path: string): Promise<boolean> {
    try {
      return (await this.stat(path)).isDirectory()
    } catch {
      return false
    }
  }

  async mkdir(path: string): Promise<void> {
    await promisifyVoid1<string>((p, cb) => this.sftp.mkdir(p, cb), path)
  }

  async rename(from: string, to: string): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.sftp.rename(from, to, (err) => (err ? reject(err) : resolve()))
    })
  }

  async unlink(path: string): Promise<void> {
    await promisifyVoid1<string>((p, cb) => this.sftp.unlink(p, cb), path)
  }

  async rmdir(path: string): Promise<void> {
    await promisifyVoid1<string>((p, cb) => this.sftp.rmdir(p, cb), path)
  }

  /**
   * Delete a file, or a directory tree when `recursive` is set. Refuses to
   * remove a non-empty directory otherwise, so a mis-click cannot wipe a tree.
   *
   * The kind is read with `lstat` and not `stat`, so a symlink is deleted as
   * the link it is. Following it would mean deleting a link to a directory
   * emptied the directory it pointed at — somewhere else entirely, and quite
   * possibly outside the folder being looked at.
   */
  async remove(path: string, recursive: boolean): Promise<void> {
    const stats = await this.lstat(path)
    if (!stats.isDirectory()) return this.unlink(path)

    if (!recursive) return this.rmdir(path)

    for (const entry of await this.list(path)) {
      await this.remove(entry.path, true)
    }
    await this.rmdir(path)
  }

  get wrapper(): SFTPWrapper {
    return this.sftp
  }
}
