import { beforeEach, describe, expect, it } from 'vitest'
import { useMultiExec } from '../../src/renderer/src/state/multiexec.js'
import type { MultiExecState } from '../../src/shared/types.js'

/**
 * The exclusion opt-out is a safety feature: a terminal the user has ticked
 * "Exclude from Multi-Exec" on must never end up in the target set that reaches
 * the main process, whichever route the targets were chosen by. These tests
 * record every state the store pushes across the bridge and assert on it.
 */
const pushed: MultiExecState[] = []

beforeEach(() => {
  pushed.length = 0
  ;(globalThis as unknown as { window: unknown }).window = {
    moterm: {
      multiExec: {
        set: async (state: MultiExecState) => {
          pushed.push(structuredClone(state))
        },
        broadcast: async () => {}
      }
    }
  }
  useMultiExec.setState({
    enabled: false,
    targets: [],
    excluded: [],
    history: [],
    log: [],
    paneFocused: false
  })
})

const last = (): MultiExecState => pushed[pushed.length - 1] as MultiExecState
const live = (): string[] => useMultiExec.getState().activeTargets()

describe('Multi-Exec target selection', () => {
  it('arms every open session when nothing is chosen yet', async () => {
    await useMultiExec.getState().toggle(['a', 'b', 'c'])

    expect(useMultiExec.getState().enabled).toBe(true)
    expect(last().targets).toEqual(['a', 'b', 'c'])
  })

  it('leaves an excluded session out when arming', async () => {
    await useMultiExec.getState().setExcluded('b', true)
    await useMultiExec.getState().toggle(['a', 'b', 'c'])

    expect(last().targets).toEqual(['a', 'c'])
  })

  it('drops a session from the live target set the moment it is excluded', async () => {
    await useMultiExec.getState().toggle(['a', 'b'])
    expect(last().targets).toEqual(['a', 'b'])

    await useMultiExec.getState().setExcluded('a', true)

    expect(live()).toEqual(['b'])
    expect(last()).toEqual({ enabled: true, targets: ['b'] })
    expect(useMultiExec.getState().isTarget('a')).toBe(false)
  })

  it('refuses to re-target an excluded session', async () => {
    await useMultiExec.getState().toggle(['a', 'b'])
    await useMultiExec.getState().setExcluded('a', true)

    const before = pushed.length

    await useMultiExec.getState().toggleTarget('a')
    await useMultiExec.getState().setTargets(['a', 'b'])

    expect(live()).toEqual(['b'])
    // Nothing pushed after the exclusion may name it again.
    expect(pushed.slice(before).every((state) => !state.targets.includes('a'))).toBe(true)
  })

  it('puts a session back into the live broadcast the moment the tick is cleared', async () => {
    // The reported bug: excluding worked, but clearing the box left the
    // terminal out for good, because the session had been deleted from the
    // chosen set rather than filtered out of it.
    await useMultiExec.getState().toggle(['a', 'b', 'c'])

    await useMultiExec.getState().setExcluded('b', true)
    expect(last().targets).toEqual(['a', 'c'])
    expect(useMultiExec.getState().isTarget('b')).toBe(false)

    await useMultiExec.getState().setExcluded('b', false)

    expect(last().targets).toEqual(['a', 'b', 'c'])
    expect(useMultiExec.getState().isTarget('b')).toBe(true)
  })

  it('follows the tick however many times it is flipped', async () => {
    await useMultiExec.getState().toggle(['a', 'b'])

    for (let round = 0; round < 3; round += 1) {
      await useMultiExec.getState().setExcluded('a', true)
      expect(last().targets).toEqual(['b'])
      expect(useMultiExec.getState().isTarget('a')).toBe(false)

      await useMultiExec.getState().setExcluded('a', false)
      expect(last().targets).toEqual(['a', 'b'])
      expect(useMultiExec.getState().isTarget('a')).toBe(true)
    }
  })

  it('brings back a session that was excluded before it was ever armed', async () => {
    await useMultiExec.getState().setExcluded('a', true)
    await useMultiExec.getState().toggle(['a', 'b'])
    expect(last().targets).toEqual(['b'])

    await useMultiExec.getState().setExcluded('a', false)

    expect(last().targets).toEqual(['a', 'b'])
  })

  it('survives a disarm and re-arm while the tick is still set', async () => {
    await useMultiExec.getState().toggle(['a', 'b'])
    await useMultiExec.getState().setExcluded('a', true)
    await useMultiExec.getState().disable()
    await useMultiExec.getState().toggle(['a', 'b'])

    // Still excluded, so still out — but not forgotten, so still restorable.
    expect(last().targets).toEqual(['b'])

    await useMultiExec.getState().setExcluded('a', false)
    expect(last().targets).toEqual(['a', 'b'])
  })

  it('does not turn "arm with everything" into "arm with one" when a tick is cleared', async () => {
    // Nothing has been chosen and nothing is armed: ticking and clearing the
    // box in a pane must leave the choice empty, which is what means "all".
    await useMultiExec.getState().setExcluded('a', true)
    await useMultiExec.getState().setExcluded('a', false)

    await useMultiExec.getState().toggle(['a', 'b', 'c'])

    expect(last().targets).toEqual(['a', 'b', 'c'])
  })

  it('forgets exclusions for sessions that have closed', async () => {
    await useMultiExec.getState().setExcluded('a', true)
    await useMultiExec.getState().toggle(['a', 'b'])

    useMultiExec.getState().prune(['b'])

    expect(useMultiExec.getState().excluded).toEqual([])
    expect(useMultiExec.getState().targets).toEqual(['b'])
  })
})
