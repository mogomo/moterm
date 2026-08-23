/**
 * How fast a transfer is actually going.
 *
 * Dividing the bytes so far by the time so far gives an average over the whole
 * transfer, which is the one number nobody wants: it barely moves once a large
 * file is underway, so a link that has slowed to nothing still reads as fast for
 * minutes. What is wanted is "how fast is it going *now*", which is a rate over
 * the last few seconds and nothing older.
 *
 * So this keeps a short window of samples and measures across it. Old samples
 * fall off the front, which is what lets the number drop when the link does.
 */

/** One reading: the total transferred so far, and when it was taken. */
interface Sample {
  at: number
  bytes: number
}

/**
 * How much history the rate is measured over.
 *
 * Long enough that a chunk arriving in a burst does not read as a spike, short
 * enough that the number is about now rather than about the last minute.
 */
const WINDOW_MS = 3000

export class RateMeter {
  private readonly samples: Sample[] = []

  constructor(private readonly windowMs = WINDOW_MS) {}

  /** Record the running total. Call it as often as progress is reported. */
  note(bytes: number, at: number): void {
    this.samples.push({ at, bytes })
    const cutoff = at - this.windowMs
    // Keep one sample from before the window so a slow transfer, which reports
    // rarely, still has two points to measure between.
    while (this.samples.length > 2 && this.samples[1]!.at < cutoff) this.samples.shift()
  }

  /**
   * Bytes per second across the window, or null when it cannot be said yet.
   *
   * Null rather than zero: one sample is not a rate, and showing "0 B/s" for a
   * transfer that has simply not been running long enough is a lie about the
   * link rather than an admission that the answer is not in yet.
   */
  perSecond(): number | null {
    const first = this.samples[0]
    const last = this.samples[this.samples.length - 1]
    if (!first || !last) return null

    const seconds = (last.at - first.at) / 1000
    if (seconds <= 0) return null

    const bytes = last.bytes - first.bytes
    return bytes < 0 ? null : bytes / seconds
  }
}
