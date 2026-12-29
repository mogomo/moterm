/**
 * The list of statements a demo types into a terminal.
 *
 * It is a plain text file, one statement to a line, so it can be written in
 * MOTERM's own panel or in any editor. Lines starting with `#` are notes.
 */

/** What a new, empty list contains: its own title, as a comment. */
export const DEMO_FILE_HEADER = '# List of statements to print as if you type each and run.\n'

/** The speed that is no speed: the whole statement appears in one go. */
export const ALL_AT_ONCE = 0

/** The stops on the panel's speed slider, in characters per second, slowest first. */
export const DEMO_TYPING_SPEEDS = [1, 2, 3, 4, 5, 7, 9, 12, 15, 20, 30, ALL_AT_ONCE] as const
export const DEFAULT_DEMO_TYPING_SPEED = 5

/** How a demo types its statements, and what they look like. */
export interface DemoPrefs {
  /** Characters per second; one of `DEMO_TYPING_SPEEDS`. */
  speed: number
  /** #rrggbb, or null for the session's own text colour. */
  color: string | null
  bold: boolean
  /** Colours kept in the colour dialog, oldest first. */
  customColors: string[]
}

export const MAX_CUSTOM_COLORS = 16

export const DEFAULT_DEMO_PREFS: DemoPrefs = {
  speed: DEFAULT_DEMO_TYPING_SPEED,
  color: null,
  bold: false,
  customColors: []
}

function isColor(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value)
}

/** Stored demo preferences, with the default for anything missing or wrong. */
export function demoPrefs(stored: unknown): DemoPrefs {
  const from = (stored ?? {}) as Partial<Record<keyof DemoPrefs, unknown>>
  return {
    speed: DEMO_TYPING_SPEEDS.find((speed) => speed === from.speed) ?? DEFAULT_DEMO_TYPING_SPEED,
    color: isColor(from.color) ? from.color : null,
    bold: from.bold === true,
    customColors: Array.isArray(from.customColors)
      ? from.customColors.filter(isColor).slice(-MAX_CUSTOM_COLORS)
      : []
  }
}

/** The list as it is on disk, and where that is. */
export interface DemoFile {
  path: string
  text: string
}

/**
 * The statements in the list, in order.
 *
 * Every character of these is going to be sent as a keystroke, so a control
 * character would not be text but a key: a tab would ask the shell to complete
 * a word, and an escape would start a key sequence. Tabs become spaces and the
 * rest are dropped. Leading spaces stay, because they are how SQL is laid out.
 */
export function parseDemoStatements(text: string): string[] {
  return text
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\r|\n/)
    .map((line) =>
      line
        .replace(/\t/g, '  ')
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\u007f-\u009f]/g, '')
        .trimEnd()
    )
    .filter((line) => line !== '' && !line.trimStart().startsWith('#'))
}
