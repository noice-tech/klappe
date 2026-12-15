/**
 * Accent color math for runtime branding: hex ↔ OKLab/OKLCH, WCAG luminance and
 * contrast. Plain JS on purpose: CSS relative color syntax is not available in older Safari.
 */

export type Rgb = readonly [number, number, number]

export function isHexColor(v: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(v)
}

/** "#rrggbb" → sRGB channels in 0..1. */
export function hexToRgb(hex: string): Rgb {
  const n = Number.parseInt(hex.slice(1), 16)

  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

export function rgbToHex([r, g, b]: Rgb): string {
  const h = (v: number) =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0')

  return `#${h(r)}${h(g)}${h(b)}`
}

const toLinear = (c: number) =>
  c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4

const fromLinear = (c: number) =>
  c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055

/** WCAG relative luminance of an sRGB color. */
export function luminance(rgb: Rgb): number {
  const [r, g, b] = rgb.map(toLinear) as unknown as Rgb

  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** WCAG contrast ratio between two relative luminances. */
export function contrast(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

export interface Oklch {
  l: number
  c: number
  /** Degrees. */
  h: number
}

/** sRGB (0..1) → OKLCH (Björn Ottosson's OKLab matrices). */
export function rgbToOklch(rgb: Rgb): Oklch {
  const [r, g, b] = rgb.map(toLinear) as unknown as Rgb
  const l_ = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m_ = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s_ = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_
  const A = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_
  const B = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_
  const h = (Math.atan2(B, A) * 180) / Math.PI

  return { l: L, c: Math.hypot(A, B), h: h < 0 ? h + 360 : h }
}

/** OKLCH → linear sRGB, unclamped (values outside 0..1 mean "out of gamut"). */
function oklchToLinear({ l, c, h }: Oklch): Rgb {
  const rad = (h * Math.PI) / 180
  const A = c * Math.cos(rad)
  const B = c * Math.sin(rad)
  const l_ = (l + 0.3963377774 * A + 0.2158037573 * B) ** 3
  const m_ = (l - 0.1055613458 * A - 0.0638541728 * B) ** 3
  const s_ = (l - 0.0894841775 * A - 1.291485548 * B) ** 3

  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_
  ]
}

const inGamut = (rgb: Rgb) => rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4)

/** OKLCH → sRGB (0..1). Out-of-gamut colors keep L and H and lose chroma until they fit. */
export function oklchToRgb(color: Oklch): Rgb {
  let lin = oklchToLinear(color)

  if (!inGamut(lin)) {
    let lo = 0
    let hi = color.c

    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2

      if (inGamut(oklchToLinear({ ...color, c: mid }))) {
        lo = mid
      } else {
        hi = mid
      }
    }

    lin = oklchToLinear({ ...color, c: lo })
  }

  return lin.map((v) =>
    fromLinear(Math.min(1, Math.max(0, v)))
  ) as unknown as Rgb
}

/** Ink color used for text on light accents (same as --k-ink in light mode). */
export const DARK_ON_ACCENT = 'oklch(0.2 0.008 70)'
const DARK_ON_ACCENT_LUM = luminance(oklchToRgb({ l: 0.2, c: 0.008, h: 70 }))

/** Page background (--k-paper) luminance in each scheme. Keep in sync with styles/app.css. */
export const PAPER_LUMINANCE = {
  light: luminance(oklchToRgb({ l: 0.985, c: 0.005, h: 85 })),
  dark: luminance(oklchToRgb({ l: 0.17, c: 0.005, h: 70 }))
} as const

/** Text color for a filled accent: white or ink, whichever has the higher WCAG contrast. */
export function onAccentFor(hex: string): string {
  const lum = luminance(hexToRgb(hex))

  return contrast(lum, 1) >= contrast(lum, DARK_ON_ACCENT_LUM)
    ? '#ffffff'
    : DARK_ON_ACCENT
}

/** Dark-mode variant: raise OKLCH lightness to at least 0.62 (keeps C and H as far as the gamut allows). */
export function darkAccentFor(hex: string): string {
  const lch = rgbToOklch(hexToRgb(hex))

  if (lch.l >= 0.62) {
    return hex.toLowerCase()
  }

  return rgbToHex(oklchToRgb({ ...lch, l: 0.62 }))
}

/** Contrast of a hex color against the page background in a scheme. */
export function contrastOnPaper(hex: string, scheme: 'light' | 'dark'): number {
  return contrast(luminance(hexToRgb(hex)), PAPER_LUMINANCE[scheme])
}

/** WCAG 1.4.11 non-text contrast for the accent (focus rings, checked boxes, bars), with margin. */
const MIN_UI_CONTRAST = 3

/**
 * True when the accent is under 3:1 against the paper in either scheme (light: the hex itself;
 * dark: the derived dark variant). Settings shows a muted warning, it does not block saving.
 */
export function accentHasLowContrast(hex: string): boolean {
  if (!isHexColor(hex)) {
    return false
  }

  return (
    contrastOnPaper(hex, 'light') < MIN_UI_CONTRAST ||
    contrastOnPaper(darkAccentFor(hex), 'dark') < MIN_UI_CONTRAST
  )
}
