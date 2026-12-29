import { describe, expect, it } from 'vitest'
import { rectInFrame, videoSize } from '../../src/renderer/src/lib/pane-recorder.js'

describe('rectInFrame', () => {
  const pane = { x: 220, y: 40, width: 800, height: 600 }
  const window = { width: 1280, height: 800 }

  it('scales to the frame and stays inside the pane', () => {
    expect(rectInFrame(pane, window, { width: 2560, height: 1600 })).toEqual({
      x: 444,
      y: 84,
      width: 1592,
      height: 1192
    })
  })

  it('rounds inwards, so no neighbour shows at the edge', () => {
    const rect = rectInFrame({ ...pane, x: 220.3, width: 799.5 }, window, window)
    expect(rect.x).toBeGreaterThanOrEqual(222.3)
    expect(rect.x + rect.width).toBeLessThanOrEqual(220.3 + 799.5 - 2)
  })

  it('allows for the margins once the window has another shape', () => {
    // Twice as wide as the frame: half scale, with 200 left over above and below.
    const rect = rectInFrame(pane, { width: 2560, height: 800 }, { width: 1280, height: 800 })
    expect(rect).toEqual({ x: 111, y: 221, width: 398, height: 298 })
  })
})

describe('videoSize', () => {
  it('is even in both directions', () => {
    expect(videoSize({ width: 1593, height: 1191 })).toEqual({ width: 1592, height: 1190 })
  })

  it('fits a very large pane into what H.264 allows, in proportion', () => {
    const { width, height } = videoSize({ width: 5000, height: 2700 })
    expect(width).toBeLessThanOrEqual(4096)
    expect(height).toBeLessThanOrEqual(2304)
    expect(width / height).toBeCloseTo(5000 / 2700, 2)
  })
})
