import { useState } from 'react'
import type { ConnectionState, SessionState } from '../../../shared/types.js'
import { carriesFiles, dropOntoTerminal, localPathsFrom } from '../lib/file-drop.js'
import type { PaneGroup } from '../state/layout.js'
import { useMultiExec } from '../state/multiexec.js'

interface TabBarProps {
  sessions: SessionState[]
  /** One entry per tab; a tab holds more than one session once it is split. */
  groups: PaneGroup[]
  connections: Record<string, ConnectionState>
  /** The tab on screen, named by the session leading it. */
  activeLeaderId: string | null
  /** True when the Multi-Exec pane, not a terminal, is in front. */
  multiExecActive: boolean
  sidebarOpen: boolean
  sftpOpen: boolean
  overview: boolean
  onToggleSidebar: () => void
  onToggleSftp: () => void
  onToggleOverview: () => void
  onActivate: (id: string) => void
  onActivateMultiExec: () => void
  /** Closes a whole tab, which in a split means every pane in it. */
  onClose: (group: PaneGroup) => void
  onDuplicate: (id: string) => void
}

export function TabBar({
  sessions,
  groups,
  connections,
  activeLeaderId,
  multiExecActive,
  sidebarOpen,
  sftpOpen,
  overview,
  onToggleSidebar,
  onToggleSftp,
  onToggleOverview,
  onActivate,
  onActivateMultiExec,
  onClose,
  onDuplicate
}: TabBarProps): React.JSX.Element {
  const { enabled: multiExecOn, targets, excluded, disable } = useMultiExec()
  /** The tab a file drag is hovering, so it can say it will take the drop. */
  const [dropTab, setDropTab] = useState<string | null>(null)

  return (
    <div className="tabstrip">
      {/* The panel toggles live in the strip itself, so the sidebar and the
          SFTP browser can be shown or hidden without going to the menu. */}
      <button
        className={`panel-toggle ${sidebarOpen ? 'on' : ''}`}
        aria-pressed={sidebarOpen}
        aria-label={sidebarOpen ? 'Hide the sessions panel' : 'Show the sessions panel'}
        title={`${sidebarOpen ? 'Hide' : 'Show'} the sessions panel (⌘B)`}
        onClick={onToggleSidebar}
      >
        ◧
      </button>

      <div className="tabbar">
        {groups.map((group) => {
          const session = sessions.find((s) => s.id === group.leaderId)
          if (!session) return null

          const connection = connections[session.connectionId]
          const status = connection?.status ?? session.status
          const local = session.kind === 'local'
          // Several tabs on one connection is the normal case; show it.
          const shared = (connection?.sessionCount ?? 0) > 1
          const panes = group.members.length
          const broadcasting =
            multiExecOn &&
            group.members.some((id) => targets.includes(id) && !excluded.includes(id))
          const isExcluded = group.members.every((id) => excluded.includes(id))
          const active = group.leaderId === activeLeaderId && !multiExecActive

          return (
            <div
              key={group.leaderId}
              className={`tab ${active ? 'active' : ''} ${broadcasting ? 'broadcasting' : ''} ${
                dropTab === group.leaderId ? 'drop-target' : ''
              } ${local ? 'tab-local' : ''}`}
              role="tab"
              aria-selected={active}
              /* How a drag out of the file panel finds the session behind this
                 tab; the panes carry `data-session-id` for the same purpose. */
              data-drop-session={group.leaderId}
              onClick={() => onActivate(group.leaderId)}
              onDoubleClick={() => onDuplicate(group.leaderId)}
              /* A tab takes a file drop on behalf of the terminal behind it,
                 so files can be sent to a session without switching to it. */
              onDragOver={(e) => {
                if (!carriesFiles(e.dataTransfer)) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'copy'
                setDropTab(group.leaderId)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTab(null)
              }}
              onDrop={(e) => {
                e.preventDefault()
                setDropTab(null)
                onActivate(group.leaderId)
                void dropOntoTerminal(group.leaderId, localPathsFrom(e.dataTransfer))
              }}
              title={`${session.title} — ${local ? 'a shell on this Mac' : status}${panes > 1 ? ` (${panes} panes)` : ''}${shared && !local ? ' (shared connection)' : ''}${isExcluded ? ' (excluded from Multi-Exec)' : ''}\nDrop files here to copy them into this terminal's folder`}
              data-copy-text={session.title}
              data-copy-label="Copy Tab Title"
            >
              <span className={`status-dot ${status} ${local ? 'local' : ''}`} />
              <span className="tab-title">{session.title}</span>
              {panes > 1 && (
                <span className="tab-panes" title={`Split into ${panes} panes`}>
                  ⊞{panes}
                </span>
              )}
              {broadcasting && (
                <span className="tab-multiexec" title="Receiving Multi-Exec input">
                  ⇶
                </span>
              )}
              {isExcluded && (
                <span className="tab-excluded" title="Excluded from Multi-Exec">
                  ⃠
                </span>
              )}
              {shared && (
                <span className="tab-badge" title="Another tab shares this server's connection">
                  ⇉
                </span>
              )}
              <button
                className="tab-close"
                aria-label={`Close ${session.title}`}
                title={`Close ${session.title}${panes > 1 ? ` and its ${panes} panes` : ''} (⌘W)`}
                onClick={(e) => {
                  e.stopPropagation()
                  onClose(group)
                }}
              >
                ×
              </button>
            </div>
          )
        })}

        {/* Multi-Exec gets a tab of its own, so its console is a pane like any
            terminal rather than a strip squeezed above them. */}
        {multiExecOn && (
          <div
            className={`tab tab-multiexec-pane ${multiExecActive ? 'active' : ''}`}
            role="tab"
            aria-selected={multiExecActive}
            onClick={onActivateMultiExec}
            title="Multi-Exec console"
          >
            <span className="multiexec-dot" />
            <span className="tab-title">Multi-Exec</span>
            <button
              className="tab-close"
              aria-label="Turn off Multi-Exec"
              title="Turn off Multi-Exec (Esc)"
              onClick={(e) => {
                e.stopPropagation()
                void disable()
              }}
            >
              ×
            </button>
          </div>
        )}
      </div>

      <button
        className={`panel-toggle ${overview ? 'on' : ''}`}
        aria-pressed={overview}
        aria-label={overview ? 'Show one terminal at a time' : 'Show all terminals at once'}
        title={`${overview ? 'Back to one terminal at a time' : 'Show all terminals at once'} (⇧⌘A)`}
        onClick={onToggleOverview}
      >
        ▦
      </button>

      <button
        className={`panel-toggle ${sftpOpen ? 'on' : ''}`}
        aria-pressed={sftpOpen}
        aria-label={sftpOpen ? 'Hide the SFTP panel' : 'Show the SFTP panel'}
        title={`${sftpOpen ? 'Hide' : 'Show'} the SFTP panel (⇧⌘F)`}
        onClick={onToggleSftp}
      >
        ◨
      </button>
    </div>
  )
}
