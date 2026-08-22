/**
 * Dragging files out of the file panel.
 *
 * This is driven by the pointer rather than by the browser's own drag, and the
 * reason is timing.
 *
 * A native drag can only carry files that exist on this Mac, so the selection
 * has to be downloaded first, and Electron's `startDrag` has to be called while
 * the button is still down. Waiting for that download inside `dragstart` broke
 * both halves at once: `preventDefault` cancelled the browser's drag, so
 * nothing at all was drawn under the pointer while the download ran, and by the
 * time it finished the button was usually already up, so no drag ever began.
 * There was nothing to see, and often nothing happening.
 *
 * Driving it here means the drag is visible from the first pixel of movement,
 * a drop on a terminal in this window needs no download whatsoever — the file
 * is already on that server, so the server copies it to itself — and the
 * handover to Finder happens only when the pointer actually leaves the window,
 * by which time the copies are usually ready and the button is still down.
 */

import type { DragStaging } from '../../../shared/ipc.js'
import { isLocalConnection } from '../../../shared/types.js'
import { useSessions } from '../state/sessions.js'
import {
  beginRemoteDrag,
  copyRemoteIntoTerminal,
  dropOntoTerminal,
  endRemoteDrag,
  moveIntoTerminal,
  noteStagedFiles
} from './file-drop.js'

/** How far the pointer travels before a press becomes a drag rather than a click. */
export const DRAG_THRESHOLD = 5

/** What is drawn under the pointer while the drag is in flight. */
export interface DragOutGhost {
  x: number
  y: number
  /** What is being dragged: a file name, or "3 items". */
  label: string
  /** False until the local copies exist, which is what Finder needs. */
  ready: boolean
  /** The terminal the pointer is over, named, when it will take the drop. */
  over: string | null
}

export interface DragOutHandlers {
  onGhost: (ghost: DragOutGhost | null) => void
  onStatus: (message: string) => void
  onError: (message: string) => void
}

/**
 * True for a moment after a drag, so the click that ends the gesture does not
 * also land on the row as an ordinary click.
 */
let draggedJustNow = false

export function consumedByDrag(): boolean {
  return draggedJustNow
}

/** The terminal under this point, if there is one that will take a drop. */
function terminalAt(x: number, y: number): { id: string; node: HTMLElement } | null {
  const under = document.elementFromPoint(x, y)
  if (!(under instanceof Element)) return null

  // A tab takes a drop on behalf of the terminal behind it; a pane takes its own.
  const tab = under.closest<HTMLElement>('[data-drop-session]')
  if (tab?.dataset['dropSession']) return { id: tab.dataset['dropSession'], node: tab }

  const pane = under.closest<HTMLElement>('[data-session-id]')
  if (pane?.dataset['sessionId']) return { id: pane.dataset['sessionId'], node: pane }

  return null
}

function titleOf(sessionId: string): string {
  return useSessions.getState().sessions.find((s) => s.id === sessionId)?.title ?? 'that terminal'
}

/**
 * Called when a row is pressed. Nothing happens until the pointer actually
 * moves, so an ordinary click to select a file is still an ordinary click.
 */
export function armDragOut(
  event: React.PointerEvent<HTMLElement>,
  drag: { connectionId: string; paths: string[]; label: string },
  handlers: DragOutHandlers
): void {
  if (event.button !== 0) return

  const node = event.currentTarget
  const pointerId = event.pointerId
  const startX = event.clientX
  const startY = event.clientY

  let dragging = false
  /** Set once the gesture is over, however it ended. */
  let finished = false
  let handedOff = false
  let staged: DragStaging | null = null
  let staging: Promise<DragStaging> | null = null
  let marked: HTMLElement | null = null

  const ghost: DragOutGhost = { x: startX, y: startY, label: drag.label, ready: false, over: null }

  const mark = (next: HTMLElement | null): void => {
    if (next === marked) return
    marked?.classList.remove('drop-target')
    next?.classList.add('drop-target')
    marked = next
  }

  const finish = (): void => {
    finished = true
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('keydown', onKey, true)
    mark(null)
    document.documentElement.classList.remove('dragging-out')
    try {
      node.releasePointerCapture(pointerId)
    } catch {
      // Capture is already gone if the pointer was lost to a native drag.
    }
    handlers.onGhost(null)
  }

  const begin = (): void => {
    dragging = true
    document.documentElement.classList.add('dragging-out')
    try {
      // Keeps the moves coming even once the pointer is outside the window,
      // which is exactly where the handover to Finder has to be decided.
      node.setPointerCapture(pointerId)
    } catch {
      // Not fatal: the drag still works inside the window without capture.
    }

    // Recorded for the HTML5 drop handlers as well, so a drop that arrives as
    // a native file drag is still recognised as this panel's own.
    beginRemoteDrag(drag.connectionId, drag.paths)
    handlers.onGhost({ ...ghost })

    staging = window.moterm.shell.stageForDrag(drag.connectionId, drag.paths)
    void staging
      .then((result) => {
        staged = result
        noteStagedFiles(result.localPaths)
        ghost.ready = true
        // Staging outlives the gesture: a drop on a terminal needs none of it
        // and happens first, so this must never redraw a ghost that is gone.
        if (!finished && !handedOff) handlers.onGhost({ ...ghost })
      })
      .catch((err: unknown) => {
        handlers.onError(err instanceof Error ? err.message : String(err))
      })
  }

  /** Outside the window the drag belongs to macOS, not to us. */
  const handOff = (): void => {
    if (!staged || handedOff) return
    handedOff = true
    const files = staged.localPaths
    finish()
    handlers.onStatus('Drop it wherever you like — the Finder has the files now.')
    void window.moterm.shell.startDrag(files)
  }

  const onMove = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) return

    if (!dragging) {
      const travelled =
        Math.abs(event.clientX - startX) > DRAG_THRESHOLD ||
        Math.abs(event.clientY - startY) > DRAG_THRESHOLD
      if (!travelled) return
      begin()
    }

    ghost.x = event.clientX
    ghost.y = event.clientY

    const outside =
      event.clientX < 0 ||
      event.clientY < 0 ||
      event.clientX > window.innerWidth ||
      event.clientY > window.innerHeight

    if (outside) {
      mark(null)
      ghost.over = null
      // Nothing to hand over yet: the ghost stays, still saying "preparing".
      if (staged) return handOff()
    } else {
      const target = terminalAt(event.clientX, event.clientY)
      mark(target?.node ?? null)
      ghost.over = target ? titleOf(target.id) : null
    }

    handlers.onGhost({ ...ghost })
  }

  const onUp = (event: PointerEvent): void => {
    if (event.pointerId !== pointerId) return
    if (!dragging) return finish()

    const target = terminalAt(event.clientX, event.clientY)
    finish()

    // The click that ends this gesture is part of the drag, not a selection.
    draggedJustNow = true
    window.setTimeout(() => {
      draggedJustNow = false
    }, 0)

    if (!target) {
      endRemoteDrag()
      handlers.onStatus('Dropped nowhere — the file was left where it is.')
      return
    }

    void deliver(target.id)
  }

  const onKey = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || !dragging) return
    event.preventDefault()
    endRemoteDrag()
    finish()
    handlers.onStatus('Drag cancelled.')
  }

  /**
   * Put the files in the terminal that was dropped on.
   *
   * On the server being browsed there is nothing to send: the originals are
   * already there and the shell copies them to itself. Any other server needs
   * the local copies, so that drop waits for the staging that has been running
   * since the drag began.
   */
  const deliver = async (sessionId: string): Promise<void> => {
    const session = useSessions.getState().sessions.find((s) => s.id === sessionId)
    if (!session) return

    try {
      if (session.connectionId === drag.connectionId) {
        endRemoteDrag()
        await copyRemoteIntoTerminal(sessionId, drag.paths)
        handlers.onStatus(`Copied ${drag.label} into ${titleOf(sessionId)}'s folder.`)
        return
      }

      handlers.onStatus(`Sending ${drag.label} to ${titleOf(sessionId)}…`)
      const ready = staged ?? (staging ? await staging : null)
      if (!ready) return

      // Landing on this Mac: the staged copies are already local, so they are
      // moved into place rather than sent anywhere, and the staging folder goes
      // with them.
      if (isLocalConnection(session.connectionId) && ready.stagingDir) {
        await moveIntoTerminal(sessionId, ready.localPaths, ready.stagingDir)
        return
      }

      await dropOntoTerminal(sessionId, ready.localPaths)
    } catch (err) {
      handlers.onError(err instanceof Error ? err.message : String(err))
    }
  }

  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('keydown', onKey, true)
}
