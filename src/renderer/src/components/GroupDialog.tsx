import { useEffect, useState } from 'react'
import { useProfiles } from '../state/profiles.js'

/**
 * Create a sidebar group.
 *
 * Electron's renderer has no window.prompt(), so the name is asked for with a
 * real sheet. It is mounted once and opened from the store, so File › New
 * Group and both sidebar buttons all reach the same dialog.
 */
export function GroupDialog(): React.JSX.Element | null {
  const { groups, addGroup, groupPrompt: open, closeGroupPrompt: onClose } = useProfiles()
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      setName('')
      setError(null)
    }
  }, [open])

  if (!open) return null

  const submit = async (): Promise<void> => {
    const trimmed = name.trim()
    if (!trimmed) return setError('A group needs a name.')
    if (groups.some((g) => g.name.toLowerCase() === trimmed.toLowerCase())) {
      return setError('There is already a group with that name.')
    }
    setBusy(true)
    try {
      await addGroup(trimmed)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="sheet-backdrop group-backdrop" onClick={onClose}>
      <div
        className="sheet sheet-narrow"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="New group"
      >
        <h2>New group</h2>

        <div className="prompt-field">
          <label htmlFor="group-name">Group name</label>
          <input
            id="group-name"
            value={name}
            placeholder="Production"
            autoFocus
            onChange={(e) => {
              setName(e.target.value)
              setError(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void submit()
              else if (e.key === 'Escape') onClose()
            }}
          />
        </div>

        {error && <p className="error">{error}</p>}

        <div className="sheet-actions">
          <span className="spacer" />
          <button
            className="secondary"
            onClick={onClose}
            disabled={busy}
            title="Close without creating a group"
          >
            Cancel
          </button>
          <button
            className="primary"
            onClick={() => void submit()}
            disabled={busy}
            title="Create this group in the sessions panel"
          >
            Create
          </button>
        </div>
      </div>
    </div>
  )
}
