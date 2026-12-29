/** Colour conversions for the colour dialog. Everything is stored as #rrggbb. */

export interface Rgb {
  r: number
  g: number
  b: number
}

/** Hue in degrees from 0 to 359; saturation and lightness from 0 to 100. */
export interface Hsl {
  h: number
  s: number
  l: number
}

export function hexToRgb(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16)
  return { r: (value >> 16) & 255, g: (value >> 8) & 255, b: value & 255 }
}

export function rgbToHex({ r, g, b }: Rgb): string {
  return `#${[r, g, b].map((n) => Math.round(n).toString(16).padStart(2, '0')).join('')}`
}

export function rgbToHsl({ r, g, b }: Rgb): Hsl {
  const max = Math.max(r, g, b) / 255
  const min = Math.min(r, g, b) / 255
  const l = (max + min) / 2
  const range = max - min
  if (range === 0) return { h: 0, s: 0, l: l * 100 }

  const s = range / (1 - Math.abs(2 * l - 1))
  const [red, green, blue] = [r / 255, g / 255, b / 255]
  const sector =
    max === red
      ? ((green - blue) / range + 6) % 6
      : max === green
        ? (blue - red) / range + 2
        : (red - green) / range + 4
  return { h: sector * 60, s: s * 100, l: l * 100 }
}

export function hslToRgb({ h, s, l }: Hsl): Rgb {
  const light = l / 100
  const reach = (s / 100) * Math.min(light, 1 - light)
  const channel = (n: number): number => {
    const k = (n + h / 30) % 12
    return Math.round(255 * (light - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  }
  return { r: channel(0), g: channel(8), b: channel(4) }
}
