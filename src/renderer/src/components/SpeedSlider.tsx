import {
  ALL_AT_ONCE,
  DEFAULT_DEMO_TYPING_SPEED,
  DEMO_TYPING_SPEEDS
} from '../../../shared/demo-statements.js'

interface SpeedSliderProps {
  /** Characters per second, or `ALL_AT_ONCE`; one of `DEMO_TYPING_SPEEDS`. */
  value: number
  onChange: (speed: number) => void
}

/**
 * The typing speed, from Low to High.
 *
 * The slider moves between the speeds on the list rather than along a scale of
 * its own: a step at the slow end is one character per second, where that is
 * easy to see, and several at the fast end, where it is not.
 */
export function SpeedSlider({ value, onChange }: SpeedSliderProps): React.JSX.Element {
  const speeds: readonly number[] = DEMO_TYPING_SPEEDS
  const reading =
    value === ALL_AT_ONCE
      ? 'all at once'
      : `${value} ${value === 1 ? 'character' : 'characters'} per second`

  return (
    <label className="speed-slider" title="How fast each statement is typed">
      <span className="speed-reading">
        Typing speed: <strong>{reading}</strong>
        {value === DEFAULT_DEMO_TYPING_SPEED ? ' (default)' : ''}
      </span>
      <input
        type="range"
        min={0}
        max={speeds.length - 1}
        step={1}
        value={speeds.indexOf(value)}
        aria-label="Typing speed"
        aria-valuetext={reading}
        onChange={(e) => onChange(speeds[Number(e.target.value)] ?? DEFAULT_DEMO_TYPING_SPEED)}
      />
      <span className="speed-ticks" aria-hidden="true">
        {speeds.map((speed) => (
          <i key={speed} />
        ))}
      </span>
      <span className="speed-ends" aria-hidden="true">
        <span>Low</span>
        <span>High</span>
      </span>
    </label>
  )
}
