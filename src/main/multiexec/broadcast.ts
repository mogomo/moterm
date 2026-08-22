import type { MultiExecState } from '../../shared/types.js'
import type { TerminalSession } from '../terminal/session.js'

/**
 * Multi-Exec: send one set of keystrokes to several sessions at once.
 *
 * The target set lives here rather than in the renderer so a stray render can
 * never widen it, and so input is written to every session from a single call
 * — no interleaving between IPC round-trips.
 */
export class BroadcastController {
  private enabled = false
  private targets = new Set<string>()

  constructor(private readonly lookup: (sessionId: string) => TerminalSession | undefined) {}

  set(state: MultiExecState): void {
    this.enabled = state.enabled
    this.targets = new Set(state.targets)
  }

  get state(): MultiExecState {
    return { enabled: this.enabled, targets: [...this.targets] }
  }

  /**
   * Write the same bytes to every live target. Sessions that have gone away are
   * dropped from the set rather than silently swallowing input.
   */
  send(base64: string): number {
    if (!this.enabled || this.targets.size === 0) return 0

    const bytes = Buffer.from(base64, 'base64')
    let delivered = 0

    for (const sessionId of [...this.targets]) {
      const session = this.lookup(sessionId)
      if (!session || session.status !== 'connected') {
        this.targets.delete(sessionId)
        continue
      }
      session.write(bytes)
      delivered += 1
    }

    // Losing every target disarms Multi-Exec instead of leaving it armed and inert.
    if (this.targets.size === 0) this.enabled = false
    return delivered
  }

  /** Drop a session that has closed; disarm if nothing is left. */
  forget(sessionId: string): void {
    if (!this.targets.delete(sessionId)) return
    if (this.targets.size === 0) this.enabled = false
  }
}
