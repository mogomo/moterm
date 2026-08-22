import { describe, expect, it } from 'vitest'
import {
  selectedTextOf,
  selectionRange,
  spliceSelection
} from '../../src/renderer/src/lib/editing.js'

/**
 * Cut and paste in a text field are both "replace the selection", so the awkward
 * cases — a caret with nothing selected, a selection made right-to-left — have
 * to come out right for either of them to.
 */
describe('field selections', () => {
  it('reads the selected text', () => {
    expect(selectedTextOf({ value: 'ssh mo@host', start: 4, end: 11 })).toBe('mo@host')
  })

  it('reads a selection dragged backwards the same as one dragged forwards', () => {
    expect(selectedTextOf({ value: 'ssh mo@host', start: 11, end: 4 })).toBe('mo@host')
    expect(selectionRange({ value: 'ssh mo@host', start: 11, end: 4 })).toEqual({
      start: 4,
      end: 11
    })
  })

  it('treats a bare caret as an empty selection', () => {
    expect(selectedTextOf({ value: 'ssh', start: 2, end: 2 })).toBe('')
  })

  it('keeps out-of-range offsets inside the value', () => {
    expect(selectedTextOf({ value: 'ssh', start: -5, end: 99 })).toBe('ssh')
  })
})

describe('splicing a selection', () => {
  it('pastes over the selection and leaves the caret after the new text', () => {
    expect(spliceSelection({ value: 'cd /old/path', start: 3, end: 12 }, '/new')).toEqual({
      value: 'cd /new',
      caret: 7
    })
  })

  it('inserts at the caret when nothing is selected', () => {
    expect(spliceSelection({ value: 'cd ', start: 3, end: 3 }, '/tmp')).toEqual({
      value: 'cd /tmp',
      caret: 7
    })
  })

  it('cuts by splicing in nothing', () => {
    expect(spliceSelection({ value: 'rm -rf /tmp', start: 3, end: 7 }, '')).toEqual({
      value: 'rm /tmp',
      caret: 3
    })
  })
})
