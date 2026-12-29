import { useEffect, useMemo, useState } from 'react'
import type { ServerGroup, ServerProfile } from '../../../shared/types.js'
import { matchesFilter, useProfiles } from '../state/profiles.js'
import { useSessions } from '../state/sessions.js'

interface SidebarProps {
  /** Double-clicking a saved session opens a terminal for it. */
  onOpen: (profile: ServerProfile) => void
  /** Opens a shell on this Mac, which needs no saved session at all. */
  onOpenLocal: () => void
}

export function Sidebar({ onOpen, onOpenLocal }: SidebarProps): React.JSX.Element {
  const {
    profiles,
    groups,
    filter,
    selectedId,
    setFilter,
    select,
    openEditor,
    openGroupPrompt,
    toggleGroup
  } = useProfiles()

  const visible = useMemo(
    () => profiles.filter((p) => matchesFilter(p, filter)),
    [profiles, filter]
  )

  const ungrouped = visible.filter((p) => !p.groupId)
  const byGroup = (group: ServerGroup): ServerProfile[] =>
    visible.filter((p) => p.groupId === group.id)

  const isEmpty = profiles.length === 0

  // The renderer is sandboxed and has no os.homedir(); the main process does.
  const [home, setHome] = useState('~')
  useEffect(() => {
    void window.moterm.shell.homeDir().then(setHome)
  }, [])

  const renderGroup = (group: ServerGroup): React.JSX.Element | null => {
    const members = byGroup(group)
    if (filter.trim() && members.length === 0) return null
    return (
      <section key={group.id} className="group">
        <button
          className="group-header"
          onClick={() => void toggleGroup(group)}
          aria-expanded={!group.collapsed}
          title={groupTip(group, members.length)}
          // Tells the right-click menu which group it is over.
          data-group-id={group.id}
        >
          <span className={`disclosure ${group.collapsed ? 'collapsed' : ''}`}>▾</span>
          <span className="group-name">{group.name}</span>
          {group.pinnedAt && <PinMark />}
          <span className="group-count">{members.length}</span>
        </button>
        {!group.collapsed &&
          members.map((profile) => (
            <ProfileRow
              key={profile.id}
              profile={profile}
              selected={profile.id === selectedId}
              indented
              onSelect={() => select(profile.id)}
              onOpen={() => onOpen(profile)}
              onEdit={() => openEditor(profile)}
            />
          ))}
      </section>
    )
  }

  return (
    <aside className="sidebar">
      <div className="titlebar-drag" />

      <div className="sidebar-toolbar">
        <input
          className="sidebar-search"
          type="search"
          placeholder="Search sessions"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          aria-label="Search sessions"
        />
        <button
          className="icon-button"
          title="New session (⌘N)"
          aria-label="New session"
          onClick={() => openEditor('new')}
        >
          +
        </button>
      </div>

      <div className="sidebar-scroll">
        {/*
          This Mac, always here and never saved anywhere: it is not a server to
          connect to, it is the machine MOTERM is already running on. It sits
          above the saved sessions because it is the one that is always there.
        */}
        <div
          className="profile-row local-row"
          onClick={onOpenLocal}
          onDoubleClick={onOpenLocal}
          onKeyDown={(e) => {
            if (e.key === 'Enter') onOpenLocal()
          }}
          role="button"
          tabIndex={0}
          title={`Open a terminal on this Mac, in ${home}\nRun commands here, and drag files to and from it`}
          data-copy-text={home}
          data-copy-label="Copy Home Folder Path"
        >
          <span className="profile-dot local-dot" />
          <span className="profile-text">
            <span className="profile-name">This Mac</span>
            <span className="profile-host">{home}</span>
          </span>
        </div>

        {isEmpty && (
          <div className="sidebar-empty">
            <p>No saved sessions yet.</p>
            <button
              className="link-button"
              title="Add a server to connect to (⌘N)"
              onClick={() => openEditor('new')}
            >
              Add your first server
            </button>
          </div>
        )}

        {groups.filter((group) => group.pinnedAt).map(renderGroup)}

        {ungrouped.map((profile) => (
          <ProfileRow
            key={profile.id}
            profile={profile}
            selected={profile.id === selectedId}
            onSelect={() => select(profile.id)}
            onOpen={() => onOpen(profile)}
            onEdit={() => openEditor(profile)}
          />
        ))}

        {groups.filter((group) => !group.pinnedAt).map(renderGroup)}
      </div>

      <div className="sidebar-footer">
        <button className="link-button" title="New group (⇧⌘N)" onClick={() => openGroupPrompt()}>
          + New group
        </button>
      </div>
    </aside>
  )
}

/**
 * What a group's heading says when the pointer rests on it.
 *
 * An empty group has nothing to show or hide, so it says nothing. That has to
 * be an empty title rather than none: see `claimTip`.
 */
function groupTip(group: ServerGroup, count: number): string {
  if (count === 0) return ''
  const what = count === 1 ? 'the session' : `the ${count} sessions`
  return `${group.collapsed ? 'Show' : 'Hide'} ${what} in ${group.name}`
}

function PinMark(): React.JSX.Element {
  return (
    <svg className="group-pin" viewBox="0 0 16 16" role="img" aria-label="Pinned to the top">
      <path d="M5 1h6v1.5l-1 .8v3.4l2.2 2.1V10H8.7v4L8 15.5 7.3 14v-4H3.8V8.8L6 6.7V3.3l-1-.8z" />
    </svg>
  )
}

interface ProfileRowProps {
  profile: ServerProfile
  selected: boolean
  indented?: boolean
  onSelect: () => void
  onOpen: () => void
  onEdit: () => void
}

function ProfileRow({
  profile,
  selected,
  indented,
  onSelect,
  onOpen,
  onEdit
}: ProfileRowProps): React.JSX.Element {
  // A "Password" session may well have got in with a key, so it says which.
  const signedInWith = useSessions(
    ({ connections }) =>
      Object.values(connections).find((c) => c.profileId === profile.id && c.status === 'connected')
        ?.signedInWith
  )
  return (
    <div
      className={`profile-row ${selected ? 'selected' : ''} ${indented ? 'indented' : ''}`}
      onClick={onSelect}
      onDoubleClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen()
      }}
      role="button"
      tabIndex={0}
      title={`${profile.username}@${profile.host}:${profile.port}`}
      /* Right-click offers the login line, which is the string anyone actually
         wants out of this row, and the session's name. */
      data-copy-text={`${profile.username}@${profile.host}`}
      data-copy-label="Copy user@host"
      data-copy-alt-text={profile.name}
      data-copy-alt-label="Copy Session Name"
    >
      <span className="profile-dot" style={profile.color ? { background: profile.color } : undefined} />
      <span className="profile-text">
        <span className="profile-name">{profile.name}</span>
        <span className="profile-host">
          {profile.username}@{profile.host}
          {profile.port !== 22 ? `:${profile.port}` : ''}
        </span>
        {signedInWith && (
          <span className="profile-host" title={`Signed in with ${signedInWith}`}>
            via {signedInWith}
          </span>
        )}
      </span>
      <button
        className="row-edit"
        title="Edit session"
        aria-label={`Edit ${profile.name}`}
        onClick={(e) => {
          e.stopPropagation()
          onEdit()
        }}
      >
        ⋯
      </button>
    </div>
  )
}
