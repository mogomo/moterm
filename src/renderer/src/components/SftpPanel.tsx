import { useEffect, useMemo, useRef, useState } from 'react'
import { displayName } from '../../../shared/names.js'
import { isLocalConnection, type SftpEntry, type TransferState } from '../../../shared/types.js'
import { copyText } from '../lib/edit-actions.js'
import { armDragOut, consumedByDrag, type DragOutGhost } from '../lib/drag-out.js'
import { carriesFiles, endRemoteDrag, isOwnDropFrom, localPathsFrom } from '../lib/file-drop.js'
import { resolveTypedPath } from '../lib/path-edit.js'
import { cdCommandFor, normalizeRemotePath, splitRemotePath } from '../lib/remote-path.js'
import { entryTooltip, formatRate, formatSize } from '../lib/sftp-entry.js'
import { sortEntries, sortIndicator, sortTooltip, type SftpSortKey } from '../lib/sftp-sort.js'
import { stringToBase64 } from '../lib/terminal-bus.js'
import { useSessions } from '../state/sessions.js'
import { useSftp } from '../state/sftp.js'
import { CopyQueue } from './CopyQueue.js'

function formatDate(ms: number): string {
  if (!ms) return ''
  const date = new Date(ms)
  const sixMonths = 1000 * 60 * 60 * 24 * 182
  return Date.now() - ms > sixMonths
    ? date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: '2-digit' })
    : date.toLocaleDateString(undefined, { month: 'short', day: '2-digit' }) +
        ' ' +
        date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
}

function iconFor(entry: SftpEntry): string {
  if (entry.kind === 'directory' || entry.linkTarget === 'directory') return '📁'
  if (entry.kind === 'symlink') return '🔗'
  return '📄'
}

function isFolder(entry: SftpEntry): boolean {
  return entry.kind === 'directory' || entry.linkTarget === 'directory'
}

export function SftpPanel(): React.JSX.Element | null {
  const {
    open,
    connectionId,
    cwd,
    entries,
    selected,
    loading,
    error,
    status,
    sort,
    busy,
    transfers,
    navigate,
    refresh,
    up,
    select,
    setSort,
    openPrompt,
    remove,
    upload,
    download,
    say,
    fail,
    clearFinishedTransfers
  } = useSftp()

  /** The folder a drag is currently over: the panel itself, or one row in it. */
  const [dropTarget, setDropTarget] = useState<string | null>(null)
  /** What is drawn under the pointer while files are being dragged out. */
  const [ghost, setGhost] = useState<DragOutGhost | null>(null)
  /** The path being typed, or null when the bar is just showing where you are. */
  const [typedPath, setTypedPath] = useState<string | null>(null)
  const pathInputRef = useRef<HTMLInputElement | null>(null)
  const sessions = useSessions((state) => state.sessions)
  const activeId = useSessions((state) => state.activeId)

  const sorted = useMemo(() => sortEntries(entries, sort), [entries, sort])

  /**
   * The terminal "cd to" types into: the pane you are looking at, as long as it
   * is on the server being browsed — the panel follows the active tab, so it
   * normally is — otherwise the first terminal open on that server.
   */
  const cdTarget = useMemo(() => {
    const onThisServer = sessions.filter((session) => session.connectionId === connectionId)
    return onThisServer.find((session) => session.id === activeId) ?? onThisServer[0] ?? null
  }, [sessions, activeId, connectionId])

  // Something that just happened is worth saying once, not for the rest of the
  // session; an error stays until the next action clears it.
  useEffect(() => {
    if (!status) return
    const timer = window.setTimeout(() => say(null), 4000)
    return () => window.clearTimeout(timer)
  }, [status, say])

  if (!open) return null

  if (!connectionId) {
    return (
      <aside className="sftp-panel">
        <div className="sftp-empty">Connect to a server to browse its files.</div>
      </aside>
    )
  }

  /*
   * The files of a copy to a terminal are shown by the queue below, as one row
   * for the whole copy. Listing them here as well would report the same bytes
   * twice, under two different names for the same thing.
   */
  const ownTransfers = transfers.filter((t) => t.jobId === undefined)
  const activeTransfers = ownTransfers.filter(
    (t) => t.status === 'active' || t.status === 'queued'
  )
  const working = busy.length > 0
  /** Browsing this Mac rather than a server: copying, not transferring. */
  const local = isLocalConnection(connectionId)

  const openEntry = (entry: SftpEntry): void => {
    if (isFolder(entry)) void navigate(entry.path)
  }

  /**
   * Picking a file here is picking its path, so the path goes to the clipboard
   * exactly as selecting text does elsewhere — click a file, paste it into a
   * command. With several selected the paths are copied one per line.
   */
  const selectAndCopy = (path: string, additive: boolean): void => {
    select(path, additive)
    void copyText(useSftp.getState().selected.join('\n'))
  }

  /**
   * Files dropped on the panel are uploaded — into the folder on screen, or
   * into a folder in the list if that is what the pointer was over.
   */
  const onDrop = (event: React.DragEvent, folder?: string): void => {
    event.preventDefault()
    event.stopPropagation()
    setDropTarget(null)

    const localPaths = localPathsFrom(event.dataTransfer)

    // A file dragged out of this same panel and dropped back into it has not
    // been asked to go anywhere; uploading MOTERM's own temporary copies over
    // the originals would be a slow way of achieving nothing.
    if (isOwnDropFrom(connectionId, localPaths)) {
      endRemoteDrag()
      return
    }

    endRemoteDrag()
    if (localPaths.length > 0) void upload(localPaths, folder ?? cwd)
  }

  const showDropTarget = (event: React.DragEvent, folder: string | null): void => {
    if (!carriesFiles(event.dataTransfer)) return
    event.preventDefault()
    event.stopPropagation()
    setDropTarget(folder ?? cwd)
  }

  /**
   * Dragging files out of the panel.
   *
   * The pointer drives this rather than the browser's own drag, because the
   * files have to be downloaded before Finder can be handed them and waiting
   * for that download left nothing under the pointer and no drag at all. See
   * lib/drag-out.ts. Nothing happens here until the pointer actually moves, so
   * a plain click still just selects the row.
   */
  const beginDrag = (event: React.PointerEvent<HTMLElement>, entry: SftpEntry): void => {
    const paths = selected.includes(entry.path) ? selected : [entry.path]
    if (!selected.includes(entry.path)) select(entry.path, false)

    armDragOut(
      event,
      {
        connectionId,
        paths,
        label: paths.length === 1 ? entry.name : `${paths.length} items`
      },
      { onGhost: setGhost, onStatus: say, onError: fail }
    )
  }

  /** Move the terminal to the folder on screen, by typing a real `cd` into it. */
  const cdTerminalHere = (): void => {
    if (!cdTarget || !cwd) return
    void window.moterm.ssh.write(cdTarget.id, stringToBase64(cdCommandFor(cwd)))
  }

  const confirmDelete = (): void => {
    if (selected.length === 0) return
    const label =
      selected.length === 1
        ? selected[0]!.slice(selected[0]!.lastIndexOf('/') + 1)
        : `${selected.length} items`
    // Deleting your own files has no waste basket behind it, so the question
    // has to name the machine it is actually about.
    const where = isLocalConnection(connectionId)
      ? 'on this Mac'
      : 'on the server'
    if (
      window.confirm(`Delete ${label} ${where}? Folders are deleted with their contents.`)
    ) {
      void remove(selected)
    }
  }

  const startRename = (): void => {
    const path = selected[0]
    if (!path) return
    const current = path.slice(path.lastIndexOf('/') + 1)
    openPrompt({ kind: 'rename', target: path, initial: current })
  }

  return (
    <aside
      className={`sftp-panel ${dropTarget !== null ? 'drop-active' : ''}`}
      onDragOver={(e) => showDropTarget(e, null)}
      onDragLeave={(e) => {
        // Only when the pointer has actually left the panel, not when it has
        // merely crossed from one row inside it to the next.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTarget(null)
      }}
      onDrop={(e) => onDrop(e)}
    >
      <div className="sftp-toolbar">
        <button
          onClick={() => void up()}
          title="Go to the folder above this one"
          disabled={cwd === '/'}
        >
          ↑
        </button>
        <button
          onClick={() => void refresh()}
          title="Read this folder from the server again"
          data-busy={loading ? 'true' : undefined}
        >
          ⟳
        </button>
        <button
          onClick={() => openPrompt({ kind: 'mkdir', target: cwd, initial: '' })}
          title="Create a folder here"
        >
          ＋
        </button>
        <span className="spacer" />
        <button
          onClick={() => {
            void window.moterm.shell.pickFiles().then((paths) => {
              if (paths.length > 0) void upload(paths)
            })
          }}
          title={
            local
              ? `Choose files on this Mac and copy them into ${cwd || 'this folder'}`
              : `Choose files on this Mac and upload them to ${cwd || 'this folder'}`
          }
          data-busy={busy.includes('upload') ? 'true' : undefined}
        >
          {local ? 'Add…' : 'Upload'}
        </button>
        <button
          onClick={() => void download(selected)}
          disabled={selected.length === 0}
          title={
            selected.length === 0
              ? 'Select a file or folder first, then choose where to save it'
              : `Copy ${selected.length === 1 ? 'this item' : `these ${selected.length} items`} into another folder on this Mac`
          }
          data-busy={busy.includes('download') ? 'true' : undefined}
        >
          {local ? 'Copy to…' : 'Download'}
        </button>
      </div>

      {/* The path is split so only the middle is ever truncated: the leading
          "/" and the folder you are in both stay readable however deep it is.
          Click it and it becomes somewhere to type instead. */}
      <div className="sftp-pathbar">
        {typedPath === null ? (
          <button
            className="sftp-path"
            title={
              cwd
                ? `${local ? 'This Mac' : 'Current folder'}\n${cwd}\n\nClick to type a path to go to`
                : 'Click to type a path to go to'
            }
            data-copy-text={cwd}
            data-copy-label="Copy Folder Path"
            onClick={() => setTypedPath(cwd)}
          >
            {cwd ? (
              <>
                <span className="sftp-path-head">{splitRemotePath(cwd).head}</span>
                <span className="sftp-path-tail">{splitRemotePath(cwd).tail}</span>
              </>
            ) : (
              <span className="sftp-path-head">…</span>
            )}
          </button>
        ) : (
          <input
            ref={pathInputRef}
            className="sftp-path sftp-path-input"
            value={typedPath}
            autoFocus
            spellCheck={false}
            aria-label="Go to folder"
            title={`Type a path and press Return to go there.\n~ and .. mean what they mean on ${
              local ? 'this Mac' : 'the server'
            } — it resolves them, not MOTERM.`}
            onChange={(e) => setTypedPath(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                setTypedPath(null)
                return
              }
              if (e.key !== 'Enter') return
              e.preventDefault()
              const edit = resolveTypedPath(typedPath, cwd)
              setTypedPath(null)
              // Whatever was typed goes to the machine as typed: it is the one
              // that knows what `~` and `..` mean, and it answers with the
              // absolute form this bar then shows.
              if (edit.commit) void navigate(edit.path)
            }}
            /* Clicking away is a change of mind, not a destination: Return is
               the only thing that moves the panel. */
            onBlur={() => setTypedPath(null)}
          />
        )}
        <button
          className="sftp-cd"
          onClick={cdTerminalHere}
          disabled={!cdTarget || !cwd}
          title={
            cdTarget
              ? `Run cd in ${cdTarget.title} so that terminal moves to this folder`
              : 'No terminal is open on this server'
          }
        >
          cd to…
        </button>
      </div>

      {error && <div className="sftp-error">{error}</div>}
      {!error && status && <div className="sftp-status">{status}</div>}

      {/* Column headings, which are also the sort control: click one to sort on
          it, click it again to turn the order round. */}
      <div className="sftp-head" role="row">
        <span className="sftp-icon" aria-hidden="true" />
        <SortHeading column="name" label="Name" />
        <SortHeading column="size" label="Size" />
        <SortHeading column="modified" label="Modified" />
      </div>

      <div className="sftp-list">
        {loading && entries.length === 0 && <div className="sftp-empty">Loading…</div>}
        {!loading && entries.length === 0 && !error && (
          <div className="sftp-empty">This folder is empty.</div>
        )}

        {sorted.map((entry) => (
          <div
            key={entry.path}
            className={`sftp-row ${selected.includes(entry.path) ? 'selected' : ''} ${
              dropTarget === entry.path ? 'drop-into' : ''
            }`}
            onPointerDown={(e) => beginDrag(e, entry)}
            onDragOver={(e) => showDropTarget(e, isFolder(entry) ? entry.path : null)}
            onDrop={(e) => onDrop(e, isFolder(entry) ? entry.path : cwd)}
            onClick={(e) => {
              // The click that ends a drag is part of the drag, not a choice
              // of which row to select.
              if (consumedByDrag()) return
              selectAndCopy(entry.path, e.metaKey || e.shiftKey)
            }}
            onDoubleClick={() => openEntry(entry)}
            /* Hovering a row names it in full: the name, the whole path, and
               the details the columns have no room for. */
            title={entryTooltip(entry, formatDate(entry.modifiedAt))}
            data-copy-text={entry.path}
            data-copy-label="Copy Full Path"
            data-copy-alt-text={entry.name}
            data-copy-alt-label="Copy Name"
            /* What marks this row as a real file: the right-click menu reads
               these and offers to send it to any terminal. Nothing else about
               the panel is involved, so any other surface that comes to know
               it is showing a file gets the same menu by saying so here. */
            data-file-path={entry.path}
            data-file-connection={connectionId}
          >
            <span className="sftp-icon">{iconFor(entry)}</span>
            <span className="sftp-name">{displayName(entry.name)}</span>
            <span className="sftp-size">{isFolder(entry) ? '—' : formatSize(entry.size)}</span>
            <span className="sftp-date">{formatDate(entry.modifiedAt)}</span>
          </div>
        ))}
      </div>

      <div className="sftp-actions">
        <button
          onClick={startRename}
          disabled={selected.length !== 1}
          title={
            selected.length === 1
              ? 'Give this item a different name on the server'
              : 'Select exactly one item to rename it'
          }
        >
          Rename
        </button>
        <button
          className="danger"
          onClick={confirmDelete}
          disabled={selected.length === 0}
          title={
            selected.length === 0
              ? `Select something to delete it from ${local ? 'this Mac' : 'the server'}`
              : local
                ? 'Delete the selection from this Mac — folders go with their contents, and there is no waste basket'
                : 'Delete the selection from the server — folders go with their contents'
          }
          data-busy={busy.includes('remove') ? 'true' : undefined}
        >
          Delete
        </button>
        <span className="spacer" />
        <span
          className="sftp-count"
          title={`${entries.length} items in this folder${
            selected.length > 0 ? `, ${selected.length} of them selected` : ''
          }`}
        >
          {working ? (
            'Working…'
          ) : (
            <>
              {entries.length} items{selected.length > 0 ? ` · ${selected.length} selected` : ''}
            </>
          )}
        </span>
      </div>

      {ownTransfers.length > 0 && (
        <div className="sftp-transfers">
          <div className="sftp-transfers-head">
            <strong>
              Transfers{activeTransfers.length > 0 ? ` · ${activeTransfers.length} running` : ''}
            </strong>
            <button
              className="link-button"
              onClick={clearFinishedTransfers}
              title="Remove the transfers that have already finished from this list"
            >
              Clear finished
            </button>
          </div>
          {ownTransfers.slice(-6).map((transfer) => (
            <TransferRow key={transfer.id} transfer={transfer} />
          ))}
        </div>
      )}

      {dropTarget !== null && (
        <div className="sftp-drop-hint">Drop to upload to {dropTarget || cwd}</div>
      )}

      {/* Copies handed over from a drop or the Send to… menu, running in the
          background where they can be watched or stopped. */}
      <CopyQueue />

      <SftpPromptSheet />

      {ghost && <DragGhost ghost={ghost} />}
    </aside>
  )
}

/**
 * What follows the pointer while files are being dragged out.
 *
 * This exists because there was nothing to see before: the browser's drag image
 * is not available to a drag we run ourselves, and the native one cannot appear
 * until the files have been downloaded. So it says what is being carried, and
 * where it will land if it is let go here.
 */
function DragGhost({ ghost }: { ghost: DragOutGhost }): React.JSX.Element {
  return (
    <div className="drag-ghost" style={{ left: `${ghost.x}px`, top: `${ghost.y}px` }}>
      <span className="drag-ghost-icon">{ghost.over ? '⇢' : '📄'}</span>
      <span className="drag-ghost-label">{ghost.label}</span>
      <span className="drag-ghost-note">
        {ghost.over
          ? `into ${ghost.over}`
          : ghost.ready
            ? 'ready — drop it anywhere'
            : 'preparing…'}
      </span>
    </div>
  )
}

/** One clickable column heading. */
function SortHeading({ column, label }: { column: SftpSortKey; label: string }): React.JSX.Element {
  const sort = useSftp((state) => state.sort)
  const setSort = useSftp((state) => state.setSort)

  return (
    <button
      className={`sftp-col sftp-col-${column} ${sort.key === column ? 'sorted' : ''}`}
      onClick={() => setSort(column)}
      title={sortTooltip(sort, column)}
      aria-sort={
        sort.key !== column ? 'none' : sort.direction === 'asc' ? 'ascending' : 'descending'
      }
    >
      <span className="sftp-col-label">{label}</span>
      <span className="sftp-col-arrow">{sortIndicator(sort, column)}</span>
    </button>
  )
}

/**
 * Asking for a name — for a new folder, or for a file being renamed.
 *
 * This is a sheet and not window.prompt() because Electron's renderer does not
 * have one: calling it throws, which is why both of these buttons used to do
 * nothing at all.
 */
function SftpPromptSheet(): React.JSX.Element | null {
  const prompt = useSftp((state) => state.prompt)
  const closePrompt = useSftp((state) => state.closePrompt)
  const submitPrompt = useSftp((state) => state.submitPrompt)
  const [value, setValue] = useState('')

  useEffect(() => {
    if (prompt) setValue(prompt.initial)
  }, [prompt])

  if (!prompt) return null

  const creating = prompt.kind === 'mkdir'
  const submit = (): void => void submitPrompt(value)

  return (
    <div className="sheet-backdrop" onClick={closePrompt}>
      <div
        className="sheet sheet-narrow"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={creating ? 'New folder' : 'Rename'}
      >
        <h2>{creating ? 'New folder' : 'Rename'}</h2>

        <div className="prompt-field">
          <label htmlFor="sftp-prompt-name">{creating ? 'Folder name' : 'New name'}</label>
          <input
            id="sftp-prompt-name"
            value={value}
            autoFocus
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') submit()
              else if (e.key === 'Escape') closePrompt()
            }}
          />
        </div>

        <div className="sheet-actions">
          <span className="spacer" />
          <button className="secondary" onClick={closePrompt} title="Leave everything as it is">
            Cancel
          </button>
          <button
            className="primary"
            onClick={submit}
            disabled={!value.trim() || value.trim() === prompt.initial}
            title={creating ? 'Create this folder on the server' : 'Rename it on the server'}
          >
            {creating ? 'Create' : 'Rename'}
          </button>
        </div>
      </div>
    </div>
  )
}

function TransferRow({ transfer }: { transfer: TransferState }): React.JSX.Element {
  const name =
    transfer.direction === 'upload'
      ? transfer.remotePath.slice(transfer.remotePath.lastIndexOf('/') + 1)
      : transfer.localPath.slice(transfer.localPath.lastIndexOf('/') + 1)

  const percent =
    transfer.totalBytes > 0
      ? Math.min(100, Math.round((transfer.bytesTransferred / transfer.totalBytes) * 100))
      : 0

  return (
    <div className={`transfer transfer-${transfer.status}`}>
      <div className="transfer-line">
        <span className="transfer-arrow">{transfer.direction === 'upload' ? '↑' : '↓'}</span>
        <span
          className="transfer-name"
          title={`${transfer.direction === 'upload' ? 'Uploading' : 'Downloading'}\n${transfer.localPath}\n${transfer.remotePath}`}
        >
          {name}
        </span>
        <span className="transfer-status">
          {transfer.status === 'error'
            ? (transfer.message ?? 'failed')
            : transfer.status === 'done'
              ? formatSize(transfer.totalBytes)
              : transfer.status === 'active'
                ? `${percent}% · ${formatRate(transfer.bytesPerSecond)}`
                : `${percent}%`}
        </span>
        {transfer.status === 'queued' && (
          <button
            className="link-button"
            onClick={() => void window.moterm.sftp.cancelTransfer(transfer.id)}
            title="Drop this transfer before it starts"
          >
            Cancel
          </button>
        )}
      </div>
      {(transfer.status === 'active' || transfer.status === 'queued') && (
        <div className="transfer-bar">
          <div className="transfer-fill" style={{ width: `${percent}%` }} />
        </div>
      )}
    </div>
  )
}
