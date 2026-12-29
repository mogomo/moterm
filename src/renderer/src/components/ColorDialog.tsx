import { useState } from 'react'
import { MAX_CUSTOM_COLORS } from '../../../shared/demo-statements.js'
import { hexToRgb, hslToRgb, rgbToHex, rgbToHsl, type Hsl, type Rgb } from '../lib/color.js'

/** Eight to a row, from light to dark. */
const BASIC_COLORS = [
  '#ff8080', '#ffff80', '#80ff80', '#00ff80', '#80ffff', '#0080ff', '#ff80c0', '#ff80ff',
  '#ff0000', '#ffff00', '#80ff00', '#00ff40', '#00ffff', '#0080c0', '#8080c0', '#ff00ff',
  '#804040', '#ff8040', '#00ff00', '#008080', '#004080', '#8080ff', '#800040', '#ff0080',
  '#800000', '#ff8000', '#008000', '#008040', '#0000ff', '#0000a0', '#800080', '#8000ff',
  '#400000', '#804000', '#004000', '#004040', '#000080', '#000040', '#400040', '#400080',
  '#000000', '#808000', '#808040', '#808080', '#408080', '#c0c0c0', '#202020', '#ffffff'
]

interface ColorDialogProps {
  /** #rrggbb, or null for the terminal's own colour. */
  color: string | null
  bold: boolean
  customColors: string[]
  /** The terminal's colours, which the sample is shown in and on. */
  foreground: string
  background: string
  onOk: (color: string | null, customColors: string[]) => void
  onCancel: () => void
}

/** Where along an element the pointer is, from 0 to 1 each way. */
function fraction(event: React.PointerEvent<HTMLElement>): { x: number; y: number } {
  const box = event.currentTarget.getBoundingClientRect()
  const clamp = (n: number): number => Math.min(1, Math.max(0, n))
  return {
    x: clamp((event.clientX - box.left) / box.width),
    y: clamp((event.clientY - box.top) / box.height)
  }
}

/** Pointer handlers that report a press and the drag that follows it. */
function dragging(onMove: (at: { x: number; y: number }) => void): {
  onPointerDown: React.PointerEventHandler<HTMLElement>
  onPointerMove: React.PointerEventHandler<HTMLElement>
} {
  return {
    onPointerDown: (e) => {
      e.currentTarget.setPointerCapture(e.pointerId)
      onMove(fraction(e))
    },
    onPointerMove: (e) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) onMove(fraction(e))
    }
  }
}

/** Choose a colour from a swatch, from the spectrum, or by its numbers. */
export function ColorDialog(props: ColorDialogProps): React.JSX.Element {
  const { bold, foreground, background, onOk, onCancel } = props
  // Hue is kept as chosen rather than worked back from the colour, which has
  // none to give once it is grey, black or white.
  const [hsl, setHsl] = useState<Hsl>(() => rgbToHsl(hexToRgb(props.color ?? foreground)))
  const [isDefault, setIsDefault] = useState(props.color === null)
  const [custom, setCustom] = useState(props.customColors)

  const rgb = hslToRgb(hsl)
  const hex = rgbToHex(rgb)

  const chooseHsl = (part: Partial<Hsl>): void => {
    setHsl((current) => ({ ...current, ...part }))
    setIsDefault(false)
  }
  const chooseRgb = (next: Rgb): void => chooseHsl(rgbToHsl(next))

  const swatch = (color: string, key: number): React.JSX.Element => (
    <button
      key={key}
      type="button"
      className={`swatch ${!isDefault && color === hex ? 'chosen' : ''}`}
      style={{ background: color }}
      aria-label={color}
      title={color}
      onClick={() => chooseRgb(hexToRgb(color))}
    />
  )

  const field = (
    label: string,
    value: number,
    max: number,
    onChange: (value: number) => void
  ): React.JSX.Element => (
    <label>
      {label}
      <input
        type="number"
        min={0}
        max={max}
        value={Math.min(max, Math.round(value))}
        onChange={(e) => onChange(Math.min(max, Math.max(0, Math.round(Number(e.target.value)))))}
      />
    </label>
  )

  return (
    <div
      className="sheet-backdrop color-backdrop"
      // Clicking the spectrum must not take the keyboard out of the dialog.
      tabIndex={-1}
      onKeyDown={(e) => {
        // The panel behind has an Escape of its own.
        e.stopPropagation()
        if (e.key === 'Escape') onCancel()
      }}
    >
      <div className="sheet color-dialog" role="dialog" aria-label="Color">
        <h2>Color</h2>

        <div className="color-columns">
          <div>
            <h3>Basic colors</h3>
            <div className="swatches">{BASIC_COLORS.map(swatch)}</div>
            <h3>Custom colors</h3>
            <div className="swatches">
              {custom.map(swatch)}
              {Array.from({ length: MAX_CUSTOM_COLORS - custom.length }, (_, i) => (
                <span key={`empty-${i}`} className="swatch empty" />
              ))}
            </div>
          </div>

          <div>
            <div className="color-mixer">
              <div
                className="color-spectrum"
                {...dragging(({ x, y }) => chooseHsl({ h: Math.min(359, x * 360), s: 100 - y * 100 }))}
              >
                <i style={{ left: `${(hsl.h / 360) * 100}%`, top: `${100 - hsl.s}%` }} />
              </div>
              <div
                className="color-lightness"
                style={{
                  background: `linear-gradient(#fff, hsl(${hsl.h} ${hsl.s}% 50%), #000)`
                }}
                {...dragging(({ y }) => chooseHsl({ l: 100 - y * 100 }))}
              >
                <i style={{ top: `${100 - hsl.l}%` }} />
              </div>
            </div>

            <div className="color-fields">
              {field('Hue', hsl.h, 359, (h) => chooseHsl({ h }))}
              {field('Red', rgb.r, 255, (r) => chooseRgb({ ...rgb, r }))}
              {field('Sat', hsl.s, 100, (s) => chooseHsl({ s }))}
              {field('Green', rgb.g, 255, (g) => chooseRgb({ ...rgb, g }))}
              {field('Lum', hsl.l, 100, (l) => chooseHsl({ l }))}
              {field('Blue', rgb.b, 255, (b) => chooseRgb({ ...rgb, b }))}
            </div>
            <button
              type="button"
              className="color-add"
              disabled={isDefault || custom.includes(hex)}
              onClick={() => setCustom((current) => [...current, hex].slice(-MAX_CUSTOM_COLORS))}
            >
              Add to Custom Colors
            </button>
          </div>
        </div>

        <div className="color-sample" style={{ background, color: foreground }}>
          mydb=&gt;{' '}
          <span
            style={{ color: isDefault ? foreground : hex, fontWeight: bold ? 'bold' : 'normal' }}
          >
            select count(*) from sales;
          </span>
        </div>

        <div className="sheet-actions">
          <button
            type="button"
            disabled={isDefault}
            title="Use the terminal's own text color"
            onClick={() => {
              setHsl(rgbToHsl(hexToRgb(foreground)))
              setIsDefault(true)
            }}
          >
            Use Default
          </button>
          <span className="spacer" />
          <button type="button" className="secondary" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="primary"
            autoFocus
            onClick={() => onOk(isDefault ? null : hex, custom)}
          >
            OK
          </button>
        </div>
      </div>
    </div>
  )
}
