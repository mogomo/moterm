import { beforeEach, describe, expect, it } from 'vitest'
import { isDragOver, useFileDrag } from '../../src/renderer/src/state/file-drag.js'

/**
 * A drag that ends has to leave nothing behind.
 *
 * Every terminal pane wears an overlay for as long as a drag is in flight, so a
 * drag state that survives its drag leaves the whole window covered in
 * overlays that will not go away — and the app looking permanently mid-gesture.
 * A drag can end in a lot of ways: dropped, cancelled with Escape, taken to
 * another application, or simply abandoned outside the window where nothing
 * reports it at all. Each of them clears this, and clears all of it.
 */

const CLEAN = { active: false, mode: null, origin: null, overSessionId: null }

const origin = { connectionId: 'c-1', paths: ['/srv/a.txt'], label: 'a.txt' }

function stateNow(): typeof CLEAN {
  const { active, mode, origin: source, overSessionId } = useFileDrag.getState()
  return { active, mode, origin: source, overSessionId } as typeof CLEAN
}

describe('the state of a file drag', () => {
  beforeEach(() => useFileDrag.getState().end())

  it('starts clean', () => {
    expect(stateNow()).toEqual(CLEAN)
  })

  it('remembers what is being dragged and where the pointer is', () => {
    useFileDrag.getState().begin(origin, 'pointer')
    useFileDrag.getState().hover('s1')

    expect(useFileDrag.getState().active).toBe(true)
    expect(useFileDrag.getState().origin).toEqual(origin)
    expect(isDragOver('s1')).toBe(true)
    expect(isDragOver('s2')).toBe(false)
  })

  it('leaves nothing behind when the drag ends', () => {
    useFileDrag.getState().begin(origin, 'pointer')
    useFileDrag.getState().hover('s1')
    useFileDrag.getState().end()

    expect(stateNow()).toEqual(CLEAN)
    expect(isDragOver('s1')).toBe(false)
  })

  it('is clean after ending twice, which is what a drop then a dragend is', () => {
    useFileDrag.getState().begin(origin, 'native')
    useFileDrag.getState().end()
    useFileDrag.getState().end()
    expect(stateNow()).toEqual(CLEAN)
  })

  it('ignores a pointer position reported after the drag is over', () => {
    useFileDrag.getState().begin(origin, 'pointer')
    useFileDrag.getState().end()
    // A move can still be in the queue when the button comes up. Acting on it
    // would light up a pane for a drag that no longer exists.
    useFileDrag.getState().hover('s1')
    expect(stateNow()).toEqual(CLEAN)
  })

  it('does not touch the store when the pointer stays over the same pane', () => {
    useFileDrag.getState().begin(origin, 'native')
    useFileDrag.getState().hover('s1')
    const settled = useFileDrag.getState()

    // A drag fires many times a second while it is over one pane. Writing the
    // same answer back each time would re-render every pane in the window at
    // pointer rate — which is the flicker this state exists to avoid.
    useFileDrag.getState().hover('s1')
    useFileDrag.getState().hover('s1')
    expect(useFileDrag.getState()).toBe(settled)
  })

  it('keeps what it knows when a drag already under way announces itself again', () => {
    // A native drag says "I am here" on every move; only the first one is
    // allowed to reset which pane the pointer was over.
    useFileDrag.getState().begin(origin, 'native')
    useFileDrag.getState().hover('s1')
    useFileDrag.getState().begin(null, 'native')

    expect(useFileDrag.getState().overSessionId).toBe('s1')
    expect(useFileDrag.getState().origin).toEqual(origin)
  })

  it('lets a drag MOTERM runs itself take over from the browser', () => {
    useFileDrag.getState().begin(null, 'native')
    useFileDrag.getState().begin(origin, 'pointer')

    expect(useFileDrag.getState().mode).toBe('pointer')
    expect(useFileDrag.getState().origin).toEqual(origin)
  })
})
