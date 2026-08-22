/**
 * The push a button gives back when it is clicked.
 *
 * `:active` alone is not enough. A click can be over in forty milliseconds, and
 * several of these buttons then go away and talk to a server — so the moment
 * the style would have shown is exactly the moment the pointer is already up
 * and the window is busy. Marking the button instead holds the pressed look for
 * long enough to actually be seen, no matter how quick the click was or how
 * long the work behind it takes.
 */

/** How long the pressed look is held, in milliseconds. */
export const PRESS_HOLD = 220

export function installButtonPress(): () => void {
  const timers = new WeakMap<HTMLElement, number>()

  const onPointerDown = (event: PointerEvent): void => {
    const target = event.target instanceof Element ? event.target : null
    const button = target?.closest<HTMLElement>('button, [data-pressable]')
    if (!button || (button as HTMLButtonElement).disabled) return

    window.clearTimeout(timers.get(button))
    // Removed and re-added so a second click restarts the animation rather
    // than landing inside the first one and showing nothing.
    button.classList.remove('pressed')
    void button.offsetWidth
    button.classList.add('pressed')

    timers.set(
      button,
      window.setTimeout(() => button.classList.remove('pressed'), PRESS_HOLD)
    )
  }

  document.addEventListener('pointerdown', onPointerDown, true)
  return () => document.removeEventListener('pointerdown', onPointerDown, true)
}
