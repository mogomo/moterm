import { useEffect, useRef, useState } from 'react'
import {
  placeTooltip,
  resolveTipTarget,
  TOOLTIP_DELAY,
  type Placement
} from '../lib/tooltip.js'

interface Pending {
  element: HTMLElement
  text: string
}

/**
 * The one tooltip in the window.
 *
 * Mounted once, it watches the pointer rather than any particular control, so
 * every button, row and badge in MOTERM explains itself the same way: rest on
 * it, wait the same short moment, read it in the same box — and that holds for
 * the disabled buttons the browser's own tooltip always skipped.
 */
export function Tooltip(): React.JSX.Element | null {
  const [pending, setPending] = useState<Pending | null>(null)
  const [placement, setPlacement] = useState<Placement | null>(null)
  const boxRef = useRef<HTMLDivElement | null>(null)
  // What the pointer was last resolved to, so resting on one control is not
  // re-resolved on every mousemove it produces.
  const hovered = useRef<HTMLElement | null>(null)

  useEffect(() => {
    const forget = (): void => {
      hovered.current = null
      setPending(null)
      setPlacement(null)
    }

    const onPointerMove = (event: PointerEvent): void => {
      // elementFromPoint, not event.target: a disabled control never becomes an
      // event target, and it is precisely the one whose tooltip is needed.
      const target = resolveTipTarget(document.elementFromPoint(event.clientX, event.clientY))

      if (target && target.element === hovered.current) {
        // Still the same control — but its label may have changed under the
        // pointer, as a toggle's does the moment it is clicked.
        setPending((current) =>
          current && current.text === target.text ? current : { ...target }
        )
        return
      }

      hovered.current = target?.element ?? null
      setPlacement(null)
      setPending(target ? { ...target } : null)
    }

    // Anything that means the pointer is no longer simply resting somewhere.
    document.addEventListener('pointermove', onPointerMove, { passive: true })
    document.addEventListener('pointerdown', forget, true)
    document.addEventListener('wheel', forget, { capture: true, passive: true })
    document.addEventListener('keydown', forget, true)
    document.addEventListener('dragstart', forget, true)
    window.addEventListener('blur', forget)

    return () => {
      document.removeEventListener('pointermove', onPointerMove)
      document.removeEventListener('pointerdown', forget, true)
      document.removeEventListener('wheel', forget, true)
      document.removeEventListener('keydown', forget, true)
      document.removeEventListener('dragstart', forget, true)
      window.removeEventListener('blur', forget)
    }
  }, [])

  // The same pause before every tooltip, however the pointer got there.
  useEffect(() => {
    if (!pending) return
    const timer = window.setTimeout(() => {
      // Measured while it is in the DOM but still invisible, so the box is
      // never seen anywhere other than where it belongs.
      const box = boxRef.current
      const size = box
        ? { width: box.offsetWidth, height: box.offsetHeight }
        : { width: 0, height: 0 }
      setPlacement(
        placeTooltip(pending.element.getBoundingClientRect(), size, {
          width: window.innerWidth,
          height: window.innerHeight
        })
      )
    }, TOOLTIP_DELAY)
    return () => window.clearTimeout(timer)
  }, [pending])

  if (!pending) return null

  return (
    <div
      ref={boxRef}
      className={`tooltip ${placement ? `visible tooltip-${placement.side}` : ''}`}
      role="tooltip"
      style={{ left: `${placement?.left ?? 0}px`, top: `${placement?.top ?? 0}px` }}
    >
      {pending.text}
    </div>
  )
}
