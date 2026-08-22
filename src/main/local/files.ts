import { constants } from 'node:fs'
import {
  access,
  lstat,
  mkdir,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
  unlink
} from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, posix, resolve } from 'node:path'
import type { SftpEntry, SftpEntryKind, SftpListing } from '../../shared/types.js'

/**
 * The file panel, pointed at this Mac.
 *
 * It answers in exactly the shape the SFTP service does, which is the whole
 * point: the panel, its sorting, its columns, its renaming and its drag and
 * drop were all written once against that shape and work here untouched. The
 * only thing that changes is which machine is being asked.
 */
export class LocalFileService {
  /** Resolve '.', '~' or a relative path to an absolute, real one. */
  async realpath(path: string): Promise<string> {
    const asked = !path || path === '.' ? homedir() : expandHome(path)
    const absolute = isAbsolute(asked) ? asked : resolve(homedir(), asked)
    try {
      return await realpath(absolute)
    } catch {
      // A path that does not exist yet still has a well-defined spelling; the
      // read that follows is what will report it as missing.
      return absolute
    }
  }

  async list(path: string): Promise<SftpEntry[]> {
    return (await this.listDir(path)).entries
  }

  async listDir(path: string): Promise<SftpListing> {
    const dir = await this.realpath(path)
    const found = await readdir(dir, { withFileTypes: true })

    const entries = await Promise.all(
      found.map(async (item): Promise<SftpEntry | null> => {
        const full = posix.join(dir, item.name)
        try {
          // lstat, so a symlink is reported as itself rather than as its target.
          const stats = await lstat(full)
          const kind = kindOf(stats.isDirectory(), stats.isSymbolicLink(), stats.isFile())

          let linkTarget: string | undefined
          if (kind === 'symlink') {
            try {
              if ((await stat(full)).isDirectory()) linkTarget = 'directory'
            } catch {
              // Broken link — leave it as a plain symlink.
            }
          }

          const entry: SftpEntry = {
            name: item.name,
            path: full,
            kind,
            size: stats.size,
            mode: stats.mode,
            modifiedAt: stats.mtimeMs,
            owner: String(stats.uid),
            group: String(stats.gid)
          }
          if (linkTarget) entry.linkTarget = linkTarget
          return entry
        } catch {
          // Something that vanished between the readdir and the stat, or that
          // this user may not look at. Leaving it out beats failing the folder.
          return null
        }
      })
    )

    const listed = entries.filter((entry): entry is SftpEntry => entry !== null)

    // Folders first, then case-insensitive by name — the order the panel starts
    // from before any column heading is clicked, and the same one SFTP uses.
    listed.sort((a, b) => {
      const aDir = a.kind === 'directory' || a.linkTarget === 'directory'
      const bDir = b.kind === 'directory' || b.linkTarget === 'directory'
      if (aDir !== bDir) return aDir ? -1 : 1
      return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
    })

    return { path: dir, entries: listed }
  }

  async isDirectory(path: string): Promise<boolean> {
    try {
      return (await stat(path)).isDirectory()
    } catch {
      return false
    }
  }

  async mkdir(path: string): Promise<void> {
    await mkdir(path)
  }

  async rename(from: string, to: string): Promise<void> {
    await rename(from, to)
  }

  /**
   * Delete a file, or a folder and everything in it when `recursive` is set.
   * Without `recursive` a folder is only removed when it is already empty.
   *
   * These are the user's own files rather than a server's, so this is a real
   * deletion with no waste basket behind it — which is why the panel asks first.
   *
   * The kind is read with `lstat`, so a symlink is deleted as the link it is.
   * Following it would mean a recursive delete of a link to a folder emptying
   * the folder it points at, which is somewhere else entirely.
   */
  async remove(path: string, recursive: boolean): Promise<void> {
    const stats = await lstat(path)
    if (!stats.isDirectory()) return unlink(path)
    // rm() refuses a directory of any kind without `recursive`; rmdir is the
    // one that means "only if it is empty", which is what is wanted here.
    if (!recursive) return rmdir(path)
    await rm(path, { recursive: true, force: false })
  }

  /** Whether a path exists at all, used before copying onto one. */
  async exists(path: string): Promise<boolean> {
    try {
      await access(path, constants.F_OK)
      return true
    } catch {
      return false
    }
  }

  async sizeOf(path: string): Promise<number> {
    try {
      return (await stat(path)).size
    } catch {
      return 0
    }
  }
}

/** `~` and `~/thing` mean the home folder, as they do in every shell. */
function expandHome(path: string): string {
  if (path === '~') return homedir()
  if (path.startsWith('~/')) return posix.join(homedir(), path.slice(2))
  return path
}

function kindOf(directory: boolean, symlink: boolean, file: boolean): SftpEntryKind {
  if (symlink) return 'symlink'
  if (directory) return 'directory'
  if (file) return 'file'
  return 'other'
}
