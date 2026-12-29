import { describe, expect, it } from 'vitest'
import { hexToRgb, hslToRgb, rgbToHex, rgbToHsl } from '../../src/renderer/src/lib/color.js'
import { unfinishedEscape } from '../../src/renderer/src/lib/statement-painter.js'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

describe('colour conversions', () => {
  it('knows the familiar colours', () => {
    expect(rgbToHsl({ r: 255, g: 0, b: 0 })).toEqual({ h: 0, s: 100, l: 50 })
    expect(rgbToHsl(hexToRgb('#0000ff'))).toEqual({ h: 240, s: 100, l: 50 })
    expect(rgbToHsl(hexToRgb('#ffffff'))).toEqual({ h: 0, s: 0, l: 100 })
    expect(rgbToHex(hslToRgb({ h: 120, s: 100, l: 50 }))).toBe('#00ff00')
  })

  it('brings every colour back unchanged', () => {
    for (let n = 0; n < 0x1000000; n += 7919) {
      const hex = `#${n.toString(16).padStart(6, '0')}`
      expect(rgbToHex(hslToRgb(rgbToHsl(hexToRgb(hex))))).toBe(hex)
    }
  })
})

describe('unfinishedEscape', () => {
  it.each(['', 'plain', '\u001b[31mred', '\u001b[0m', '\u001b]7;file:///x\u0007', '\u001b]0;t\u001b\\', '\u001b7', '\u001b(B'])(
    'finds nothing left open in %j',
    (text) => expect(unfinishedEscape('', bytes(text))).toBe('')
  )

  it.each(['\u001b', 'x\u001b[', '\u001b[38;2;1', '\u001b]7;file:///x', '\u001b('])(
    'sees that %j has not ended',
    (text) => expect(unfinishedEscape('', bytes(text))).not.toBe('')
  )

  it('follows one sequence across several chunks', () => {
    let tail = unfinishedEscape('', bytes('ls\u001b'))
    tail = unfinishedEscape(tail, bytes('[3'))
    expect(tail).toBe('\u001b[3')
    expect(unfinishedEscape(tail, bytes('1m'))).toBe('')
  })
})
