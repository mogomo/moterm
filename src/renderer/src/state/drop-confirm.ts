import { create } from 'zustand'
import type { AppPrefs } from '../../../shared/types.js'
import {
  SHELL_DESTINATION,
  crossesNetwork,
  moveRefusedReason,
  type DeliveryAction,
  type DeliveryPlan,
  type Destination
} from '../lib/delivery.js'
import type { SendTarget } from '../lib/send-targets.js'
import { useCopyQueue } from './copy-queue.js'

/**
 * The gate between letting go of a file and something happening to it.
 *
 * A drop on a terminal is a command about to be typed into a live shell on a
 * live machine, and which shell that is was decided by where a pointer happened
 * to be when a button came up. So by default nothing runs until the plan has
 * been read back: what is being sent, from where, to which session on which
 * host and into which folder, and whether any of it has to cross the network.
 *
 * Everything that can put a file in a terminal goes through `request`. There is
 * no second path that skips the question.
 *
 * Answering it hands the copy to the queue and closes this at once. Waiting for
 * a transfer is not part of agreeing to one: the window goes back to being a
 * window, and the copy carries on in the file panel's list where it can be
 * watched, or stopped, or ignored.
 */

interface DropConfirmStore {
  /** The plan on screen, or null when nothing is being asked. */
  plan: DeliveryPlan | null
  error: string | null
  /** The "Change target…" list, open over the panel. */
  choosingTarget: boolean
  /** The folder browser, open over the panel. */
  choosingFolder: boolean
  /** The checkbox, remembered only until the panel is answered. */
  dontAskAgain: boolean
  /** Mirrors the preference; the panel is skipped entirely when it is off. */
  askBeforeDropping: boolean

  adoptPrefs: (prefs: AppPrefs) => void
  /** How the "Don't ask again" tick is written back to disk. */
  setPersist: (persist: ((prefs: Partial<AppPrefs>) => void) | null) => void

  /** Ask about a plan — or just do it, when the question is turned off. */
  request: (plan: DeliveryPlan) => void
  setAction: (action: DeliveryAction) => void
  setDestination: (destination: Destination) => void
  retarget: (target: SendTarget) => void
  setChoosingTarget: (open: boolean) => void
  setChoosingFolder: (open: boolean) => void
  setDontAskAgain: (value: boolean) => void
  confirm: () => void
  cancel: () => void
}

let persistPrefs: ((prefs: Partial<AppPrefs>) => void) | null = null

export const useDropConfirm = create<DropConfirmStore>((set, get) => ({
  plan: null,
  error: null,
  choosingTarget: false,
  choosingFolder: false,
  dontAskAgain: false,
  askBeforeDropping: true,

  adoptPrefs: (prefs) => set({ askBeforeDropping: prefs.confirmFileDrops }),
  setPersist: (persist) => {
    persistPrefs = persist
  },

  request: (plan) => {
    // With the question turned off there is nothing to ask, so it goes straight
    // into the queue — the same queue, watched in the same place.
    if (!get().askBeforeDropping) {
      useCopyQueue.getState().enqueue(plan)
      return
    }
    set({
      plan,
      error: null,
      choosingTarget: false,
      choosingFolder: false,
      dontAskAgain: false
    })
  },

  setAction: (action) => {
    const plan = get().plan
    if (!plan) return
    // Move across machines is not on offer; refuse to hold a plan that says it.
    if (action === 'move' && moveRefusedReason(plan)) return
    set({ plan: { ...plan, action }, error: null })
  },

  setDestination: (destination) => {
    const plan = get().plan
    if (!plan) return
    set({ plan: { ...plan, destination }, choosingFolder: false, error: null })
  },

  /**
   * Send it somewhere else instead.
   *
   * Whether the files have to travel depends on which machine was chosen, so
   * that is worked out again rather than carried over from the target the drop
   * happened to land on.
   */
  retarget: (target) => {
    const plan = get().plan
    if (!plan) return
    const crosses = crossesNetwork(plan.source, target)
    set({
      plan: {
        ...plan,
        target,
        crossesNetwork: crosses,
        // A folder chosen on the old machine says nothing about the new one,
        // so the destination goes back to the one that is always right.
        destination: SHELL_DESTINATION,
        // A move that was possible on one machine is not possible across two.
        action: crosses && plan.action === 'move' ? 'copy' : plan.action
      },
      choosingTarget: false,
      choosingFolder: false,
      error: null
    })
  },

  setChoosingTarget: (open) => set({ choosingTarget: open }),
  setChoosingFolder: (open) => set({ choosingFolder: open }),
  setDontAskAgain: (value) => set({ dontAskAgain: value }),

  /**
   * Hand the copy over and get out of the way.
   *
   * Nothing is awaited here. The copy goes into the queue at the bottom of the
   * file panel, where it can be watched or stopped, and the window is free
   * immediately — including for the next drop, which opens this panel again
   * while the first copy is still running.
   */
  confirm: () => {
    const { plan, dontAskAgain } = get()
    if (!plan) return

    if (dontAskAgain) {
      set({ askBeforeDropping: false })
      persistPrefs?.({ confirmFileDrops: false })
    }

    useCopyQueue.getState().enqueue(plan)
    set({ plan: null, error: null, choosingTarget: false, choosingFolder: false, dontAskAgain: false })
  },

  /** Close it, having done nothing whatsoever. */
  cancel: () =>
    set({
      plan: null,
      error: null,
      choosingTarget: false,
      choosingFolder: false,
      dontAskAgain: false
    })
}))
