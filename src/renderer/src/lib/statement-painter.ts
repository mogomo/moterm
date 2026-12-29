import type { IBufferCell, IMarker, Terminal } from '@xterm/xterm'
import { hexToRgb } from './color.js'

/** How the statements a demo types should look. */
export interface StatementStyle {
  /** #rrggbb, or null for whatever colour the session gives them. */
  color: string | null
  bold: boolean
}

/**
 * Shows the statement being typed in its own colour, or in bold.
 *
 * The characters on screen are not the ones that were sent: the shell echoes
 * them back, moving the cursor about and redrawing as it sees fit. So nothing
 * is done to that stream. Once each piece of it has been drawn, the statement's
 * own characters are found where they landed and drawn again with the style.
 * The prompt, the output and anything the shell adds are never touched, and
 * nothing at all is sent to the shell.
 */
export class StatementPainter {
  private start: { marker: IMarker; column: number } | null = null
  private typed: string[] = []
  private readonly rgb: string | null

  constructor(
    private readonly term: Terminal,
    private readonly style: StatementStyle
  ) {
    const { r, g, b } = style.color ? hexToRgb(style.color) : { r: 0, g: 0, b: 0 }
    this.rgb = style.color ? `${r};${g};${b}` : null
  }

  /** A statement is about to be typed where the cursor is now. */
  begin(): void {
    this.start?.marker.dispose()
    const marker = this.term.registerMarker(0)
    this.start = marker ? { marker, column: this.term.buffer.active.cursorX } : null
    this.typed = []
  }

  sent(text: string): void {
    this.typed.push(...text)
  }

  /**
   * Restyle what has been echoed so far. Only call this when the terminal has
   * drawn everything it was given and is not part-way through an escape
   * sequence: the cells read here must still be there when the write lands.
   */
  paint(): void {
    const buffer = this.term.buffer.active
    // A marker goes when its line does, as after `clear`.
    if (!this.start || this.start.marker.isDisposed || buffer.type === 'alternate') return

    let line = this.start.marker.line
    let column = this.start.column
    let out = ''
    for (const character of this.typed) {
      if (column >= this.term.cols) {
        line += 1
        column = 0
      }
      const cell = buffer.getLine(line)?.getCell(column)
      if (!cell) break

      const row = line - buffer.baseY
      const visible = row >= 0 && row < this.term.rows
      if (visible && character !== ' ' && cell.getChars() === character && !this.isStyled(cell)) {
        out += `\u001b[${row + 1};${column + 1}H\u001b[${this.attributes(cell)}m${character}`
      }
      column += Math.max(1, cell.getWidth())
    }
    // Saved and restored, so the shell finds the cursor where it left it.
    if (out) this.term.write(`\u001b7${out}\u001b8`)
  }

  dispose(): void {
    this.start?.marker.dispose()
    this.start = null
  }

  private isStyled(cell: IBufferCell): boolean {
    if (this.style.bold && !cell.isBold()) return false
    if (!this.style.color) return true
    return cell.isFgRGB() && cell.getFgColor() === Number.parseInt(this.style.color.slice(1), 16)
  }

  /** The cell as it is, with only what was asked for changed. */
  private attributes(cell: IBufferCell): string {
    const codes = ['0']
    if (this.style.bold || cell.isBold()) codes.push('1')
    if (cell.isDim()) codes.push('2')
    if (cell.isItalic()) codes.push('3')
    if (cell.isUnderline()) codes.push('4')
    if (cell.isInverse()) codes.push('7')
    const foreground = this.rgb
      ? `38;2;${this.rgb}`
      : colorCode(38, cell.isFgRGB(), cell.isFgPalette(), cell.getFgColor())
    const background = colorCode(48, cell.isBgRGB(), cell.isBgPalette(), cell.getBgColor())
    return [...codes, foreground, background].filter(Boolean).join(';')
  }
}

function colorCode(base: 38 | 48, rgb: boolean, palette: boolean, value: number): string {
  if (rgb) return `${base};2;${(value >> 16) & 255};${(value >> 8) & 255};${value & 255}`
  return palette ? `${base};5;${value}` : ''
}

const ESC = 0x1b
/** An escape sequence that has begun and has not ended. */
// eslint-disable-next-line no-control-regex
const UNFINISHED = /^\u001b(?:$|[ -/]+$|\[[0-?]*[ -/]*$|[\]PX^_][^\u0007]*$)/
/** Past this it is not a sequence anyone is waiting for the end of. */
const MAX_TAIL = 4096

/**
 * The escape sequence a chunk of output stops in the middle of, if it does.
 *
 * Output is cut wherever the network cuts it. Anything written to the terminal
 * at that moment would be read as the rest of the sequence.
 */
export function unfinishedEscape(before: string, chunk: Uint8Array): string {
  const last = chunk.lastIndexOf(ESC)
  if (last === -1 && !before) return ''
  const from = last === -1 ? 0 : last
  if (chunk.length - from > MAX_TAIL) return ''
  const text = (last === -1 ? before : '') + String.fromCharCode(...chunk.subarray(from))
  return text.length <= MAX_TAIL && UNFINISHED.test(text) ? text : ''
}
