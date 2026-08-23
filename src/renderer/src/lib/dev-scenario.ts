import { pasteAtCursor } from './edit-actions.js'
import { dropOntoTerminal, remoteDragInFlight } from './file-drop.js'
import { TOOLTIP_DELAY } from './tooltip.js'
import { terminalFor } from './terminal-registry.js'
import { useLayout, type SplitDirection } from '../state/layout.js'
import { useMultiExec } from '../state/multiexec.js'
import { useProfiles } from '../state/profiles.js'
import { useSessions } from '../state/sessions.js'
import { useCopyQueue, type CopyJob } from '../state/copy-queue.js'
import { useDropConfirm } from '../state/drop-confirm.js'
import { useSftp } from '../state/sftp.js'

interface Scenario {
  /** Required for anything that connects; omitted for sheet-only runs. */
  profileId?: string
  /** Open a shell on this Mac and run this in it, instead of connecting. */
  localCommand?: string
  /** After that, drag a file from the local panel onto the local terminal. */
  localDrag?: boolean
  /** Open the New Session sheet and stop, so the form can be screenshotted. */
  editor?: boolean
  /** Open the New Group sheet and stop. */
  groupPrompt?: boolean
  /** How many tabs to end up with on that server. */
  tabs?: number
  /** Arm Multi-Exec on every open session and broadcast this command. */
  multiExecCommand?: string
  /** Tab indices to tick "Exclude from Multi-Exec" on before arming. */
  excludeTabs?: number[]
  /** Tab indices to clear that tick on again, after the first broadcast. */
  unexcludeTabs?: number[]
  /** Broadcast this once the ticks above have been cleared. */
  secondCommand?: string
  /** Bring this tab to the front at the end, instead of the Multi-Exec pane. */
  showTab?: number
  /** Open the SFTP browser once connected. */
  sftp?: boolean
  /** Click the SFTP panel's "cd to…" button, sending the terminal there. */
  sftpCd?: boolean
  /** Click a column heading in the file panel, and report the order it gives. */
  sftpSort?: 'name' | 'size' | 'modified'
  /** Click that same heading a second time, which reverses it. */
  sftpSortAgain?: boolean
  /** Hover this selector and report what tooltip appears, if any. */
  hoverTip?: string
  /** Drag the first file in the panel onto the terminal in front. */
  sftpDragToTerminal?: boolean
  /** Drop a file from this Mac onto the terminal in front, as Finder would. */
  dropLocalFile?: string
  /** Run this in the terminal in front once everything else is done. */
  finalCommand?: string
  /** Open the file panel's New folder or Rename sheet and stop there. */
  sftpPrompt?: 'mkdir' | 'rename'
  /** Split the pane in front, the way the Session menu does. */
  split?: 'right' | 'down'
  /** Show every open tab at once as a wall of live terminals. */
  overview?: boolean
  /** Fold the sessions panel away, as the ◧ button does. */
  hideSidebar?: boolean
  /** Run this in the first session before any resizing, to fill the scrollback. */
  command?: string
  /** Apply this many Bigger Text steps, to prove resizing keeps the scrollback. */
  fontSteps?: number
  /** Send this many ⌃-scroll notches to the visible terminal (negative shrinks). */
  wheelZoom?: number
  /** Drag the SFTP divider this many pixels; positive widens the panel. */
  dragSftp?: number
  /** Drag the sessions divider this many pixels; positive widens the panel. */
  dragSidebar?: number
  /** Select this many lines in the terminal, which should copy them. */
  selectLines?: number
  /** Put this on the clipboard, then middle-click the terminal to paste it. */
  middleClickPaste?: string
  /** Leave the right-click menu open over this surface, for a screenshot. */
  contextMenu?: 'terminal' | 'sftp' | 'sidebar'
  /** Right-click the first file and open its "Send to" submenu, then stop. */
  sendToMenu?: boolean
  /** Leave the drop confirmation on screen instead of agreeing to it. */
  keepDropConfirm?: boolean
  /** Stop with the drag still in flight over a pane, for a screenshot. */
  holdDrag?: boolean
  /** Simulate a drag in from Finder, to prove the overlays follow it. */
  finderDragOver?: boolean
  /** Open the folder browser on the confirmation panel, and stop there. */
  browseFolder?: boolean
  /** Type this path into the file panel's path bar and press Return. */
  typePath?: string
  /** Fill the copy queue with made-up rows, to see the panel it draws. */
  queueDemo?: boolean
}

/**
 * Lets the dev scenario drive actions that live in App's state. Set by App on
 * mount; unused in packaged builds.
 */
export const devHooks: {
  nudgeFontSize: ((delta: number | 'reset') => void) | null
  splitActivePane: ((direction: SplitDirection) => Promise<void>) | null
} = {
  nudgeFontSize: null,
  splitActivePane: null
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Drag a divider by dispatching the events a real pointer would.
 *
 * The point of going through the DOM rather than calling the store is that it
 * exercises the handle itself — the capture, the direction of travel, the
 * clamping — which is where a resizer goes wrong.
 */
async function dragDivider(selector: string, byPixels: number): Promise<void> {
  const handle = document.querySelector<HTMLElement>(selector)
  if (!handle) {
    console.error(`[dev] no divider at ${selector}`)
    return
  }

  const box = handle.getBoundingClientRect()
  const startX = box.left + box.width / 2
  const options = { pointerId: 1, pointerType: 'mouse', bubbles: true, cancelable: true }

  handle.dispatchEvent(new PointerEvent('pointerdown', { ...options, clientX: startX, button: 0 }))
  // In steps, the way a hand moves, so every frame of the drag is exercised.
  for (let step = 1; step <= 8; step += 1) {
    handle.dispatchEvent(
      new PointerEvent('pointermove', { ...options, clientX: startX + (byPixels * step) / 8 })
    )
    await wait(30)
  }
  handle.dispatchEvent(
    new PointerEvent('pointerup', { ...options, clientX: startX + byPixels, button: 0 })
  )
  await wait(120)
}

/** Open the right-click menu over the middle of an element. */
async function openContextMenu(selector: string): Promise<void> {
  const element = document.querySelector<HTMLElement>(selector)
  if (!element) {
    console.error(`[dev] nothing to right-click at ${selector}`)
    return
  }
  const box = element.getBoundingClientRect()
  element.dispatchEvent(
    new MouseEvent('contextmenu', {
      clientX: box.left + Math.min(box.width / 2, 120),
      clientY: box.top + Math.min(box.height / 2, 60),
      bubbles: true,
      cancelable: true
    })
  )
  await wait(500)
}

/**
 * Answer the panel a drop puts up, having first said what it is offering.
 *
 * Nothing is transferred until this is agreed to, so every scenario that drops
 * a file has to come through here — which is also the check that the panel
 * appears at all, and that it names the right terminal.
 */
async function settleDropConfirm(keepOpen = false, browse = false): Promise<void> {
  const shown = await waitFor(() => useDropConfirm.getState().plan !== null, 6000)
  const plan = useDropConfirm.getState().plan
  if (!shown || !plan) {
    console.error('[dev] the drop confirmation never appeared')
    return
  }

  const into =
    plan.destination.kind === 'folder' ? plan.destination.path : "the terminal's own folder"
  console.log(
    `[dev] drop confirmation: ${JSON.stringify(plan.files)} from ${plan.source.label} ` +
      `(${plan.source.folder ?? 'several folders'}) to ${plan.target.title} on ` +
      `${plan.target.host}, into ${into}; crosses the network: ${plan.crossesNetwork}`
  )
  const options = [...document.querySelectorAll('.drop-confirm-option')].map((option) =>
    option.textContent?.replace(/^[●○]/, '')
  )
  console.log(`[dev] destinations offered: ${JSON.stringify(options)}`)

  if (browse) {
    useDropConfirm.getState().setChoosingFolder(true)
    await wait(1200)
    const rows = [...document.querySelectorAll('.folder-picker-row')].map((row) => row.textContent)
    console.log(`[dev] folder browser lists ${rows.length} folders: ${JSON.stringify(rows.slice(0, 5))}`)
    return
  }

  if (keepOpen) return

  useDropConfirm.getState().confirm()
  // The panel is expected to be gone at once: agreeing to a copy hands it to
  // the queue, and waiting for a transfer is not part of agreeing to one.
  console.log(
    `[dev] confirmed; panel closed immediately: ${useDropConfirm.getState().plan === null}` +
      `; copies queued: ${useCopyQueue.getState().jobs.length}`
  )

  await waitFor(
    () => useCopyQueue.getState().jobs.every((job) => job.status !== 'queued' && job.status !== 'running'),
    30_000
  )
  const finished = useCopyQueue.getState().jobs.map((job) => `${job.status}${job.message ? `: ${job.message}` : ''}`)
  console.log(`[dev] copies finished: ${JSON.stringify(finished)}`)
}

/**
 * Right-click a file and open the menu of places it can be sent, then stop —
 * so a screenshot catches the submenu as it actually is, built from the
 * terminals that happen to be open at that moment.
 */
async function openSendToMenu(): Promise<void> {
  await openContextMenu('.sftp-row')
  const nest = document.querySelector<HTMLElement>('.context-menu-nest > .context-menu-item')
  if (!nest) {
    console.error('[dev] no "Send to" line in the right-click menu')
    return
  }

  console.log(`[dev] menu offers ${JSON.stringify(nest.textContent)}`)
  nest.click()
  await wait(400)

  const flyout = document.querySelector('.context-menu-flyout')
  const lines = [...(flyout?.querySelectorAll('.context-menu-heading, .context-menu-item') ?? [])]
  console.log(`[dev] send-to submenu: ${JSON.stringify(lines.map((line) => line.textContent))}`)
}

/**
 * A drag in from another application, as the browser delivers it.
 *
 * This is the common case — files dragged out of Finder — and the one MOTERM
 * does not drive itself: the events come from Chromium, the paths are withheld
 * until the drop, and the pane the pointer is over has to be worked out from
 * the pointer alone. What is checked here is that the overlays appear, follow
 * the pointer from pane to pane without flickering, and go when the drag does.
 */
async function simulateFinderDrag(): Promise<void> {
  const panes = [...document.querySelectorAll<HTMLElement>('.pane-group:not(.hidden) .terminal-pane')]
  if (panes.length === 0) {
    console.error('[dev] no terminal to drag over')
    return
  }

  const transfer = new DataTransfer()
  transfer.items.add(new File(['x'], 'from-finder.txt', { type: 'text/plain' }))

  const dragOver = (x: number, y: number): void => {
    document.elementFromPoint(x, y)?.dispatchEvent(
      new DragEvent('dragover', { dataTransfer: transfer, clientX: x, clientY: y, bubbles: true, cancelable: true })
    )
  }

  const centreOf = (pane: HTMLElement): { x: number; y: number } => {
    const box = pane.getBoundingClientRect()
    return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  }

  const first = centreOf(panes[0]!)
  let flickers = 0
  for (let step = 0; step < 8; step += 1) {
    dragOver(first.x + step, first.y)
    await wait(30)
    if (document.querySelector('.pane-drop-overlay.over') === null) flickers += 1
  }

  console.log(
    `[dev] finder drag: ${document.querySelectorAll('.pane-drop-overlay').length} panes offering, ` +
      `lit pane stayed lit across ${8 - flickers}/8 moves`
  )

  // Over the second pane, if there is one: the highlight should move with it.
  const second = panes[1]
  if (second) {
    const point = centreOf(second)
    dragOver(point.x, point.y)
    await wait(60)
    console.log(
      `[dev] highlight followed to the second pane: ` +
        `${second.querySelector('.pane-drop-overlay.over') !== null}`
    )
  }

  // Escape cancels a drag; the overlays go with it.
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
  await wait(100)
  console.log(
    `[dev] overlays gone once the drag is cancelled: ` +
      `${document.querySelector('.pane-drop-overlay') === null}`
  )
}

/**
 * Type a path into the file panel's bar, the way a person would.
 *
 * Through the real elements — click the bar, type into the field it becomes,
 * press Return — so this exercises the bar itself and not just the store.
 */
async function typeIntoPathBar(path: string): Promise<void> {
  const bar = document.querySelector<HTMLElement>('.sftp-pathbar .sftp-path')
  if (!bar) {
    console.error('[dev] no path bar to type into')
    return
  }

  const before = useSftp.getState().cwd
  bar.click()
  await wait(200)

  const field = document.querySelector<HTMLInputElement>('.sftp-path-input')
  if (!field) {
    console.error('[dev] the path bar did not become a field')
    return
  }

  // React owns the value, so set it the way React's own listener will see.
  const setter = Object.getOwnPropertyDescriptor(
    window.HTMLInputElement.prototype,
    'value'
  )?.set
  setter?.call(field, path)
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await wait(100)

  field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  await waitFor(() => useSftp.getState().cwd !== before, 8000)
  await wait(400)

  console.log(
    `[dev] typed ${JSON.stringify(path)} into the path bar: ${before} -> ${useSftp.getState().cwd}` +
      `; bar is a field again: ${document.querySelector('.sftp-path-input') !== null}`
  )
}

/**
 * Put made-up copies in the queue, purely so the panel can be looked at.
 *
 * A copy that crosses a network is the only kind with bytes to count, and a
 * scenario running against this Mac alone has none — so the rows are staged by
 * hand here. Nothing is transferred and no shell is written to: this draws the
 * panel and nothing else. Dev-only, like everything in this file.
 */
function fillQueueForScreenshot(): void {
  const target = {
    sessionId: 'demo',
    title: 'web-01',
    host: 'web-01.example',
    connectionId: 'demo-connection',
    local: false,
    directory: { known: true, path: '/srv/app', label: '/srv/app', source: 'shell' as const },
    activity: 'unknown' as const,
    usable: true,
    reason: null
  }

  const plan = (id: string, files: string[]): CopyJob['plan'] => ({
    id,
    files,
    source: { connectionId: 'local', paths: files.map((f) => `/Users/me/${f}`), label: 'this Mac' },
    target,
    destination: { kind: 'shell' },
    action: 'copy',
    crossesNetwork: true
  })

  const jobs: CopyJob[] = [
    {
      id: 'demo-1',
      plan: plan('demo-1', ['release-2026.tar.gz']),
      status: 'running',
      phase: 'sending',
      stopping: false,
      queuedAt: 0,
      startedAt: 0
    },
    {
      id: 'demo-2',
      plan: plan('demo-2', ['nginx.conf', 'app.env', 'certs.pem']),
      status: 'queued',
      phase: null,
      stopping: false,
      queuedAt: 0
    },
    {
      id: 'demo-3',
      plan: plan('demo-3', ['notes.txt']),
      status: 'done',
      phase: null,
      stopping: false,
      queuedAt: 0,
      finishedAt: 0
    }
  ]

  useCopyQueue.setState({
    jobs,
    transfers: {
      'demo-1': [
        {
          id: 'demo-t1',
          jobId: 'demo-1',
          connectionId: 'demo-connection',
          direction: 'upload',
          localPath: '/Users/me/release-2026.tar.gz',
          remotePath: '/tmp/moterm-drop-ab12/release-2026.tar.gz',
          bytesTransferred: 41_400_000,
          totalBytes: 96_000_000,
          bytesPerSecond: 3_100_000,
          status: 'active',
          startedAt: 0
        }
      ]
    }
  })
}

async function waitFor(predicate: () => boolean, timeoutMs = 20_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return true
    await wait(120)
  }
  return false
}

/**
 * Drag the first file in the panel onto the terminal in front, with real
 * pointer events — the threshold, the ghost, the highlighting and the drop.
 */
async function dragFirstFileOntoTerminal(
  keepConfirm = false,
  hold = false,
  browse = false
): Promise<void> {
    const row = [...document.querySelectorAll<HTMLElement>('.sftp-row')].find(
      (element) => element.querySelector('.sftp-icon')?.textContent !== '📁'
    )
    const pane = document.querySelector<HTMLElement>('.pane-group:not(.hidden) .terminal-pane')

    if (!row || !pane) {
      console.error('[dev] no file to drag, or no terminal to drag it to')
    } else {
      // Real pointer events, so this exercises the threshold, the ghost, the
      // target highlighting and the drop — the whole gesture, not the handler.
      const from = row.getBoundingClientRect()
      const to = pane.getBoundingClientRect()
      const options = { pointerId: 1, pointerType: 'mouse', bubbles: true, cancelable: true }
      const startX = from.left + 60
      const startY = from.top + from.height / 2
      const endX = to.left + to.width / 2
      const endY = to.top + to.height / 2

      row.dispatchEvent(
        new PointerEvent('pointerdown', { ...options, clientX: startX, clientY: startY, button: 0 })
      )

      let sawGhostImmediately = false
      let overlays = 0
      let litUnderPointer = false
      for (let step = 1; step <= 10; step += 1) {
        window.dispatchEvent(
          new PointerEvent('pointermove', {
            ...options,
            clientX: startX + ((endX - startX) * step) / 10,
            clientY: startY + ((endY - startY) * step) / 10
          })
        )
        await wait(40)
        // One frame after the first move past the threshold there must already
        // be something under the pointer — that is the whole point of it.
        if (step === 1) sawGhostImmediately = document.querySelector('.drag-ghost') !== null
        // Once the pointer is over the terminal, every visible pane should be
        // wearing an overlay and the one under the pointer should be lit.
        if (step === 10) {
          overlays = document.querySelectorAll('.pane-drop-overlay').length
          litUnderPointer = document.querySelector('.pane-drop-overlay.over') !== null
        }
      }

      const ghost = document.querySelector('.drag-ghost')
      console.log(
        `[dev] drag shows under the pointer at once: ${sawGhostImmediately}; ` +
          `ghost now reads ${ghost ? JSON.stringify(ghost.textContent) : 'nothing'}; ` +
          `terminal marked as the target: ${pane.classList.contains('drop-target')}; ` +
          `panes offering themselves: ${overlays}; the one under the pointer is lit: ${litUnderPointer}`
      )

      if (hold) {
        // Stop here, mid-gesture: every pane is wearing its overlay and one of
        // them is lit. Nothing has been dropped and nothing will be.
        console.log('[dev] holding the drag over the terminal')
        return
      }

      window.dispatchEvent(
        new PointerEvent('pointerup', { ...options, clientX: endX, clientY: endY, button: 0 })
      )
      await wait(400)
      // The overlays belong to the drag and go with it, however it ended.
      console.log(
        `[dev] overlays cleared with the drag: ${document.querySelector('.pane-drop-overlay') === null}`
      )
      await settleDropConfirm(keepConfirm || browse, browse)
      const clearedAtOnce = document.querySelector('.drag-ghost') === null
      // Staging keeps running after a drop on a terminal, which needs none of
      // it. Long enough for it to land, then the ghost must still be gone.
      await wait(6000)
      console.log(
        `[dev] ghost cleared after the drop: ${clearedAtOnce}; still gone once staging lands: ` +
          `${document.querySelector('.drag-ghost') === null}`
      )
    }
  }

/**
 * Development-only driver: opens sessions and exercises Multi-Exec without a
 * human at the keyboard, so automated runs can screenshot a real, working
 * multi-server broadcast. Never reachable in a packaged build.
 */
export async function runDevScenario(json: string): Promise<void> {
  let scenario: Scenario
  try {
    scenario = JSON.parse(json) as Scenario
  } catch {
    console.error('[dev] bad MOTERM_DEV_RUN payload')
    return
  }

  const ok = await waitFor(() => useProfiles.getState().profiles.length > 0)
  if (!ok) return

  // Sheet-only runs: show a dialog and stop, with nothing to connect to.
  if (scenario.editor) {
    useProfiles.getState().openEditor('new')
    return
  }
  if (scenario.groupPrompt) {
    useProfiles.getState().openGroupPrompt()
    return
  }

  // A shell on this Mac needs no profile and no connection at all.
  if (scenario.localCommand !== undefined) {
    await useSessions.getState().openLocal()
    const opened = await waitFor(
      () => useSessions.getState().sessions.some((session) => session.kind === 'local'),
      10_000
    )
    const session = useSessions.getState().sessions.find((s) => s.kind === 'local')
    console.log(`[dev] local terminal opened: ${opened}; connection ${session?.connectionId}`)

    useSftp.getState().toggle()
    await waitFor(() => useSftp.getState().connectionId === 'local', 5000)
    await useSftp.getState().navigate('.')
    const { cwd, entries } = useSftp.getState()
    console.log(`[dev] file panel on this Mac: ${cwd} (${entries.length} items)`)

    if (session && scenario.localCommand) {
      await wait(600)
      const bytes = new TextEncoder().encode(`${scenario.localCommand}\n`)
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      await window.moterm.ssh.write(session.id, btoa(binary))
      await wait(2000)
    }

    if (scenario.localDrag)
      await dragFirstFileOntoTerminal(
        scenario.keepDropConfirm,
        scenario.holdDrag,
        scenario.browseFolder
      )
    if (scenario.queueDemo) fillQueueForScreenshot()
    if (scenario.typePath) await typeIntoPathBar(scenario.typePath)
    if (scenario.sendToMenu) await openSendToMenu()
    if (scenario.finderDragOver) await simulateFinderDrag()
    return
  }

  const profile = useProfiles.getState().profiles.find((p) => p.id === scenario.profileId)
  if (!profile) {
    console.error('[dev] no such profile', scenario.profileId)
    return
  }

  await useSessions.getState().open(profile)
  if (!(await waitFor(() => useSessions.getState().sessions.length >= 1))) return

  // Extra tabs reuse the already-authenticated connection.
  const wanted = scenario.tabs ?? 1
  for (let i = useSessions.getState().sessions.length; i < wanted; i += 1) {
    const first = useSessions.getState().sessions[0]
    if (!first) break
    await useSessions.getState().duplicate(first.id)
    await waitFor(() => useSessions.getState().sessions.length >= i + 1, 10_000)
  }

  if (scenario.command) {
    const first = useSessions.getState().sessions[0]
    if (first) {
      await wait(1200)
      const bytes = new TextEncoder().encode(`${scenario.command}\n`)
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      await window.moterm.ssh.write(first.id, btoa(binary))
      await wait(1500)
    }
  }

  if (scenario.fontSteps) {
    for (let i = 0; i < scenario.fontSteps; i += 1) {
      devHooks.nudgeFontSize?.(1)
      await wait(120)
    }
    console.log(`[dev] applied ${scenario.fontSteps} font steps`)
  }

  if (scenario.wheelZoom) {
    // Drives the real listener on the pane, so ⌃-scroll is exercised end to end.
    const pane = document.querySelector('.pane-group:not(.hidden) .terminal-pane')
    const notches = Math.abs(scenario.wheelZoom)
    for (let i = 0; i < notches; i += 1) {
      pane?.dispatchEvent(
        new WheelEvent('wheel', {
          deltaY: scenario.wheelZoom > 0 ? -40 : 40,
          ctrlKey: true,
          bubbles: true,
          cancelable: true
        })
      )
      await wait(120)
    }
    console.log(`[dev] applied ${scenario.wheelZoom} wheel-zoom notches`)
  }

  if (scenario.sftp) {
    useSftp.getState().toggle()
    await waitFor(() => useSftp.getState().connectionId !== null, 5000)
    await useSftp.getState().navigate('.')
  }

  if (scenario.sftpCd) {
    // Clicks the real button, so the whole path goes through the shell.
    await wait(400)
    document.querySelector<HTMLButtonElement>('.sftp-cd')?.click()
    await wait(1200)
  }

  if (scenario.sftpSort) {
    const heading = document.querySelector<HTMLButtonElement>(`.sftp-col-${scenario.sftpSort}`)
    heading?.click()
    if (scenario.sftpSortAgain) {
      await wait(200)
      heading?.click()
    }
    await wait(300)
    const shown = [...document.querySelectorAll('.sftp-row .sftp-name')].map((n) => n.textContent)
    const { key, direction } = useSftp.getState().sort
    console.log(`[dev] sorted by ${key} ${direction}: ${shown.slice(0, 6).join(', ')}`)
  }

  if (scenario.hoverTip) {
    const target = document.querySelector<HTMLElement>(scenario.hoverTip)
    if (!target) {
      console.error(`[dev] nothing to hover at ${scenario.hoverTip}`)
    } else {
      const box = target.getBoundingClientRect()
      document.dispatchEvent(
        new PointerEvent('pointermove', {
          pointerId: 1,
          pointerType: 'mouse',
          bubbles: true,
          clientX: box.left + box.width / 2,
          clientY: box.top + box.height / 2
        })
      )
      // Long enough for the shared pause to have elapsed and the box to land.
      await wait(TOOLTIP_DELAY + 400)
      const tip = document.querySelector('.tooltip.visible')
      console.log(
        `[dev] tooltip over ${scenario.hoverTip}: ${tip ? JSON.stringify(tip.textContent) : 'none'}`
      )
    }
  }

  // A drag that is going to be held for a screenshot runs last of all, once
  // the panes are laid out the way the scenario asked for.
  if (scenario.sftpDragToTerminal && !scenario.holdDrag) {
    await dragFirstFileOntoTerminal(scenario.keepDropConfirm, false, scenario.browseFolder)
  }

  if (scenario.dropLocalFile) {
    const target = useSessions.getState().activeId
    if (target) {
      await dropOntoTerminal(target, [scenario.dropLocalFile])
      await settleDropConfirm(scenario.keepDropConfirm)
      console.log(`[dev] dropped ${scenario.dropLocalFile} from this Mac onto the terminal`)
    }
  }

  if (scenario.sendToMenu) await openSendToMenu()

  if (scenario.sftpPrompt) {
    const first = useSftp.getState().entries.find((entry) => entry.kind === 'file')
    if (scenario.sftpPrompt === 'rename' && first) {
      useSftp.getState().select(first.path, false)
      useSftp.getState().openPrompt({ kind: 'rename', target: first.path, initial: first.name })
    } else {
      useSftp.getState().openPrompt({ kind: 'mkdir', target: useSftp.getState().cwd, initial: '' })
    }
    await wait(400)
    const sheet = document.querySelector('.sftp-panel .sheet h2')
    console.log(`[dev] file panel sheet: ${sheet ? JSON.stringify(sheet.textContent) : 'none'}`)
  }

  if (scenario.finalCommand) {
    const target = useSessions.getState().activeId
    if (target) {
      const bytes = new TextEncoder().encode(`${scenario.finalCommand}\n`)
      let binary = ''
      for (const byte of bytes) binary += String.fromCharCode(byte)
      await window.moterm.ssh.write(target, btoa(binary))
      await wait(1500)
    }
  }

  if (scenario.dragSidebar) {
    const before = useLayout.getState().sidebarWidth
    await dragDivider('.pane-resizer-left', scenario.dragSidebar)
    console.log(`[dev] sessions panel ${before}px -> ${useLayout.getState().sidebarWidth}px`)
  }

  if (scenario.dragSftp) {
    // The panel is on the right, so widening it means dragging left.
    const before = useLayout.getState().sftpWidth
    await dragDivider('.pane-resizer-right', -scenario.dragSftp)
    console.log(`[dev] sftp panel ${before}px -> ${useLayout.getState().sftpWidth}px`)
  }

  if (scenario.selectLines) {
    const first = useSessions.getState().sessions[0]
    const term = first ? terminalFor(first.id) : null
    if (term) {
      term.selectLines(0, scenario.selectLines - 1)
      // Long enough for the settle-then-copy delay to have passed.
      await wait(600)
      const selected = term.getSelection()
      const onClipboard = await window.moterm.clipboard.read()
      console.log(
        `[dev] selected ${selected.length} chars; clipboard matches: ${onClipboard === selected}`
      )
    }
  }

  if (scenario.middleClickPaste) {
    await window.moterm.clipboard.write(scenario.middleClickPaste)
    const pane = document.querySelector<HTMLElement>('.pane-group:not(.hidden) .terminal-pane')
    pane?.dispatchEvent(
      new MouseEvent('auxclick', { button: 1, buttons: 4, bubbles: true, cancelable: true })
    )
    await wait(800)
    console.log(`[dev] middle-clicked a paste of ${scenario.middleClickPaste.length} chars`)
    // And again through the menu path, which is what ⌘V uses.
    await pasteAtCursor(null, { fallBackToActiveTerminal: true })
    await wait(600)
  }

  if (scenario.contextMenu) {
    const selector =
      scenario.contextMenu === 'sftp'
        ? '.sftp-row'
        : scenario.contextMenu === 'sidebar'
          ? '.profile-row'
          : '.pane-group:not(.hidden) .terminal-pane'
    await openContextMenu(selector)
    console.log(`[dev] context menu over ${scenario.contextMenu}`)
  }

  if (scenario.split) {
    await devHooks.splitActivePane?.(scenario.split === 'right' ? 'row' : 'column')
    await waitFor(() => Object.keys(useLayout.getState().splits).length > 0, 10_000)
    await wait(1200)
    console.log(`[dev] split ${scenario.split}`)
  }

  if (scenario.hideSidebar) useLayout.getState().setSidebar(false)
  if (scenario.overview) {
    useLayout.getState().setOverview(true)
    await wait(600)
  }

  if (scenario.typePath) await typeIntoPathBar(scenario.typePath)

  if (scenario.finderDragOver) await simulateFinderDrag()

  if (scenario.sftpDragToTerminal && scenario.holdDrag) {
    await dragFirstFileOntoTerminal(scenario.keepDropConfirm, true)
    return
  }

  if (!scenario.multiExecCommand) return

  // Let each shell finish printing its prompt before broadcasting.
  await wait(1500)
  const ids = useSessions.getState().sessions.map((s) => s.id)

  for (const index of scenario.excludeTabs ?? []) {
    const id = ids[index]
    if (id) await useMultiExec.getState().setExcluded(id, true)
  }

  await useMultiExec.getState().toggle(ids)
  await wait(300)
  const targets = useMultiExec.getState().activeTargets()
  await useMultiExec.getState().sendCommand(
    scenario.multiExecCommand,
    useSessions
      .getState()
      .sessions.filter((s) => targets.includes(s.id))
      .map((s) => s.title)
  )
  console.log(`[dev] broadcast to ${targets.length} of ${ids.length} sessions`)

  // Clearing the tick must put a terminal straight back into the broadcast, so
  // the second command has to land in panes the first one deliberately missed.
  if (scenario.unexcludeTabs?.length) {
    await wait(1500)
    for (const index of scenario.unexcludeTabs) {
      const id = ids[index]
      if (id) await useMultiExec.getState().setExcluded(id, false)
    }
    await wait(300)
    console.log(`[dev] cleared ${scenario.unexcludeTabs.length} exclusion tick(s)`)
  }

  if (scenario.secondCommand) {
    await wait(500)
    const after = useMultiExec.getState().activeTargets()
    await useMultiExec.getState().sendCommand(
      scenario.secondCommand,
      useSessions
        .getState()
        .sessions.filter((s) => after.includes(s.id))
        .map((s) => s.title)
    )
    console.log(`[dev] second broadcast to ${after.length} of ${ids.length} sessions`)
  }

  if (scenario.showTab !== undefined) {
    const id = ids[scenario.showTab]
    if (id) {
      await wait(1500)
      useSessions.getState().activate(id)
      useMultiExec.getState().focusPane(false)
    }
  }
}
