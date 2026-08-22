import { describe, expect, it } from 'vitest'
import {
  placeTooltip,
  TOOLTIP_GAP,
  TOOLTIP_MARGIN
} from '../../src/renderer/src/lib/tooltip.js'

const VIEWPORT = { width: 1200, height: 800 }
const TIP = { width: 200, height: 40 }

function anchor(left: number, top: number, width = 80, height = 24): {
  left: number
  top: number
  right: number
  bottom: number
  width: number
  height: number
} {
  return { left, top, right: left + width, bottom: top + height, width, height }
}

/**
 * Every tooltip in MOTERM is placed by this one function, so wherever the
 * control is — a toolbar button at the top, a row at the bottom of the file
 * list, something hard against either edge — the box has to end up on screen
 * and pointing at the right thing.
 */
describe('placing a tooltip', () => {
  it('sits just under the control, centred on it', () => {
    const placed = placeTooltip(anchor(500, 100), TIP, VIEWPORT)
    expect(placed.side).toBe('below')
    expect(placed.top).toBe(100 + 24 + TOOLTIP_GAP)
    expect(placed.left).toBe(500 + 40 - 100)
  })

  it('goes above the control when there is no room underneath', () => {
    const placed = placeTooltip(anchor(500, 760), TIP, VIEWPORT)
    expect(placed.side).toBe('above')
    expect(placed.top).toBe(760 - TOOLTIP_GAP - TIP.height)
  })

  it('stays below when there is no room either way, rather than off the top', () => {
    // A tall control in a short window: neither side fits, and being cut off at
    // the bottom is recoverable in a way that being off the top is not.
    const placed = placeTooltip(anchor(10, 0, 80, 780), TIP, VIEWPORT)
    expect(placed.side).toBe('below')
    expect(placed.top).toBeGreaterThanOrEqual(0)
  })

  it('never hangs off either side of the window', () => {
    const left = placeTooltip(anchor(0, 100), TIP, VIEWPORT)
    expect(left.left).toBe(TOOLTIP_MARGIN)

    const right = placeTooltip(anchor(1180, 100), TIP, VIEWPORT)
    expect(right.left + TIP.width).toBeLessThanOrEqual(VIEWPORT.width - TOOLTIP_MARGIN)
  })

  it('keeps a tooltip wider than the window at the left margin', () => {
    const placed = placeTooltip(anchor(100, 100), { width: 2000, height: 40 }, VIEWPORT)
    expect(placed.left).toBe(TOOLTIP_MARGIN)
  })
})
