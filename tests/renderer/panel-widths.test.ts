import { beforeEach, describe, expect, it } from 'vitest'
import {
  clampPanelWidth,
  MIN_WORKSPACE_WIDTH,
  PANEL_LIMITS,
  useLayout
} from '../../src/renderer/src/state/layout.js'

/**
 * A divider may be dragged anywhere, but a panel may not end up anywhere: the
 * terminals keep their room, and a width that survives a restart has to be one
 * the app would have allowed in the first place.
 */
beforeEach(() => {
  useLayout.setState({
    sidebarWidth: PANEL_LIMITS.sidebar.default,
    sftpWidth: PANEL_LIMITS.sftp.default
  })
})

const roomy = { windowWidth: 1600, otherPanelWidth: 0 }

describe('clampPanelWidth', () => {
  it('takes the width asked for when there is room for it', () => {
    expect(clampPanelWidth(400, PANEL_LIMITS.sftp, roomy)).toBe(400)
  })

  it('holds the panel to its own range', () => {
    expect(clampPanelWidth(10, PANEL_LIMITS.sidebar, roomy)).toBe(PANEL_LIMITS.sidebar.min)
    expect(clampPanelWidth(5000, PANEL_LIMITS.sidebar, roomy)).toBe(PANEL_LIMITS.sidebar.max)
  })

  it('leaves the terminal area its minimum, whatever the drag asked for', () => {
    const room = { windowWidth: 1000, otherPanelWidth: 244 }
    const width = clampPanelWidth(900, PANEL_LIMITS.sftp, room)
    expect(width).toBe(1000 - 244 - MIN_WORKSPACE_WIDTH)
    expect(room.windowWidth - room.otherPanelWidth - width).toBeGreaterThanOrEqual(
      MIN_WORKSPACE_WIDTH
    )
  })

  it('falls back to the panel minimum on a window too narrow to please anyone', () => {
    expect(
      clampPanelWidth(500, PANEL_LIMITS.sftp, { windowWidth: 400, otherPanelWidth: 200 })
    ).toBe(PANEL_LIMITS.sftp.min)
  })

  it('rounds to whole pixels, so a drag never stores a fraction', () => {
    expect(clampPanelWidth(320.4, PANEL_LIMITS.sftp, roomy)).toBe(320)
  })
})

/**
 * What a narrow window may and may not do.
 *
 * Squeezing the panels while there is no room for them is right; *remembering*
 * the squeeze is not — a window tiled to half the screen and put back must
 * leave the dividers where the user left them.
 */
describe('a window too narrow for the chosen widths', () => {
  const chosen = { sidebarWidth: 300, sftpWidth: 520 }

  const shown = (windowWidth: number): { sidebarWidth: number; sftpWidth: number } => {
    const sftpWidth = clampPanelWidth(chosen.sftpWidth, PANEL_LIMITS.sftp, {
      windowWidth,
      otherPanelWidth: chosen.sidebarWidth
    })
    const sidebarWidth = clampPanelWidth(chosen.sidebarWidth, PANEL_LIMITS.sidebar, {
      windowWidth,
      otherPanelWidth: sftpWidth
    })
    return { sidebarWidth, sftpWidth }
  }

  it('shows both panels at their chosen widths when the window is wide', () => {
    expect(shown(1600)).toEqual(chosen)
  })

  it('squeezes them when the window cannot hold them', () => {
    const narrow = shown(815)
    expect(narrow.sftpWidth).toBeLessThan(chosen.sftpWidth)
    expect(narrow.sidebarWidth).toBeLessThanOrEqual(chosen.sidebarWidth)
  })

  it('gives them straight back when the window is wide again', () => {
    shown(815)
    expect(shown(1600)).toEqual(chosen)
  })

  it('never lets a squeeze reach the widths that get saved', () => {
    useLayout.getState().adoptWidths(chosen)
    shown(700)
    shown(500)
    expect(useLayout.getState().sidebarWidth).toBe(chosen.sidebarWidth)
    expect(useLayout.getState().sftpWidth).toBe(chosen.sftpWidth)
  })
})

describe('the layout store', () => {
  it('records the width a drag settles on', () => {
    const taken = useLayout.getState().resizePanel('sftp', 420, roomy)
    expect(taken).toBe(420)
    expect(useLayout.getState().sftpWidth).toBe(420)
  })

  it('does not let a drag of one divider move the other panel', () => {
    useLayout.getState().resizePanel('sidebar', 300, roomy)
    expect(useLayout.getState().sftpWidth).toBe(PANEL_LIMITS.sftp.default)
  })

  it('holds saved widths to the allowed range when they are read back', () => {
    useLayout.getState().adoptWidths({ sidebarWidth: 9000, sftpWidth: 4 })
    expect(useLayout.getState().sidebarWidth).toBe(PANEL_LIMITS.sidebar.max)
    expect(useLayout.getState().sftpWidth).toBe(PANEL_LIMITS.sftp.min)
  })
})
