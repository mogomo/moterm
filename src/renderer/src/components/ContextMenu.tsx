import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  isHeading,
  isSeparator,
  isSubmenu,
  useContextMenu,
  type MenuEntry
} from '../state/context-menu.js'

/**
 * The right-click menu.
 *
 * It is drawn by the app rather than by the system because what it can offer
 * depends on things only the renderer knows — whether a terminal has a
 * selection, whether the file under the pointer has a remote path worth
 * copying, which terminals are open and where they are — and because a native
 * popup would take the keyboard away from the terminal underneath it.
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
      if (event.key !== 'Escape') return
      // This Escape was for the menu. A shell that got it as well would take the
      // next key for Alt and that key — and Enter would not run the command.
      event.preventDefault()
      event.stopPropagation()
      close()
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
      <MenuItems entries={entries} onChose={close} />
    </div>
  )
}

/** One level of the menu. A submenu renders the same component again. */
function MenuItems({
  entries,
  onChose
}: {
  entries: MenuEntry[]
  onChose: () => void
}): React.JSX.Element {
  /** The submenu that is open, if any. Only ever one at a time. */
  const [openId, setOpenId] = useState<string | null>(null)

  return (
    <>
      {entries.map((entry) => {
        if (isSeparator(entry)) {
          return <div key={entry.id} className="context-menu-separator" />
        }

        if (isHeading(entry)) {
          return (
            <div key={entry.id} className="context-menu-heading">
              {entry.heading}
            </div>
          )
        }

        if (isSubmenu(entry)) {
          const showing = openId === entry.id
          return (
            <div
              key={entry.id}
              className="context-menu-nest"
              onMouseEnter={() => setOpenId(entry.id)}
              onMouseLeave={() => setOpenId((current) => (current === entry.id ? null : current))}
            >
              <button
                type="button"
                role="menuitem"
                aria-haspopup="menu"
                aria-expanded={showing}
                className={`context-menu-item ${showing ? 'open' : ''}`}
                disabled={!entry.enabled}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => setOpenId(showing ? null : entry.id)}
              >
                {entry.label}
                <span className="context-menu-arrow">▸</span>
              </button>

              {showing && entry.enabled && (
                <div className="context-menu context-menu-flyout" role="menu">
                  <MenuItems entries={entry.entries} onChose={onChose} />
                </div>
              )}
            </div>
          )
        }

        return (
          <button
            key={entry.id}
            type="button"
            role="menuitem"
            className="context-menu-item"
            disabled={!entry.enabled}
            title={entry.detail}
            // Keep the focus where it was: the action is about to act on it.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              entry.run()
              onChose()
            }}
          >
            <span className="context-menu-label">{entry.label}</span>
            {entry.detail && <span className="context-menu-detail">{entry.detail}</span>}
          </button>
        )
      })}
    </>
  )
}
