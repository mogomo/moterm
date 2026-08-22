import { useCallback, useRef } from 'react'

interface PaneResizerProps {
  /** Which edge this divider sits on, which is also which way it grows. */
  side: 'left' | 'right'
  width: number
  label: string
  /** Called continuously while dragging, with the width asked for. */
  onResize: (width: number) => void
  /** Called once the drag ends, so the width can be saved. */
  onCommit: () => void
  /** Double-click puts the panel back to its shipped width. */
  onReset: () => void
}

/** Arrow keys move a divider by this much; with Shift, by ten times as much. */
const KEY_STEP = 16

/**
 * The draggable border between a side panel and the terminals.
 *
 * It is a hit area rather than a line: three pixels of border are impossible to
 * grab, so the handle reaches either side of the border it draws and only
 * shows itself under the pointer.
 *
 * Pointer capture is what makes the drag survive leaving the handle — a fast
 * drag outruns a 7px target on the first frame — and it also keeps the events
 * coming while the pointer is over a terminal, which would otherwise swallow
 * them.
 */
export function PaneResizer({
  side,
  width,
  label,
  onResize,
  onCommit,
  onReset
}: PaneResizerProps): React.JSX.Element {
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null)

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>): void => {
      if (event.button !== 0) return
      event.preventDefault()
      drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width }
      try {
        event.currentTarget.setPointerCapture(event.pointerId)
      } catch {
        // A pointer the browser is not tracking cannot be captured — which is
        // the case for the synthetic events the dev harness drags with. The
        // drag still works; it just ends if the pointer leaves the handle.
      }
    },
    [width]
  )

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>): void => {
      const active = drag.current
      if (!active || active.pointerId !== event.pointerId) return
      const travel = event.clientX - active.startX
      // A panel on the right grows as the pointer moves left, and vice versa.
      onResize(active.startWidth + (side === 'left' ? travel : -travel))
    },
    [onResize, side]
  )

  const endDrag = useCallback(
    (event: React.PointerEvent<HTMLDivElement>): void => {
      if (!drag.current || drag.current.pointerId !== event.pointerId) return
      drag.current = null
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
      onCommit()
    },
    [onCommit]
  )

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const direction =
      event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
    if (direction === 0) return
    event.preventDefault()
    const step = KEY_STEP * (event.shiftKey ? 10 : 1) * (side === 'left' ? 1 : -1)
    onResize(width + direction * step)
    onCommit()
  }

  return (
    <div
      className={`pane-resizer pane-resizer-${side}`}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuenow={Math.round(width)}
      tabIndex={0}
      title={`${label} — drag to resize, double-click to reset`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={onReset}
      onKeyDown={onKeyDown}
    >
      <span className="pane-resizer-grip" />
    </div>
  )
}
