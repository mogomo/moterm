import { useCallback, useEffect, useState } from 'react'
import { displayName } from '../../../shared/names.js'
import type { SftpEntry } from '../../../shared/types.js'
import { resolveTypedPath } from '../lib/path-edit.js'
import { normalizeRemotePath, splitRemotePath } from '../lib/remote-path.js'

/**
 * Choosing a folder on the machine the files are going to.
 *
 * The same connection the terminals are on answers this, so browsing a server
 * here costs a `readdir` and no second login. Only folders are listed: the
 * question is where the files land, and a file is not an answer to it.
 *
 * A folder can also simply be typed. Somebody who knows where they are going
 * should not have to click their way there, and the machine resolves `~` and
 * `..` itself — the same bargain the file panel's own path bar makes.
 */
interface FolderPickerProps {
  connectionId: string
  /** Where to open. The machine resolves it, so '.' is a fine answer. */
  startPath: string
  /** What the machine is called, for the heading. */
  machine: string
  onPick: (path: string) => void
  onCancel: () => void
}

function isFolder(entry: SftpEntry): boolean {
  return entry.kind === 'directory' || entry.linkTarget === 'directory'
}

export function FolderPicker({
  connectionId,
  startPath,
  machine,
  onPick,
  onCancel
}: FolderPickerProps): React.JSX.Element {
  const [path, setPath] = useState('')
  const [folders, setFolders] = useState<SftpEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [typed, setTyped] = useState<string | null>(null)

  const open = useCallback(
    async (wanted: string) => {
      setLoading(true)
      setError(null)
      try {
        const listing = await window.moterm.sftp.listDir(connectionId, wanted)
        setPath(normalizeRemotePath(listing.path))
        setFolders(listing.entries.filter(isFolder))
      } catch (err) {
        // A folder that cannot be read is not a reason to lose the one you
        // were in: the path bar still shows where you are.
        setError(err instanceof Error ? err.message : String(err))
      } finally {
        setLoading(false)
      }
    },
    [connectionId]
  )

  useEffect(() => {
    void open(startPath || '.')
  }, [open, startPath])

  const parent = splitRemotePath(path).head.replace(/\/$/, '') || '/'

  return (
    <div className="sheet-backdrop folder-picker-backdrop" onClick={onCancel}>
      <div
        className="sheet sheet-narrow folder-picker"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Choose a folder"
      >
        <h2>Folder on {machine}</h2>

        <div className="folder-picker-bar">
          <button
            className="sftp-cd"
            onClick={() => void open(parent)}
            disabled={loading || path === '/' || !path}
            title="Go to the folder above this one"
          >
            ↑
          </button>

          {typed === null ? (
            <button
              className="sftp-path"
              title={`${path}\n\nClick to type a path`}
              onClick={() => setTyped(path)}
            >
              <span className="sftp-path-head">{splitRemotePath(path).head}</span>
              <span className="sftp-path-tail">{splitRemotePath(path).tail}</span>
            </button>
          ) : (
            <input
              className="sftp-path sftp-path-input"
              value={typed}
              autoFocus
              spellCheck={false}
              aria-label="Go to folder"
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault()
                  setTyped(null)
                  return
                }
                if (e.key !== 'Enter') return
                e.preventDefault()
                const edit = resolveTypedPath(typed, path)
                setTyped(null)
                if (edit.commit) void open(edit.path)
              }}
              onBlur={() => setTyped(null)}
            />
          )}
        </div>

        {error && <p className="error">{error}</p>}

        <div className="folder-picker-list">
          {loading && folders.length === 0 && <div className="sftp-empty">Loading…</div>}
          {!loading && folders.length === 0 && !error && (
            <div className="sftp-empty">No folders in here — you can still choose it.</div>
          )}
          {folders.map((entry) => (
            <button
              key={entry.path}
              className="folder-picker-row"
              onDoubleClick={() => void open(entry.path)}
              onClick={() => void open(entry.path)}
              title={entry.path}
            >
              <span className="sftp-icon">📁</span>
              <span className="sftp-name">{displayName(entry.name)}</span>
            </button>
          ))}
        </div>

        <div className="sheet-actions">
          <span className="spacer" />
          <button className="secondary" onClick={onCancel} title="Go back without choosing">
            Cancel
          </button>
          <button
            className="primary"
            onClick={() => onPick(path)}
            disabled={!path || loading}
            title={path ? `Put the files in ${path}` : 'Waiting for the folder'}
          >
            Use this folder
          </button>
        </div>
      </div>
    </div>
  )
}
