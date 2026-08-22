import { readFile, writeFile, rename, mkdir, chmod } from 'node:fs/promises'
import { dirname } from 'node:path'

/**
 * Small helper for the app's on-disk state: reads tolerate a missing or corrupt
 * file, writes are atomic (temp file + rename) and land as 0600 so nothing the
 * app persists is world-readable.
 */
export async function readJsonFile<T>(file: string, fallback: T): Promise<T> {
  try {
    const raw = await readFile(file, 'utf8')
    return JSON.parse(raw) as T
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code !== 'ENOENT') {
      console.error(`[store] could not read ${file}, starting from defaults:`, err)
    }
    return fallback
  }
}

export async function writeJsonFile(file: string, value: unknown): Promise<void> {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  await writeFile(tmp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
  await rename(tmp, file)
  // rename preserves the temp file's mode, but be explicit in case it existed.
  await chmod(file, 0o600)
}
