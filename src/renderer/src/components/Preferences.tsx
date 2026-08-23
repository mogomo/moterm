import { useEffect, useState } from 'react'
import type { AppPrefs } from '../../../shared/types.js'

interface PreferencesProps {
  open: boolean
  prefs: AppPrefs
  onClose: () => void
  onSave: (prefs: AppPrefs) => void
}

/** Fonts that ship with macOS and read well in a terminal. */
const FONT_CHOICES = [
  { label: 'SF Mono', value: 'SFMono-Regular, Menlo, Monaco, "Courier New", monospace' },
  { label: 'Menlo', value: 'Menlo, Monaco, "Courier New", monospace' },
  { label: 'Monaco', value: 'Monaco, Menlo, "Courier New", monospace' },
  { label: 'Courier New', value: '"Courier New", Courier, monospace' },
  { label: 'Andale Mono', value: '"Andale Mono", Menlo, monospace' }
]

export function Preferences({ open, prefs, onClose, onSave }: PreferencesProps): React.JSX.Element | null {
  const [draft, setDraft] = useState<AppPrefs>(prefs)

  useEffect(() => setDraft(prefs), [prefs, open])

  if (!open) return null

  const terminal = draft.terminal
  const patchTerminal = <K extends keyof AppPrefs['terminal']>(
    key: K,
    value: AppPrefs['terminal'][K]
  ): void => setDraft((prev) => ({ ...prev, terminal: { ...prev.terminal, [key]: value } }))

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Preferences">
        <h2>Preferences</h2>

        <div className="field-grid">
          <label htmlFor="pref-font">Font</label>
          <select
            id="pref-font"
            value={terminal.fontFamily}
            onChange={(e) => patchTerminal('fontFamily', e.target.value)}
          >
            {FONT_CHOICES.map((font) => (
              <option key={font.label} value={font.value}>
                {font.label}
              </option>
            ))}
            {!FONT_CHOICES.some((f) => f.value === terminal.fontFamily) && (
              <option value={terminal.fontFamily}>Custom</option>
            )}
          </select>

          <label htmlFor="pref-size">Size</label>
          <input
            id="pref-size"
            type="number"
            min={8}
            max={32}
            value={terminal.fontSize}
            onChange={(e) => patchTerminal('fontSize', Number(e.target.value))}
          />

          <label htmlFor="pref-line">Line height</label>
          <input
            id="pref-line"
            type="number"
            min={1}
            max={2}
            step={0.05}
            value={terminal.lineHeight}
            onChange={(e) => patchTerminal('lineHeight', Number(e.target.value))}
          />

          <label htmlFor="pref-appearance">Appearance</label>
          <select
            id="pref-appearance"
            value={draft.appearance}
            onChange={(e) =>
              setDraft((prev) => ({ ...prev, appearance: e.target.value as AppPrefs['appearance'] }))
            }
          >
            <option value="system">Follow system</option>
            <option value="dark">Dark — light text on mocha</option>
            <option value="light">Light — black text on white</option>
          </select>

          <label htmlFor="pref-scrollback">Scrollback</label>
          <input
            id="pref-scrollback"
            type="number"
            min={500}
            max={200000}
            step={500}
            value={terminal.scrollback}
            onChange={(e) => patchTerminal('scrollback', Number(e.target.value))}
          />

          <label htmlFor="pref-keepalive">Keepalive (s)</label>
          <input
            id="pref-keepalive"
            type="number"
            min={0}
            max={300}
            value={draft.keepaliveInterval}
            onChange={(e) =>
              setDraft((prev) => ({ ...prev, keepaliveInterval: Number(e.target.value) }))
            }
          />
        </div>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={terminal.cursorBlink}
            onChange={(e) => patchTerminal('cursorBlink', e.target.checked)}
          />
          Blinking cursor
        </label>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={draft.confirmOnClose}
            onChange={(e) => setDraft((prev) => ({ ...prev, confirmOnClose: e.target.checked }))}
          />
          Ask before closing a connected tab
        </label>

        <label
          className="checkbox-row"
          title="A drop on a terminal runs a command in a live shell. With this on, MOTERM shows what it is about to do — which files, from where, into which folder on which host — and does nothing until you agree."
        >
          <input
            type="checkbox"
            checked={draft.confirmFileDrops}
            onChange={(e) => setDraft((prev) => ({ ...prev, confirmFileDrops: e.target.checked }))}
          />
          Confirm file drops on terminals
        </label>

        <p className="hint" style={{ marginTop: 12 }}>
          Text size can also be changed at any time with ⌘+ and ⌘− (⌘0 resets), and
          appearance with ⌘⌥D and ⌘⌥L. Open terminals update in place — scrollback is kept.
        </p>

        <div className="sheet-actions">
          <span className="spacer" />
          <button className="secondary" onClick={onClose} title="Close without keeping these changes">
            Cancel
          </button>
          <button
            className="primary"
            onClick={() => onSave(draft)}
            title="Save these settings and apply them everywhere"
          >
            Save
          </button>
        </div>
      </div>
    </div>
  )
}
