import { useEffect, useMemo } from 'react'
import { isLocalConnection } from '../../../shared/types.js'
import { moveRefusedReason, type DeliveryPlan, type Destination } from '../lib/delivery.js'
import { targetForChoice } from '../lib/send-files.js'
import { buildSendMenu, destinationChoices, type SendChoice } from '../lib/send-targets.js'
import { useSendTarget, useTargetSnapshot } from '../lib/use-targets.js'
import { useDropConfirm } from '../state/drop-confirm.js'
import { useShellState } from '../state/shell-state.js'
import { FolderPicker } from './FolderPicker.js'

/**
 * What is about to happen to the files that were just dropped.
 *
 * A drop is a gesture: a pointer was somewhere when a button came up. What it
 * sets off is a command in a live shell on a live machine. So the gesture picks
 * the plan and this is where the plan is agreed to.
 *
 * It says four things and stops: what, from where, to which terminal, into
 * which folder. Cancel leaves the world exactly as it was — nothing has been
 * staged, uploaded or typed by the time this is on screen — and agreeing hands
 * the copy to the queue and closes this at once, so the next thing the person
 * does is not waiting.
 */
export function DropConfirm(): React.JSX.Element | null {
  const {
    plan,
    error,
    choosingTarget,
    choosingFolder,
    dontAskAgain,
    setAction,
    setDestination,
    setChoosingTarget,
    setChoosingFolder,
    setDontAskAgain,
    retarget,
    confirm,
    cancel
  } = useDropConfirm()

  // The target as it is *now*, not as it was when the file was let go: a
  // connection can drop and a shell can move between the two moments.
  const live = useSendTarget(plan?.target.sessionId ?? '')
  const activity = useShellState((state) =>
    plan ? (state.shells[plan.target.sessionId]?.activity ?? 'unknown') : 'unknown'
  )

  useEffect(() => {
    if (!plan) return
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault()
        cancel()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [plan, cancel])

  if (!plan) return null

  const target = live ?? plan.target
  const moveRefused = moveRefusedReason(plan)

  /*
   * A shell in the middle of something is not a shell you can type a `cp` into
   * — the line would be swallowed by whatever is reading input. When a shell
   * reports what it is doing, this waits for it and unblocks by itself. A shell
   * that reports nothing is not assumed to be busy: blocking on a guess would
   * stop a perfectly ordinary drop for ever.
   */
  const busy = activity === 'running'
  const blocked = !target.usable || busy
  const blockReason = !target.usable
    ? (target.reason ?? 'That terminal cannot take files right now.')
    : busy
      ? `${target.title} is busy — waiting for a prompt…`
      : null

  const what = plan.files.length === 1 ? plan.files[0]! : `${plan.files.length} files`
  const verb = plan.action === 'move' ? 'Move' : 'Copy'

  // The folder browser takes the whole sheet: it is one question, and the panel
  // behind it has nothing to add while it is being answered.
  if (choosingFolder) {
    return (
      <FolderPicker
        connectionId={target.connectionId}
        startPath={target.directory.path ?? '.'}
        machine={target.host}
        onPick={(path) => setDestination({ kind: 'folder', path })}
        onCancel={() => setChoosingFolder(false)}
      />
    )
  }

  return (
    <div className="sheet-backdrop drop-confirm-backdrop" onClick={cancel}>
      <div
        className="sheet"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Confirm file drop"
      >
        <h2>
          {verb} {what}
        </h2>

        {choosingTarget ? (
          <TargetChooser
            excludeSessionId={plan.source.sessionId ?? null}
            onPick={(choice) => {
              void targetForChoice(choice).then((picked) => {
                if (picked) retarget(picked)
                else setChoosingTarget(false)
              })
            }}
            onBack={() => setChoosingTarget(false)}
          />
        ) : (
          <>
            <div className="drop-confirm-files">
              {plan.files.map((name, index) => (
                <span className="drop-confirm-file" key={`${name}-${index}`} title={name}>
                  {name}
                </span>
              ))}
            </div>

            <div className="drop-confirm-route">
              <span className="drop-confirm-from" title={plan.source.folder ?? undefined}>
                {plan.source.label}
              </span>
              <span className="drop-confirm-arrow" aria-hidden="true">
                →
              </span>
              <span className="drop-confirm-to">
                {target.title}
                {target.title !== target.host && (
                  <span className="drop-confirm-dim"> · {target.host}</span>
                )}
              </span>
              {plan.crossesNetwork && (
                <span className="drop-confirm-badge" title="The files travel over the link">
                  over the network
                </span>
              )}
            </div>

            <DestinationChooser
              plan={plan}
              onPick={setDestination}
              onBrowse={() => setChoosingFolder(true)}
            />

            {blockReason && <p className="drop-confirm-blocked">{blockReason}</p>}
            {error && <p className="error">{error}</p>}

            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={dontAskAgain}
                onChange={(e) => setDontAskAgain(e.target.checked)}
              />
              Don&apos;t ask again
            </label>

            <div className="sheet-actions">
              <button
                className="secondary"
                onClick={() => setChoosingTarget(true)}
                title="Send these to a different terminal"
              >
                Change target…
              </button>
              <span className="spacer" />
              <button className="secondary" onClick={cancel} title="Nothing has happened yet">
                Cancel
              </button>
              <button
                className="secondary"
                onClick={() => {
                  setAction('move')
                  useDropConfirm.getState().confirm()
                }}
                disabled={blocked || moveRefused !== null}
                title={moveRefused ?? 'The originals leave where they are'}
              >
                Move
              </button>
              <button
                className="primary"
                onClick={() => {
                  setAction('copy')
                  useDropConfirm.getState().confirm()
                }}
                disabled={blocked}
                autoFocus
                title="Queue it and carry on"
              >
                Copy
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}

/**
 * Which folder on the far machine the files go into.
 *
 * The first option needs nothing to be known and is right even for a shell that
 * has never said a word about itself — it is `.`, resolved by the shell — which
 * is why it is the one selected to begin with. The others are offered when they
 * mean something: the folder the files came out of, and any folder at all.
 */
function DestinationChooser({
  plan,
  onPick,
  onBrowse
}: {
  plan: DeliveryPlan
  onPick: (destination: Destination) => void
  onBrowse: () => void
}): React.JSX.Element {
  const choices = destinationChoices(plan.target, plan.source)
  const picked = plan.destination

  /** Which line is the one in force — a browsed folder shows on the last. */
  const isCurrent = (id: string): boolean => {
    if (picked.kind === 'shell') return id === 'shell'
    const source = choices.find((choice) => choice.id === 'source')
    if (source && source.destination.kind === 'folder' && source.destination.path === picked.path) {
      return id === 'source'
    }
    return id === 'folder'
  }

  return (
    <fieldset className="drop-confirm-into">
      <legend>Into</legend>
      {choices.map((choice) => {
        const chosen = isCurrent(choice.id)
        const browsed = choice.id === 'folder' && chosen && picked.kind === 'folder'
        // A reason is a sentence and a folder is a path; only one of them wants
        // to be set in the terminal's typeface.
        const showing = browsed && picked.kind === 'folder' ? picked.path : (choice.reason ?? choice.detail)
        const isPath = choice.reason === null || browsed
        return (
          <button
            key={choice.id}
            className={`drop-confirm-option ${chosen ? 'chosen' : ''}`}
            disabled={!choice.available}
            title={choice.reason ?? choice.detail}
            onClick={() => (choice.id === 'folder' ? onBrowse() : onPick(choice.destination))}
          >
            <span className="drop-confirm-tick" aria-hidden="true">
              {chosen ? '●' : '○'}
            </span>
            <span className="drop-confirm-option-name">
              {browsed ? 'Chosen folder' : choice.label}
            </span>
            <span className={`drop-confirm-option-detail ${isPath ? '' : 'reason'}`}>
              {showing}
            </span>
          </button>
        )
      })}
    </fieldset>
  )
}

/**
 * The same list of destinations the "Send to…" menu offers, inside the panel.
 *
 * Built the moment it is opened, from the same one place — so a tab that closed
 * while the panel was up is not on it, and a terminal that cannot take a drop
 * is on it, greyed, saying why.
 */
function TargetChooser({
  excludeSessionId,
  onPick,
  onBack
}: {
  excludeSessionId: string | null
  onPick: (choice: SendChoice) => void
  onBack: () => void
}): React.JSX.Element {
  const snapshot = useTargetSnapshot()
  const sections = useMemo(
    () => buildSendMenu(snapshot, { excludeSessionId }),
    [snapshot, excludeSessionId]
  )

  /*
   * Ask this Mac's own shells where they are, once, as the list opens. The
   * answers arrive into the store and the list redraws with them; the ones that
   * never answer simply show no folder, which costs nothing — which folder the
   * files go into is settled on the panel behind this, not here.
   */
  useEffect(() => {
    void useShellState
      .getState()
      .probeAll(
        snapshot.sessions.filter((s) => isLocalConnection(s.connectionId)).map((s) => s.id)
      )
    // Deliberately once, when the chooser opens: this is a question, not a poll.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <>
      <div className="drop-confirm-targets">
        {sections.map((section) => (
          <div className="drop-confirm-group" key={section.id}>
            <div className="drop-confirm-group-name">{section.heading}</div>
            {section.items.map((item) => (
              <button
                key={item.id}
                className="drop-confirm-target"
                disabled={!item.enabled}
                title={item.reason ?? item.detail}
                onClick={() => onPick(item.choice)}
              >
                <span className="drop-confirm-target-name">{item.label}</span>
                <span className="drop-confirm-target-detail">{item.reason ?? item.detail}</span>
              </button>
            ))}
          </div>
        ))}
      </div>

      <div className="sheet-actions">
        <span className="spacer" />
        <button className="secondary" onClick={onBack} title="Go back without changing the target">
          Back
        </button>
      </div>
    </>
  )
}
