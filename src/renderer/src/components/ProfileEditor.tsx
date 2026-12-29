import { useEffect, useState } from 'react'
import type { AuthMethod, NewServerProfile, ServerProfile } from '../../../shared/types.js'
import { useProfiles } from '../state/profiles.js'

const BLANK: NewServerProfile = {
  name: '',
  host: '',
  port: 22,
  username: '',
  auth: 'password',
  groupId: null
}

export function ProfileEditor(): React.JSX.Element | null {
  const { editing, groups, closeEditor, save, remove, addGroup } = useProfiles()
  const [form, setForm] = useState<NewServerProfile>(BLANK)
  const [secret, setSecret] = useState('')
  const [secretTouched, setSecretTouched] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  // Non-null while the inline "new group" form is open; holds the typed name.
  const [groupDraft, setGroupDraft] = useState<string | null>(null)

  const existing: ServerProfile | null = editing && editing !== 'new' ? editing : null

  useEffect(() => {
    if (!editing) return
    setError(null)
    setSecret('')
    setSecretTouched(false)
    setGroupDraft(null)
    if (editing === 'new') {
      setForm(BLANK)
    } else {
      const { id: _id, createdAt: _c, updatedAt: _u, hasStoredSecret: _h, ...rest } = editing
      setForm(rest)
    }
  }, [editing])

  if (!editing) return null

  const patch = <K extends keyof NewServerProfile>(key: K, value: NewServerProfile[K]): void =>
    setForm((prev) => ({ ...prev, [key]: value }))

  const secretLabel = form.auth === 'key' ? 'Key passphrase' : 'Password'
  const secretPlaceholder = existing?.hasStoredSecret
    ? 'Stored in the system keychain — type to replace'
    : `Optional — stored in the keychain, never in a config file`

  // Create the group and select it, so the session lands in it on save.
  const createGroup = async (): Promise<void> => {
    const name = (groupDraft ?? '').trim()
    if (!name) return setError('A group needs a name.')
    if (groups.some((g) => g.name.toLowerCase() === name.toLowerCase())) {
      return setError('There is already a group with that name.')
    }
    setError(null)
    try {
      const group = await addGroup(name)
      patch('groupId', group.id)
      setGroupDraft(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  const submit = async (): Promise<void> => {
    if (!form.host.trim()) return setError('A hostname or IP address is required.')
    if (!form.username.trim()) return setError('A username is required.')
    if (form.auth === 'key' && !form.privateKeyPath?.trim()) {
      return setError('Choose a private key file, or switch the authentication method.')
    }

    setBusy(true)
    setError(null)
    try {
      await save(form, secretTouched ? secret : null, existing?.id)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  const onDelete = async (): Promise<void> => {
    if (!existing) return
    setBusy(true)
    try {
      await remove(existing.id)
      closeEditor()
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="sheet-backdrop" onClick={closeEditor}>
      <div
        className="sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label={existing ? 'Edit session' : 'New session'}
      >
        <h2>{existing ? 'Edit session' : 'New session'}</h2>

        <div className="field-grid">
          <label htmlFor="pf-name">Name</label>
          <input
            id="pf-name"
            value={form.name}
            placeholder={form.host || 'My server'}
            onChange={(e) => patch('name', e.target.value)}
            autoFocus
          />

          <label htmlFor="pf-host">Host</label>
          <div className="split-row">
            <input
              id="pf-host"
              className="host-input"
              value={form.host}
              placeholder="10.0.0.5 or server.example.com"
              spellCheck={false}
              autoComplete="off"
              onChange={(e) => patch('host', e.target.value)}
            />
            <span className="port-label" aria-hidden="true">
              :
            </span>
            <input
              className="port-input"
              type="number"
              min={1}
              max={65535}
              value={form.port}
              placeholder="22"
              aria-label="Port"
              title="Port"
              onChange={(e) => patch('port', Number(e.target.value))}
            />
          </div>

          <label htmlFor="pf-user">Username</label>
          <input
            id="pf-user"
            value={form.username}
            placeholder="root"
            onChange={(e) => patch('username', e.target.value)}
          />

          <label htmlFor="pf-auth">Authentication</label>
          <select
            id="pf-auth"
            value={form.auth}
            onChange={(e) => patch('auth', e.target.value as AuthMethod)}
          >
            <option value="password">Password</option>
            <option value="key">Private key</option>
            <option value="agent">SSH agent</option>
          </select>

          {form.auth === 'key' && (
            <>
              <label htmlFor="pf-key">Private key</label>
              <input
                id="pf-key"
                value={form.privateKeyPath ?? ''}
                placeholder="~/.ssh/id_ed25519"
                onChange={(e) => patch('privateKeyPath', e.target.value)}
              />
            </>
          )}

          {form.auth !== 'agent' && (
            <>
              <label htmlFor="pf-secret">{secretLabel}</label>
              <input
                id="pf-secret"
                type="password"
                value={secret}
                placeholder={secretPlaceholder}
                onChange={(e) => {
                  setSecret(e.target.value)
                  setSecretTouched(true)
                }}
              />
            </>
          )}

          <label htmlFor="pf-group">Group</label>
          {groupDraft === null ? (
            <div className="split-row">
              <select
                id="pf-group"
                value={form.groupId ?? ''}
                onChange={(e) => patch('groupId', e.target.value || null)}
              >
                <option value="">No group</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name}
                  </option>
                ))}
              </select>
              <button
                className="secondary"
                onClick={() => setGroupDraft('')}
                title="Make a new group and put this session in it"
              >
                New group
              </button>
            </div>
          ) : (
            // Electron has no window.prompt(), so the name is asked for here.
            <div className="split-row">
              <input
                id="pf-group"
                value={groupDraft}
                placeholder="Group name"
                autoFocus
                onChange={(e) => setGroupDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    void createGroup()
                  } else if (e.key === 'Escape') {
                    e.preventDefault()
                    setGroupDraft(null)
                  }
                }}
              />
              <button
                className="primary"
                onClick={() => void createGroup()}
                title="Create this group"
              >
                Add
              </button>
              <button
                className="secondary"
                onClick={() => setGroupDraft(null)}
                title="Go back to the list of groups"
              >
                Cancel
              </button>
            </div>
          )}
        </div>

        {form.auth === 'password' && (
          <p className="hint">
            If the server accepts SSH keys, the ones the ssh command would use are tried first.
          </p>
        )}
        {existing?.hasStoredSecret && !secretTouched && (
          <p className="hint">A {secretLabel.toLowerCase()} is stored for this session.</p>
        )}
        {error && <p className="error">{error}</p>}

        <div className="sheet-actions">
          {existing && (
            <button
              className="danger"
              onClick={() => void onDelete()}
              disabled={busy}
              title="Forget this saved session and anything stored for it"
            >
              Delete
            </button>
          )}
          <span className="spacer" />
          <button
            className="secondary"
            onClick={closeEditor}
            disabled={busy}
            title="Close without keeping these changes"
          >
            Cancel
          </button>
          <button
            className="primary"
            onClick={() => void submit()}
            disabled={busy}
            title={existing ? 'Save this session' : 'Save this session to the sessions panel'}
          >
            {existing ? 'Save' : 'Create'}
          </button>
        </div>
      </div>
    </div>
  )
}
