import type { Appearance } from '../../../shared/types.js'

/** What 'system' resolves to right now. */
export type ResolvedAppearance = 'dark' | 'light'

const DARK_QUERY = '(prefers-color-scheme: dark)'

export function systemAppearance(): ResolvedAppearance {
  return window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light'
}

export function resolveAppearance(appearance: Appearance): ResolvedAppearance {
  return appearance === 'system' ? systemAppearance() : appearance
}

/**
 * Stamp the choice on <html> so every stylesheet rule keys off one attribute
 * rather than each component re-deriving the theme.
 */
export function applyAppearance(resolved: ResolvedAppearance): void {
  document.documentElement.dataset['theme'] = resolved
}

/** Re-run `onChange` when the OS flips between light and dark. */
export function watchSystemAppearance(onChange: (resolved: ResolvedAppearance) => void): () => void {
  const media = window.matchMedia(DARK_QUERY)
  const listener = (event: MediaQueryListEvent): void => onChange(event.matches ? 'dark' : 'light')
  media.addEventListener('change', listener)
  return () => media.removeEventListener('change', listener)
}

/**
 * Terminal palettes.
 *
 * Dark is a warm mocha rather than a neutral grey, so long sessions are easier
 * on the eyes than a pure-black terminal; light is plain black on white.
 * The ANSI colours are tuned for contrast against each background.
 */
const DARK_TERMINAL = {
  background: '#241f1c',
  foreground: '#f2ece7',
  cursor: '#ff9f0a',
  cursorAccent: '#241f1c',
  selectionBackground: 'rgba(120, 160, 255, 0.32)',
  black: '#3a322e',
  red: '#ff6b5e',
  green: '#5fd97f',
  yellow: '#f0c274',
  blue: '#79a9ff',
  magenta: '#e087d0',
  cyan: '#63cfd4',
  white: '#efe7e0',
  brightBlack: '#6d615a',
  brightRed: '#ff8f85',
  brightGreen: '#87e6a0',
  brightYellow: '#ffd694',
  brightBlue: '#a0c4ff',
  brightMagenta: '#f0a8e0',
  brightCyan: '#8fe3e7',
  brightWhite: '#fffaf5'
} as const

const LIGHT_TERMINAL = {
  background: '#ffffff',
  foreground: '#1a1a1a',
  cursor: '#1a1a1a',
  cursorAccent: '#ffffff',
  selectionBackground: 'rgba(76, 141, 255, 0.28)',
  black: '#2b2b2b',
  red: '#c62828',
  green: '#1f7a3d',
  yellow: '#9a6a00',
  blue: '#1a56c4',
  magenta: '#a13c9c',
  cyan: '#00757d',
  white: '#d6d6d6',
  brightBlack: '#6b6b6b',
  brightRed: '#e04a3f',
  brightGreen: '#2b9c52',
  brightYellow: '#b98600',
  brightBlue: '#2f6fe0',
  brightMagenta: '#bd52b6',
  brightCyan: '#0d8f99',
  brightWhite: '#fbfbfb'
} as const

export function terminalTheme(resolved: ResolvedAppearance): Record<string, string> {
  return { ...(resolved === 'dark' ? DARK_TERMINAL : LIGHT_TERMINAL) }
}
