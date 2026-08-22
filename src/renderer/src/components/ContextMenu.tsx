import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { isSeparator, useContextMenu } from '../state/context-menu.js'

/**
 * The right-click menu.
 *
 * It is drawn by the app rather than by the system because what it can offer
 * depends on things only the renderer knows — whether a terminal has a
 * selection, whether the file under the pointer has a remote path worth
 * copying — and because a native popup would take the keyboard away from the
 * terminal underneath it.
 */
export function ContextMenu(): React.JSX.Element | null {
  const { open, x, y, entries, close } = useContextMenu()
  const ref = useRef<HTMLDivElement | null>(null)
  const [placement, setPlacement] = useState({ left: 0, top: 0 })

  // Measure once it is on screen, then keep it inside the window: a click near
  // the bottom edge should open the menu upwards rather than off the screen.
  useLayoutEffect(() => {
    const element = ref.current
    if (!open || !element) return
    const { width, height } = element.getBoundingClientRect()
    setPlacement({
      left: Math.max(4, Math.min(x, window.innerWidth - width - 4)),
      top: Math.max(4, Math.min(y, window.innerHeight - height - 4))
    })
  }, [open, x, y, entries])

  useEffect(() => {
    if (!open) return

    const onPointerDown = (event: PointerEvent): void => {
      if (ref.current?.contains(event.target as Node)) return
      close()
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') close()
    }

    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('blur', close)
      window.removeEventListener('resize', close)
    }
  }, [open, close])

  if (!open) return null

  return (
    <div
      ref={ref}
      className="context-menu"
      role="menu"
      style={{ left: placement.left, top: placement.top }}
      onContextMenu={(event) => event.preventDefault()}
    >
      {entries.map((entry) =>
        isSeparator(entry) ? (
          <div key={entry.id} className="context-menu-separator" />
        ) : (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            className="context-menu-item"
            disabled={!entry.enabled}
            // Keep the focus where it was: the action is about to act on it.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              entry.run()
              close()
            }}
          >
            {entry.label}
          </button>
        )
      )}
    </div>
  )
}
