import { describe, expect, it } from 'vitest'
import { RateMeter } from '../src/main/sftp/rate.js'

/**
 * "How fast is this going" has to mean *now*.
 *
 * Bytes-so-far over time-so-far is an average across the whole transfer, and it
 * is the one number nobody wants: a large file that started fast still reads as
 * fast minutes after the link has died. The number people are actually asking
 * for — is this going to take all afternoon — is a rate over the last few
 * seconds and nothing older.
 */
describe('measuring a transfer speed', () => {
  it('says nothing at all until there are two readings', () => {
    const meter = new RateMeter()
    expect(meter.perSecond()).toBeNull()

    meter.note(0, 1000)
    // One reading is a position, not a speed. Answering "0 B/s" here would be a
    // claim about the link rather than an admission that it is too early.
    expect(meter.perSecond()).toBeNull()
  })

  it('measures across the readings it has', () => {
    const meter = new RateMeter()
    meter.note(0, 1000)
    meter.note(1_000_000, 2000)
    expect(meter.perSecond()).toBe(1_000_000)
  })

  it('reports the recent rate, not the average since the start', () => {
    // A megabyte a second for two seconds, then nothing for two more. The
    // average is 500 KB/s; what is actually happening is nothing.
    const meter = new RateMeter(3000)
    meter.note(0, 0)
    meter.note(1_000_000, 1000)
    meter.note(2_000_000, 2000)
    expect(meter.perSecond()).toBe(1_000_000)

    meter.note(2_000_000, 3000)
    meter.note(2_000_000, 4000)
    // The fast samples have fallen out of the window; the answer follows.
    expect(meter.perSecond()!).toBeLessThan(1_000_000)
    meter.note(2_000_000, 5000)
    meter.note(2_000_000, 6000)
    expect(meter.perSecond()).toBe(0)
  })

  it('keeps enough history for a transfer that reports rarely', () => {
    // A slow link can go a long time between progress callbacks. Dropping every
    // sample older than the window would leave one reading and no answer.
    const meter = new RateMeter(3000)
    meter.note(0, 0)
    meter.note(50_000, 10_000)
    expect(meter.perSecond()).toBe(5000)
  })

  it('does not divide by a zero-length window', () => {
    const meter = new RateMeter()
    meter.note(0, 5000)
    meter.note(100, 5000)
    expect(meter.perSecond()).toBeNull()
  })

  it('refuses to report a total that went backwards', () => {
    // Not something a transfer does, but a negative speed on screen would be
    // worse than no speed at all.
    const meter = new RateMeter()
    meter.note(1000, 1000)
    meter.note(500, 2000)
    expect(meter.perSecond()).toBeNull()
  })
})
