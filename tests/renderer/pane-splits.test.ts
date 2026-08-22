import { beforeEach, describe, expect, it } from 'vitest'
import { paneGroups, useLayout } from '../../src/renderer/src/state/layout.js'

/**
 * Splitting has to hold two rules: a pane that shares a tab never gets a tab of
 * its own, and closing panes always leaves a tab that still leads something.
 */
beforeEach(() => {
  useLayout.setState({ sidebarOpen: true, overview: false, splits: {} })
})

const groups = (ids: string[]): ReturnType<typeof paneGroups> =>
  paneGroups(ids, useLayout.getState().splits)

describe('pane groups', () => {
  it('gives every session its own tab until something is split', () => {
    expect(groups(['a', 'b'])).toEqual([
      { leaderId: 'a', direction: 'row', members: ['a'] },
      { leaderId: 'b', direction: 'row', members: ['b'] }
    ])
  })

  it('puts a split pane in its source tab and not in one of its own', () => {
    useLayout.getState().split('a', 'c', 'row')

    expect(groups(['a', 'b', 'c'])).toEqual([
      { leaderId: 'a', direction: 'row', members: ['a', 'c'] },
      { leaderId: 'b', direction: 'row', members: ['b'] }
    ])
  })

  it('splits a pane that is itself in a split, keeping the order', () => {
    useLayout.getState().split('a', 'b', 'row')
    useLayout.getState().split('a', 'c', 'column')

    expect(groups(['a', 'b', 'c'])).toEqual([
      { leaderId: 'a', direction: 'column', members: ['a', 'c', 'b'] }
    ])
  })

  it('leaves a pane out until its session actually exists', () => {
    // The split is recorded the moment the shell is requested, which is before
    // the session event arrives. The tab must not claim it until it does.
    useLayout.getState().split('a', 'b', 'row')

    expect(groups(['a'])).toEqual([{ leaderId: 'a', direction: 'row', members: ['a'] }])
    expect(groups(['a', 'b'])[0]?.members).toEqual(['a', 'b'])
  })

  it('hands the tab to a survivor when the leading pane closes', () => {
    useLayout.getState().split('a', 'b', 'column')
    useLayout.getState().split('b', 'c', 'column')

    useLayout.getState().forget(['a'])

    expect(useLayout.getState().leaderOf('c')).toBe('b')
    expect(groups(['b', 'c'])).toEqual([
      { leaderId: 'b', direction: 'column', members: ['b', 'c'] }
    ])
  })

  it('is no longer a split once one pane is left', () => {
    useLayout.getState().split('a', 'b', 'row')
    useLayout.getState().forget(['b'])

    expect(useLayout.getState().splits).toEqual({})
    expect(groups(['a'])).toEqual([{ leaderId: 'a', direction: 'row', members: ['a'] }])
  })

  it('forgets a whole tab that is closed pane by pane', () => {
    useLayout.getState().split('a', 'b', 'row')
    useLayout.getState().forget(['a', 'b'])

    expect(useLayout.getState().splits).toEqual({})
    expect(groups([])).toEqual([])
  })

  it('refuses to place the same pane in a tab twice', () => {
    useLayout.getState().split('a', 'b', 'row')
    useLayout.getState().split('a', 'b', 'row')

    expect(useLayout.getState().membersOf('a')).toEqual(['a', 'b'])
  })
})
