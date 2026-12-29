/**
 * Records one terminal pane to MP4.
 *
 * The window captures itself — no other app, no screen-recording permission —
 * and only the part of each frame that the terminal occupies is copied to the
 * canvas the video is made from. The sidebar, the tabs and the strip under the
 * pane never reach the file.
 */

const FRAME_RATE = 30
/** High profile, level 5.1: what every player, phone and YouTube accepts. */
const FORMAT = 'video/mp4;codecs=avc1.640033'
/** The largest frame that level allows. */
const MAX_WIDTH = 4096
const MAX_HEIGHT = 2304
/** Left out on every side: the outline of the focused pane in a split. */
const INSET = 2
/** How long a pane has to be back on screen before it is copied again. */
const SETTLE = 200

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Where a part of the window is in a captured frame, in whole pixels and never
 * reaching outside that part.
 *
 * A window resized during the capture is fitted into frames of the first size,
 * centred, so the scale and the margins are worked out for every frame.
 */
export function rectInFrame(
  part: Rect,
  window: { width: number; height: number },
  frame: { width: number; height: number }
): Rect {
  const scale = Math.min(frame.width / window.width, frame.height / window.height)
  const left = (frame.width - window.width * scale) / 2
  const top = (frame.height - window.height * scale) / 2
  const x = Math.ceil(left + (part.x + INSET) * scale)
  const y = Math.ceil(top + (part.y + INSET) * scale)
  return {
    x,
    y,
    width: Math.floor(left + (part.x + part.width - INSET) * scale) - x,
    height: Math.floor(top + (part.y + part.height - INSET) * scale) - y
  }
}

/** The video's size for a pane: even, as H.264 needs, and within its limits. */
export function videoSize(pane: { width: number; height: number }): {
  width: number
  height: number
} {
  const scale = Math.min(1, MAX_WIDTH / pane.width, MAX_HEIGHT / pane.height)
  const even = (value: number): number => Math.max(2, Math.floor((value * scale) / 2) * 2)
  return { width: even(pane.width), height: even(pane.height) }
}

export class PaneRecorder {
  private recorder: MediaRecorder | null = null
  private drawing: ReturnType<typeof setInterval> | undefined
  private saved: Promise<void> = Promise.resolve()
  private fail: (reason: Error) => void = () => {}
  /** Rejects if recording breaks off by itself; never resolves. */
  readonly failed = new Promise<never>((_resolve, reject) => {
    this.fail = reject
  })

  private constructor(
    private readonly stream: MediaStream,
    private readonly video: HTMLVideoElement
  ) {
    // Whoever waits for it hears of it; nobody waiting is not an error.
    this.failed.catch(() => {})
  }

  /** Has to follow a click, or the browser engine refuses. */
  static async open(): Promise<PaneRecorder> {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      audio: false,
      video: {
        frameRate: FRAME_RATE,
        width: { ideal: window.innerWidth * window.devicePixelRatio },
        height: { ideal: window.innerHeight * window.devicePixelRatio }
      }
    })
    const video = document.createElement('video')
    video.muted = true
    video.srcObject = stream
    await video.play()
    return new PaneRecorder(stream, video)
  }

  /** Record `host` until `stop`, handing over the file piece by piece. */
  start(host: HTMLElement, background: string, save: (piece: Uint8Array) => Promise<void>): void {
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { alpha: false })
    if (!context) throw new Error('The video could not be drawn.')

    const source = (): Rect =>
      rectInFrame(
        host.getBoundingClientRect(),
        { width: window.innerWidth, height: window.innerHeight },
        { width: this.video.videoWidth, height: this.video.videoHeight }
      )
    const { width, height } = videoSize(source())
    canvas.width = width
    canvas.height = height

    let hiddenAt = -Infinity
    const draw = (): void => {
      const now = performance.now()
      // Another tab is in front, in the very same place. Its contents are not
      // part of this demo, so the picture holds still until this one is back.
      if (!host.checkVisibility({ visibilityProperty: true })) hiddenAt = now
      const from = source()
      if (now - hiddenAt >= SETTLE && from.width > 0 && from.height > 0) {
        // A pane that changed size is fitted into the video, top left.
        const fit = Math.min(width / from.width, height / from.height)
        const same = Math.abs(from.width - width) < 2 && Math.abs(from.height - height) < 2
        if (same) {
          context.drawImage(this.video, from.x, from.y, width, height, 0, 0, width, height)
          return
        }
        context.fillStyle = background
        context.fillRect(0, 0, width, height)
        context.drawImage(
          this.video,
          from.x,
          from.y,
          from.width,
          from.height,
          0,
          0,
          from.width * fit,
          from.height * fit
        )
        return
      }
      // Still a frame: a video is as long as the time to its last one.
      context.drawImage(canvas, 0, 0)
    }
    context.fillStyle = background
    context.fillRect(0, 0, width, height)
    draw()
    this.drawing = setInterval(draw, 1000 / FRAME_RATE)

    // The last of these is in the standard but not yet in TypeScript's types.
    const options: MediaRecorderOptions & { videoKeyFrameIntervalDuration: number } = {
      mimeType: FORMAT,
      videoBitsPerSecond: Math.min(16e6, Math.max(4e6, width * height * 2)),
      videoKeyFrameIntervalDuration: 2000
    }
    const recorder = new MediaRecorder(canvas.captureStream(FRAME_RATE), options)
    recorder.ondataavailable = ({ data }) => {
      if (data.size === 0) return
      this.saved = this.saved.then(async () => save(new Uint8Array(await data.arrayBuffer())))
      this.saved.catch(this.fail)
    }
    recorder.onerror = () => this.fail(new Error('The video encoder stopped.'))
    this.stream.getVideoTracks()[0]?.addEventListener('ended', () =>
      this.fail(new Error('The window could no longer be recorded.'))
    )
    recorder.start(1000)
    this.recorder = recorder
  }

  /** Finish the video. Resolves once every piece has been handed over. */
  async stop(): Promise<void> {
    const { recorder } = this
    if (recorder && recorder.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        recorder.onstop = () => resolve()
        recorder.stop()
      })
    }
    this.close()
    await this.saved
  }

  /** Let go of the window. */
  close(): void {
    clearInterval(this.drawing)
    for (const track of this.stream.getTracks()) track.stop()
    this.video.srcObject = null
  }
}
