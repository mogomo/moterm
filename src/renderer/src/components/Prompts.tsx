import { useEffect, useState } from 'react'
import { useSessions } from '../state/sessions.js'

/**
 * Host key verification. An unknown host is a routine first-connect; a *changed*
 * key is the alarming case, so it is styled and worded very differently.
 */
export function HostKeyDialog(): React.JSX.Element | null {
  const { hostKeyPrompt, answerHostKey } = useSessions()
  if (!hostKeyPrompt) return null

  const changed = hostKeyPrompt.verdict === 'changed'
  const target =
    hostKeyPrompt.port === 22
      ? hostKeyPrompt.host
      : `${hostKeyPrompt.host}:${hostKeyPrompt.port}`

  return (
    <div className="sheet-backdrop">
      <div className={`sheet ${changed ? 'sheet-danger' : ''}`} role="alertdialog">
        <h2>{changed ? '⚠︎ Host key has changed' : 'Unknown host key'}</h2>

        {changed ? (
          <p>
            The key offered by <strong>{target}</strong> does not match the one recorded in your
            known_hosts file. This happens after a legitimate server rebuild — but it is also what
            an interception attack looks like. Do not continue unless you know the host key changed.
          </p>
        ) : (
          <p>
            You have not connected to <strong>{target}</strong> before. Verify the fingerprint out
            of band if this host matters.
          </p>
        )}

        <div className="fingerprint">
          <span className="fingerprint-type">{hostKeyPrompt.keyType}</span>
          <code>{hostKeyPrompt.fingerprint}</code>
        </div>

        <div className="sheet-actions">
          <span className="spacer" />
          <button
            className="secondary"
            onClick={() => void answerHostKey(false)}
            title="Do not connect to this host"
          >
            Cancel
          </button>
          <button
            className={changed ? 'danger-filled' : 'primary'}
            onClick={() => void answerHostKey(true)}
            title={
              changed
                ? 'Trust the key this host is presenting now and record it in ~/.ssh/known_hosts'
                : 'Connect, and record this key in ~/.ssh/known_hosts'
            }
          >
            {changed ? 'Accept the new key' : 'Connect and remember'}
          </button>
        </div>
      </div>
    </div>
  )
}

/** Password, key passphrase, and keyboard-interactive challenges (2FA included). */
export function AuthDialog(): React.JSX.Element | null {
  const { authPrompt, answerAuth } = useSessions()
  const [values, setValues] = useState<string[]>([])
  const [save, setSave] = useState(false)

  useEffect(() => {
    setValues(authPrompt ? authPrompt.fields.map(() => '') : [])
    setSave(false)
  }, [authPrompt])

  if (!authPrompt) return null

  const submit = (): void => void answerAuth(values, save)

  return (
    <div className="sheet-backdrop">
      <div className="sheet" role="dialog">
        <h2>{authPrompt.title}</h2>
        {authPrompt.instructions && <p>{authPrompt.instructions}</p>}

        <div className="field-grid">
          {authPrompt.fields.map((field, index) => (
            <div key={`${field.prompt}-${index}`} className="prompt-field">
              <label htmlFor={`auth-${index}`}>{field.prompt}</label>
              <input
                id={`auth-${index}`}
                type={field.echo ? 'text' : 'password'}
                value={values[index] ?? ''}
                autoFocus={index === 0}
                onChange={(e) =>
                  setValues((prev) => {
                    const next = [...prev]
                    next[index] = e.target.value
                    return next
                  })
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') submit()
                }}
              />
            </div>
          ))}
        </div>

        {authPrompt.offerToSave && (
          <label className="checkbox-row">
            <input type="checkbox" checked={save} onChange={(e) => setSave(e.target.checked)} />
            Remember in the system keychain
          </label>
        )}

        <div className="sheet-actions">
          <span className="spacer" />
          <button
            className="secondary"
            onClick={() => void answerAuth([], false)}
            title="Give up on this connection"
          >
            Cancel
          </button>
          <button className="primary" onClick={submit} title="Send this answer to the server">
            Continue
          </button>
        </div>
      </div>
    </div>
  )
}

/** Transient error/info banner for things that are not worth a modal. */
export function NoticeBar(): React.JSX.Element | null {
  const { notice, dismissNotice } = useSessions()
  if (!notice) return null

  return (
    <div className={`notice notice-${notice.level}`}>
      <div className="notice-text">
        <strong>{notice.message}</strong>
        {notice.detail && <span>{notice.detail}</span>}
      </div>
      <button
        className="notice-close"
        onClick={dismissNotice}
        aria-label="Dismiss"
        title="Dismiss this message"
      >
        ×
      </button>
    </div>
  )
}
