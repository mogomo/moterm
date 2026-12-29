import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  DEFAULT_PREFS,
  DEFAULT_FONT_SIZE,
  MAX_FONT_SIZE,
  MIN_FONT_SIZE,
  type Appearance,
  type AppPrefs,
  type ServerProfile
} from '../../shared/types.js'
import { Sidebar } from './components/Sidebar.js'
import { ProfileEditor } from './components/ProfileEditor.js'
import { TabBar } from './components/TabBar.js'
import { TerminalView } from './components/TerminalView.js'
import { AuthDialog, HostKeyDialog, NoticeBar } from './components/Prompts.js'
import { MultiExecPanel } from './components/MultiExecPanel.js'
import { GroupDialog } from './components/GroupDialog.js'
import { DeleteGroupDialog } from './components/DeleteGroupDialog.js'
import { DemoPanel } from './components/DemoPanel.js'
import { SftpPanel } from './components/SftpPanel.js'
import { Preferences } from './components/Preferences.js'
import { ContextMenu } from './components/ContextMenu.js'
import { DropConfirm } from './components/DropConfirm.js'
import { Tooltip } from './components/Tooltip.js'
import { PaneResizer } from './components/PaneResizer.js'
import { useProfiles } from './state/profiles.js'
import { useSessions } from './state/sessions.js'
import { useMultiExec } from './state/multiexec.js'
import { useSftp } from './state/sftp.js'
import {
  useLayout,
  paneGroups,
  clampPanelWidth,
  PANEL_LIMITS,
  type PaneGroup,
  type PanelName,
  type PanelRoom,
  type SplitDirection
} from './state/layout.js'
import { useContextMenu } from './state/context-menu.js'
import { useCopyQueue } from './state/copy-queue.js'
import { useDemo } from './state/demo.js'
import { useDropConfirm } from './state/drop-confirm.js'
import { installFileDragWatch } from './state/file-drag.js'
import { useTerminalZoom } from './state/terminal-zoom.js'
import { buildContextEntries } from './lib/context-entries.js'
import { copySelection, cutSelection, pasteAtCursor, selectAll } from './lib/edit-actions.js'
import { installButtonPress } from './lib/button-press.js'
import { installSelectToCopy } from './lib/select-to-copy.js'
import { devHooks, runDevScenario } from './lib/dev-scenario.js'
import {
  applyAppearance,
  resolveAppearance,
  watchSystemAppearance,
  type ResolvedAppearance
} from './lib/theme.js'

export function App(): React.JSX.Element {
  const { init: initProfiles, openEditor, openGroupPrompt, profiles } = useProfiles()
  const {
    init: initSessions,
    sessions,
    connections,
    activeId,
    connecting,
    open,
    duplicate,
    activate,
    close
  } = useSessions()
  const multiExec = useMultiExec()
  const sftp = useSftp()
  const layout = useLayout()
  const [prefs, setPrefs] = useState<AppPrefs>(DEFAULT_PREFS)
  const [prefsOpen, setPrefsOpen] = useState(false)
  const [resolvedAppearance, setResolvedAppearance] = useState<ResolvedAppearance>(() =>
    resolveAppearance(DEFAULT_PREFS.appearance)
  )

  // Persist prefs and reflect them immediately, so a font or theme change is
  // visible before the round-trip to disk finishes.
  const savePrefs = useCallback((next: AppPrefs) => {
    setPrefs(next)
    void window.moterm.prefs.set(next).then(setPrefs)
  }, [])

  /**
   * Change one setting and keep it, without disturbing the rest.
   *
   * Used by anything outside this component that owns a preference of its own —
   * the "Don't ask again" tick on the drop confirmation is the one that matters
   * — so the choice made in a panel is the same choice that comes back after a
   * restart, and is the same one the Preferences sheet shows.
   */
  const patchPrefs = useCallback((patch: Partial<AppPrefs>) => {
    setPrefs((current) => {
      const next = { ...current, ...patch }
      void window.moterm.prefs.set(next)
      return next
    })
  }, [])

  const nudgeFontSize = useCallback(
    (delta: number | 'reset') => {
      // Actual Size also drops every ⌃-scroll override, so one command puts the
      // whole app back to a known text size.
      if (delta === 'reset') useTerminalZoom.getState().clear()
      setPrefs((current) => {
        const size =
          delta === 'reset'
            ? DEFAULT_FONT_SIZE
            : Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, current.terminal.fontSize + delta))
        if (size === current.terminal.fontSize) return current
        const next = { ...current, terminal: { ...current.terminal, fontSize: size } }
        void window.moterm.prefs.set(next)
        return next
      })
    },
    []
  )

  const setAppearance = useCallback(
    (appearance: Appearance) => {
      setPrefs((current) => {
        const next = { ...current, appearance }
        void window.moterm.prefs.set(next)
        return next
      })
    },
    []
  )

  /**
   * Split the pane in front: another shell on the same authenticated
   * connection, placed beside the one it came from instead of in a new tab.
   */
  const splitActivePane = useCallback(async (direction: SplitDirection) => {
    const sourceId = useSessions.getState().activeId
    if (!sourceId) return
    useMultiExec.getState().focusPane(false)
    const newId = await useSessions.getState().duplicate(sourceId)
    if (newId) useLayout.getState().split(sourceId, newId, direction)
  }, [])

  /**
   * How much room a divider has to move in: the window, less whatever the panel
   * on the other side is taking. A folded-away panel takes nothing.
   */
  const roomFor = useCallback(
    (panel: PanelName) => {
      const other = useLayout.getState()
      return {
        windowWidth: window.innerWidth,
        otherPanelWidth:
          panel === 'sidebar'
            ? useSftp.getState().open
              ? other.sftpWidth
              : 0
            : other.sidebarOpen
              ? other.sidebarWidth
              : 0
      }
    },
    []
  )

  const resizePanel = useCallback(
    (panel: PanelName, width: number) => {
      useLayout.getState().resizePanel(panel, width, roomFor(panel))
    },
    [roomFor]
  )

  // Widths are saved when a drag ends rather than as it happens, so one resize
  // is one write to disk instead of one per frame.
  const persistWidths = useCallback(() => {
    const { sidebarWidth, sftpWidth } = useLayout.getState()
    setPrefs((current) => {
      if (
        current.layout.sidebarWidth === sidebarWidth &&
        current.layout.sftpWidth === sftpWidth
      ) {
        return current
      }
      const next = { ...current, layout: { sidebarWidth, sftpWidth } }
      void window.moterm.prefs.set(next)
      return next
    })
  }, [])

  useEffect(() => {
    initSessions()
    sftp.init()
    // Copies run in the background and report through the same transfer events.
    useCopyQueue.getState().init()
    void initProfiles()
    void window.moterm.prefs.get().then((loaded) => {
      setPrefs(loaded)
      useLayout.getState().adoptWidths(loaded.layout)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initProfiles, initSessions])

  /*
   * A window too narrow to hold both panels squeezes them for as long as it is
   * narrow — and not a moment longer.
   *
   * The width a panel is *shown* at is worked out below from the width the user
   * chose and the room actually available. What is remembered stays the choice
   * itself, so tiling the window to half the screen and back leaves the panels
   * exactly where they were put, and a stray narrow moment can never quietly
   * rewrite a saved width.
   */
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth)
  useEffect(() => {
    const onResize = (): void => setViewportWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Selecting text anywhere outside a terminal copies it; the terminals arrange
  // the same thing for themselves, where xterm owns the selection.
  useEffect(() => installSelectToCopy(), [])

  // Every button in the window pushes in when it is clicked, whether the work
  // behind it finishes in a millisecond or goes off to talk to a server.
  useEffect(() => installButtonPress(), [])

  /*
   * While files are being dragged, every terminal pane is a drop target and
   * says what it is. One watcher decides which pane the pointer is over, for
   * the whole window — see state/file-drag.ts for why that is not left to the
   * panes themselves.
   */
  useEffect(() => installFileDragWatch(), [])

  // Start Demo in the right-click menu types the way that was chosen in the panel.
  useEffect(() => useDemo.setState({ prefs: prefs.demo }), [prefs.demo])

  // The confirmation panel needs to know whether it is wanted, and how to
  // remember being told it is not.
  useEffect(() => useDropConfirm.getState().adoptPrefs(prefs), [prefs])
  useEffect(() => {
    useDropConfirm.getState().setPersist(patchPrefs)
    return () => useDropConfirm.getState().setPersist(null)
  }, [patchPrefs])

  /*
   * The right-click menu, and middle-click paste.
   *
   * Both are bound to the document so they work over every surface — terminals,
   * the file list, the sidebar — and both act on the element that was actually
   * aimed at rather than on whatever holds the keyboard.
   */
  useEffect(() => {
    const onContextMenu = (event: MouseEvent): void => {
      event.preventDefault()
      const { target, clientX, clientY } = event
      void buildContextEntries(target).then((entries) => {
        useContextMenu.getState().show(clientX, clientY, entries)
      })
    }

    // Swallowing the mousedown is what stops Chromium starting its autoscroll.
    const onMouseDown = (event: MouseEvent): void => {
      if (event.button === 1) event.preventDefault()
    }
    const onAuxClick = (event: MouseEvent): void => {
      if (event.button !== 1) return
      event.preventDefault()
      void pasteAtCursor(event.target, { fallBackToActiveTerminal: false })
    }

    document.addEventListener('contextmenu', onContextMenu)
    document.addEventListener('mousedown', onMouseDown, true)
    document.addEventListener('auxclick', onAuxClick, true)
    return () => {
      document.removeEventListener('contextmenu', onContextMenu)
      document.removeEventListener('mousedown', onMouseDown, true)
      document.removeEventListener('auxclick', onAuxClick, true)
    }
  }, [])

  useEffect(() => {
    devHooks.nudgeFontSize = nudgeFontSize
    devHooks.splitActivePane = splitActivePane
  }, [nudgeFontSize, splitActivePane])

  useEffect(() => {
    const resolved = resolveAppearance(prefs.appearance)
    setResolvedAppearance(resolved)
    applyAppearance(resolved)

    if (prefs.appearance !== 'system') return
    return watchSystemAppearance((next) => {
      setResolvedAppearance(next)
      applyAppearance(next)
    })
  }, [prefs.appearance])

  // The SFTP panel always browses whichever server the active tab is on.
  useEffect(() => {
    const active = sessions.find((s) => s.id === activeId)
    void sftp.setConnection(active?.connectionId ?? null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeId, sessions])

  useEffect(() => {
    return window.motermMenu.onCommand((command) => {
      switch (command) {
        case 'new-local':
          void useSessions.getState().openLocal()
          break
        case 'new-profile':
          openEditor('new')
          break
        case 'new-group':
          // Electron's renderer has no window.prompt(); ask in a real sheet.
          openGroupPrompt()
          break
        case 'close-tab':
          // Closes the pane in front, which in an unsplit tab is the whole tab.
          if (activeId) void close(activeId)
          break
        case 'duplicate-tab':
          if (activeId) void duplicate(activeId)
          break
        case 'split-right':
          void splitActivePane('row')
          break
        case 'split-down':
          void splitActivePane('column')
          break
        case 'prefs':
          setPrefsOpen(true)
          break
        // Edit commands are handled here, not by Electron's roles, because only
        // the renderer can tell a terminal selection from a document one.
        case 'edit:copy':
          void copySelection()
          break
        case 'edit:cut':
          void cutSelection()
          break
        case 'edit:paste':
          void pasteAtCursor(null, { fallBackToActiveTerminal: true })
          break
        case 'edit:select-all':
          selectAll()
          break
        case 'demo-statements':
          useDemo.getState().openPanel()
          break
        case 'font-bigger':
          nudgeFontSize(1)
          break
        case 'font-smaller':
          nudgeFontSize(-1)
          break
        case 'font-reset':
          nudgeFontSize('reset')
          break
        case 'appearance:system':
          setAppearance('system')
          break
        case 'appearance:dark':
          setAppearance('dark')
          break
        case 'appearance:light':
          setAppearance('light')
          break
        case 'reconnect': {
          // Tear the connection down and dial the same profile again.
          const session = sessions.find((s) => s.id === activeId)
          if (!session) break
          const profile = useProfiles.getState().profiles.find((p) => p.id === session.profileId)
          void window.moterm.ssh.disconnect(session.connectionId).then(() => {
            if (profile) void open(profile)
          })
          break
        }
        case 'toggle-sidebar':
          layout.toggleSidebar()
          break
        case 'toggle-overview':
          layout.toggleOverview()
          break
        case 'toggle-sftp':
          sftp.toggle()
          break
        case 'toggle-multiexec':
          void multiExec.toggle(sessions.map((s) => s.id))
          break
        case 'disconnect': {
          const session = sessions.find((s) => s.id === activeId)
          if (session) void window.moterm.ssh.disconnect(session.connectionId)
          break
        }
        default:
          // Dev-only auto-open, used by the automated UI runs.
          if (command.startsWith('autoconnect:')) {
            // The command can arrive before the profile snapshot has loaded.
            const profileId = command.slice('autoconnect:'.length)
            let attempts = 0
            const tryOpen = (): void => {
              const profile = useProfiles.getState().profiles.find((p) => p.id === profileId)
              if (profile) void open(profile)
              else if (attempts++ < 20) window.setTimeout(tryOpen, 150)
            }
            tryOpen()
          }
          // Dev-only scripted scenario, used to verify Multi-Exec end to end.
          if (command.startsWith('devrun:')) {
            void runDevScenario(atob(command.slice('devrun:'.length)))
          }
          break
      }
    })
  }, [
    activeId,
    sessions,
    openEditor,
    openGroupPrompt,
    close,
    duplicate,
    open,
    multiExec,
    sftp,
    layout,
    splitActivePane,
    nudgeFontSize,
    setAppearance
  ])

  useEffect(() => {
    multiExec.prune(sessions.map((s) => s.id))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessions])

  // Splits are forgotten by watching sessions *disappear*, rather than by
  // filtering against the live list: a pane that has just been opened is not in
  // that list yet, and pruning against it would undo the split as it is made.
  const knownSessionIds = useRef<string[]>([])
  useEffect(() => {
    const live = sessions.map((s) => s.id)
    const gone = knownSessionIds.current.filter((id) => !live.includes(id))
    knownSessionIds.current = live
    if (gone.length > 0) useLayout.getState().forget(gone)
  }, [sessions])

  // Escape disarms Multi-Exec from anywhere in the window.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape' && useMultiExec.getState().enabled) void multiExec.disable()
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [multiExec])

  const openSession = (profile: ServerProfile): void => void open(profile)
  const busyProfile = profiles.find((p) => connecting.includes(p.id))

  // What the dividers are actually drawn at: the chosen widths, held to the
  // room this window has. A folded-away panel asks for nothing.
  const shownWidths = useMemo(() => {
    const room = (otherPanelWidth: number): PanelRoom => ({ windowWidth: viewportWidth, otherPanelWidth })
    const sftpWidth = sftp.open
      ? clampPanelWidth(
          layout.sftpWidth,
          PANEL_LIMITS.sftp,
          room(layout.sidebarOpen ? layout.sidebarWidth : 0)
        )
      : 0
    const sidebarWidth = layout.sidebarOpen
      ? clampPanelWidth(layout.sidebarWidth, PANEL_LIMITS.sidebar, room(sftpWidth))
      : 0
    return { sidebarWidth, sftpWidth }
  }, [viewportWidth, layout.sidebarWidth, layout.sftpWidth, layout.sidebarOpen, sftp.open])

  // One group per tab: on its own a session is a tab of one pane, and a split
  // adds panes to the tab its source pane was in.
  const groups = useMemo(
    () => paneGroups(sessions.map((s) => s.id), layout.splits),
    [sessions, layout.splits]
  )
  const activeGroup = groups.find((group) => group.members.includes(activeId ?? '')) ?? null

  const focusPane = (sessionId: string): void => {
    multiExec.focusPane(false)
    activate(sessionId)
  }

  const closeGroup = (group: PaneGroup): void => {
    for (const id of group.members) void close(id)
  }

  return (
    <div
      className={`app ${multiExec.enabled ? 'multiexec-armed' : ''} ${sftp.open ? 'with-sftp' : ''} ${
        layout.sidebarOpen ? '' : 'sidebar-hidden'
      }`}
      // The grid reads its columns from these, so a drag is a variable change
      // and never a re-layout of the panels themselves.
      style={
        {
          '--sidebar-width': `${shownWidths.sidebarWidth}px`,
          '--sftp-width': `${shownWidths.sftpWidth}px`
        } as React.CSSProperties
      }
    >
      {layout.sidebarOpen && (
        <Sidebar onOpen={openSession} onOpenLocal={() => void useSessions.getState().openLocal()} />
      )}

      {layout.sidebarOpen && (
        <PaneResizer
          side="left"
          width={shownWidths.sidebarWidth}
          label="Sessions panel width"
          onResize={(width) => resizePanel('sidebar', width)}
          onCommit={persistWidths}
          onReset={() => {
            resizePanel('sidebar', PANEL_LIMITS.sidebar.default)
            persistWidths()
          }}
        />
      )}

      <main className="workspace">
        <TabBar
          sessions={sessions}
          groups={groups}
          connections={connections}
          activeLeaderId={activeGroup?.leaderId ?? null}
          multiExecActive={multiExec.paneFocused}
          sidebarOpen={layout.sidebarOpen}
          sftpOpen={sftp.open}
          overview={layout.overview}
          onToggleSidebar={layout.toggleSidebar}
          onToggleSftp={sftp.toggle}
          onToggleOverview={layout.toggleOverview}
          onActivate={focusPane}
          onActivateMultiExec={() => multiExec.focusPane(true)}
          onClose={closeGroup}
          onDuplicate={(id) => void duplicate(id)}
        />

        {/*
          Every tab keeps its panes mounted whichever layout is on screen, so
          switching tabs — or turning the overview on — never disposes a
          terminal and never loses its scrollback. Only the classes change.
        */}
        <div className={`terminal-area ${layout.overview ? 'overview' : ''}`}>
          {groups.map((group) => {
            const showing =
              layout.overview || (!multiExec.paneFocused && group.leaderId === activeGroup?.leaderId)
            const split = group.members.length > 1
            return (
              <div
                key={group.leaderId}
                className={`pane-group ${group.direction} ${split ? 'split' : ''} ${
                  showing ? '' : 'hidden'
                }`}
              >
                {group.members.map((id) => (
                  <TerminalView
                    key={id}
                    sessionId={id}
                    title={sessions.find((s) => s.id === id)?.title ?? ''}
                    showing={showing}
                    focused={showing && id === activeId && !multiExec.paneFocused}
                    marked={layout.overview || split}
                    prefs={prefs.terminal}
                    appearance={resolvedAppearance}
                    onFocusRequest={focusPane}
                    onInput={(sessionId, data) => {
                      // While armed, keystrokes in a target go to every target at once.
                      if (!useMultiExec.getState().isTarget(sessionId)) return false
                      void useMultiExec.getState().sendKeys(data)
                      return true
                    }}
                  />
                ))}
              </div>
            )
          })}

          {multiExec.enabled && (
            <div
              className={`pane-group ${
                layout.overview || multiExec.paneFocused ? '' : 'hidden'
              }`}
            >
              <MultiExecPanel
                sessions={sessions}
                prefs={prefs.terminal}
                active={multiExec.paneFocused}
              />
            </div>
          )}

          {sessions.length === 0 && !multiExec.paneFocused && (
            <div className="workspace-empty">
              <h1>MOTERM</h1>
              {busyProfile ? (
                <p>Connecting to {busyProfile.name}…</p>
              ) : (
                <p>Double-click a saved session to connect, or press ⌘N to add one.</p>
              )}
            </div>
          )}
        </div>

        <NoticeBar />
      </main>

      {sftp.open && (
        <PaneResizer
          side="right"
          width={shownWidths.sftpWidth}
          label="SFTP panel width"
          onResize={(width) => resizePanel('sftp', width)}
          onCommit={persistWidths}
          onReset={() => {
            resizePanel('sftp', PANEL_LIMITS.sftp.default)
            persistWidths()
          }}
        />
      )}

      <SftpPanel />

      <ContextMenu />

      {/* Nothing dropped on a terminal happens until this has been answered. */}
      <DropConfirm />

      {/* One tooltip for the whole window: same pause, same box, everywhere —
          including over the buttons that are disabled and need it most. */}
      <Tooltip />

      <Preferences
        open={prefsOpen}
        prefs={prefs}
        onClose={() => setPrefsOpen(false)}
        onSave={(next) => {
          savePrefs(next)
          setPrefsOpen(false)
        }}
      />
      <GroupDialog />
      <DeleteGroupDialog />
      <DemoPanel appearance={resolvedAppearance} onPrefsChange={(demo) => patchPrefs({ demo })} />
      <ProfileEditor />
      <HostKeyDialog />
      <AuthDialog />
    </div>
  )
}
