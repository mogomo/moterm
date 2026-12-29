import { useEffect, useState } from 'react'
import { useProfiles } from '../state/profiles.js'

/**
 * The warning before a group is deleted along with the sessions in it.
 *
 * An empty group never gets this far: there is nothing in it to lose.
 */
export function DeleteGroupDialog(): React.JSX.Element | null {
  const { groups, profiles, deletingGroupId, cancelDeleteGroup, removeGroup } = useProfiles()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!deletingGroupId) return
    setError(null)
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') cancelDeleteGroup()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [deletingGroupId, cancelDeleteGroup])

  const group = groups.find((g) => g.id === deletingGroupId)
  if (!group) return null

  // Every session in the group, not only the ones a search is showing.
  const count = profiles.filter((p) => p.groupId === group.id).length

  const confirm = async (): Promise<void> => {
    setBusy(true)
    try {
      await removeGroup(group.id, true)
      cancelDeleteGroup()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="sheet-backdrop group-backdrop" onClick={cancelDeleteGroup}>
      <div
        className="sheet sheet-danger"
        onClick={(e) => e.stopPropagation()}
        role="alertdialog"
        aria-label="Delete group"
      >
        <h2>Warning: The group is not empty</h2>
        <p>
          “{group.name}” contains {count} saved {count === 1 ? 'session' : 'sessions'}. Deleting
          the group also deletes {count === 1 ? 'that session and its' : 'those sessions and their'}{' '}
          saved {count === 1 ? 'password' : 'passwords'}. This cannot be undone. Terminals that are
          already open stay open.
        </p>

        {error && <p className="error">{error}</p>}

        <div className="sheet-actions">
          <span className="spacer" />
          <button className="danger-filled" disabled={busy} onClick={() => void confirm()}>
            Delete group and all its sessions
          </button>
          <button className="secondary" disabled={busy} autoFocus onClick={cancelDeleteGroup}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  )
}
