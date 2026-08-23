import { create } from 'zustand'
import { LOCAL_CONNECTION_ID } from '../../../shared/types.js'
import { sessionIdAtPoint } from '../lib/terminal-registry.js'

/**
 * A file drag, while it is happening.
 *
 * Every terminal pane becomes a drop target for as long as one is in flight, so
 * every pane needs to know that a drag is going on, and which pane the pointer
 * is over. Keeping that in one place rather than in each pane is what makes the
 * highlight steady: the panes render what the store says, and the store is told
 * once per pointer move by a single watcher — never by panes reporting the
 * pointer entering and leaving their own children.
 *
 * That was the flicker. A drag moving across a pane crosses the terminal, the
 * footer, the labels inside it; each crossing is a `dragleave` immediately
 * followed by a `dragenter`, and a target that believes them blinks all the way
 * across. Here the pointer is hit-tested against the window instead, so one
 * position is one answer.
 */

/** Where the files being dragged came from. */
export interface DragOrigin {
  /** The machine holding them; the local id for a drag out of Finder. */
  connectionId: string
  /** Absolute paths on that machine, when they are known before the drop. */
  paths: string[]
  /** What is being carried: a file name, or "3 items". */
  label: string
  /** The terminal they came from, if they came from one. Never a target. */
  sessionId?: string | null
}

/**
 * How the drag is being driven.
 *
 * `native` is the browser's own drag — out of Finder, or out of another app —
 * which reports itself continuously and stops reporting the moment it ends,
 * anywhere, including outside the window. `pointer` is the drag MOTERM runs
 * itself out of the file panel, which knows exactly when it is over.
 */
export type DragMode = 'native' | 'pointer'

/**
 * How long a native drag may go unreported before it is assumed to be over.
 *
 * A drag in flight fires `dragover` continuously — several times a second even
 * when the pointer is still. Silence for longer than this means it ended
 * somewhere that never told us: another window, another app, or a cancel.
 */
export const NATIVE_DRAG_TIMEOUT = 350

interface FileDragStore {
  active: boolean
  mode: DragMode | null
  origin: DragOrigin | null
  /** The pane the pointer is over, or null when it is over none. */
  overSessionId: string | null

  begin: (origin: DragOrigin | null, mode: DragMode) => void
  hover: (sessionId: string | null) => void
  end: () => void
}

export const useFileDrag = create<FileDragStore>((set, get) => ({
  active: false,
  mode: null,
  origin: null,
  overSessionId: null,

  begin: (origin, mode) => {
    // Beginning a drag that is already under way keeps what is known about it:
    // a native drag announces itself on every move, and the first announcement
    // is the only one carrying anything.
    if (get().active && get().mode === mode) {
      if (origin) set({ origin })
      return
    }
    set({ active: true, mode, origin, overSessionId: null })
  },

  hover: (sessionId) => {
    if (!get().active) return
    if (get().overSessionId === sessionId) return
    set({ overSessionId: sessionId })
  },

  end: () => {
    if (!get().active && get().overSessionId === null && get().origin === null) return
    set({ active: false, mode: null, origin: null, overSessionId: null })
  }
}))

/** True when a drag is under way and this pane is the one under the pointer. */
export function isDragOver(sessionId: string): boolean {
  const state = useFileDrag.getState()
  return state.active && state.overSessionId === sessionId
}

/**
 * Watch the window for drags that MOTERM is not running itself.
 *
 * Bound once, in capture, at the document: a drag over the file panel — which
 * stops the event so the panel can claim the drop — still keeps the terminals'
 * overlays alive, and a drop anywhere still ends them.
 */
export function installFileDragWatch(): () => void {
  let timer: number | undefined

  const stopTimer = (): void => {
    if (timer !== undefined) window.clearTimeout(timer)
    timer = undefined
  }

  const finish = (): void => {
    stopTimer()
    useFileDrag.getState().end()
  }

  /** Restart the clock that decides a silent drag has ended. */
  const keepAlive = (): void => {
    stopTimer()
    timer = window.setTimeout(finish, NATIVE_DRAG_TIMEOUT)
  }

  const onDragOver = (event: DragEvent): void => {
    if (!carriesFilesNatively(event.dataTransfer)) return
    const drag = useFileDrag.getState()
    // A drag MOTERM is running itself reports its own position; the browser
    // fires these for it too, and letting both drive would fight.
    if (drag.active && drag.mode === 'pointer') return

    drag.begin(
      {
        /*
         * Files dragged in from outside are on this Mac — that is what the
         * local id means — and nothing says *where* on it until they land: a
         * drag refuses to give up its paths before it is dropped. A drag out
         * of MOTERM's own panel names the real machine instead.
         */
        connectionId: LOCAL_CONNECTION_ID,
        paths: [],
        label: 'the files you are dragging'
      },
      'native'
    )
    useFileDrag.getState().hover(sessionIdAtPoint(event.clientX, event.clientY))
    keepAlive()
  }

  const onDrop = (): void => {
    /*
     * In capture, so this runs even for the drops the file panel claims for
     * itself and stops from going any further. Nothing downstream reads the
     * drag state — a drop handler is given the files by the event — so ending
     * it here, before the drop is dealt with, costs nothing and guarantees the
     * overlays go.
     */
    finish()
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') finish()
  }

  document.addEventListener('dragover', onDragOver, true)
  document.addEventListener('drop', onDrop, true)
  document.addEventListener('dragend', finish, true)
  window.addEventListener('keydown', onKeyDown, true)
  window.addEventListener('blur', finish)

  return () => {
    stopTimer()
    document.removeEventListener('dragover', onDragOver, true)
    document.removeEventListener('drop', onDrop, true)
    document.removeEventListener('dragend', finish, true)
    window.removeEventListener('keydown', onKeyDown, true)
    window.removeEventListener('blur', finish)
  }
}

/** Is the browser's own drag carrying files, rather than text or a link? */
function carriesFilesNatively(transfer: DataTransfer | null): boolean {
  if (!transfer) return false
  return [...transfer.items].some((item) => item.kind === 'file')
}
