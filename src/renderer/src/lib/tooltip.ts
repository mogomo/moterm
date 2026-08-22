/**
 * One tooltip, for every control in the window.
 *
 * The browser's own tooltip is nearly right and inconsistently wrong: it never
 * appears over a *disabled* control — which is exactly when a button most needs
 * to explain itself — its delay changes depending on where the pointer came
 * from, and it is drawn by the OS in a style that belongs to no theme. Half the
 * controls here are disabled half the time, so half the tooltips never showed.
 *
 * So the hover is tracked here instead. A `title` is claimed the first time the
 * pointer finds the element it is on — moved to `data-tip`, where nothing else
 * will act on it — and from then on every tooltip in the app appears after the
 * same pause, in the same place, whether the control is enabled or not.
 */

/** How long the pointer has to rest on something before it explains itself. */
export const TOOLTIP_DELAY = 450

/** Distance between the control and the tooltip pointing at it. */
export const TOOLTIP_GAP = 6

/** Kept clear of the window edges so a tooltip is never half off-screen. */
export const TOOLTIP_MARGIN = 8

export interface TipTarget {
  element: HTMLElement
  text: string
}

export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
}

export interface Placement {
  left: number
  top: number
  /** Which side of the control the tooltip ended up on. */
  side: 'above' | 'below'
}

/**
 * The tip an element offers, taking over its `title` if it still has one.
 *
 * Moving the attribute is what stops the OS tooltip appearing on top of ours.
 * React writes `title` back whenever the value it renders changes, so this can
 * happen more than once for the same element and has to stay idempotent.
 */
export function claimTip(element: HTMLElement): string {
  const native = element.getAttribute('title')
  if (native !== null) {
    element.removeAttribute('title')
    // An empty title is a deliberate "say nothing", so it is honoured as one.
    if (native) element.dataset['tip'] = native
    else delete element.dataset['tip']
  }
  return element.dataset['tip'] ?? ''
}

/**
 * The nearest thing above `node` with something to say.
 *
 * `elementFromPoint` is what finds the node, because a disabled button swallows
 * its own pointer events — the events that would otherwise report the hover
 * never fire on it, and never bubble either.
 */
export function resolveTipTarget(node: Element | null): TipTarget | null {
  let element: HTMLElement | null = node instanceof HTMLElement ? node : null
  while (element) {
    const text = claimTip(element)
    if (text) return { element, text }
    element = element.parentElement
  }
  return null
}

/**
 * Where the tooltip goes: centred under the control, or above it when there is
 * no room below, and always inside the window.
 */
export function placeTooltip(
  anchor: Rect,
  tip: { width: number; height: number },
  viewport: { width: number; height: number }
): Placement {
  const below = anchor.bottom + TOOLTIP_GAP
  const above = anchor.top - TOOLTIP_GAP - tip.height

  // Below unless it would be clipped there and there is room the other way.
  const side: Placement['side'] =
    below + tip.height + TOOLTIP_MARGIN > viewport.height && above >= TOOLTIP_MARGIN
      ? 'above'
      : 'below'

  const centred = anchor.left + anchor.width / 2 - tip.width / 2
  const maxLeft = Math.max(TOOLTIP_MARGIN, viewport.width - tip.width - TOOLTIP_MARGIN)
  const left = Math.min(Math.max(TOOLTIP_MARGIN, centred), maxLeft)

  const top = side === 'above' ? Math.max(TOOLTIP_MARGIN, above) : below
  return { left, top, side }
}
