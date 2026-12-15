/**
 * Accent color math for runtime branding (culori): OKLCH lightness, WCAG contrast.
 * Plain JS on purpose: CSS relative color syntax is not available in older Safari.
 */
import {
  clampChroma,
  converter,
  formatHex,
  modeLrgb,
  modeOklab,
  modeOklch,
  modeRgb,
  parse,
  useMode,
  wcagContrast
} from 'culori/fn'

useMode(modeRgb)

useMode(modeLrgb)

useMode(modeOklab)

useMode(modeOklch)

const oklch = converter('oklch')

export function isHexColor(v: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(v)
}

/** Ink color used for text on light accents (same as --k-ink in light mode). */
export const DARK_ON_ACCENT = 'oklch(0.2 0.008 70)'

/** Page background (--k-paper) in each scheme. Keep in sync with styles/app.css. */
const PAPER = {
  light: 'oklch(0.985 0.005 85)',
  dark: 'oklch(0.17 0.005 70)'
} as const

/** Text color for a filled accent: white or ink, whichever has the higher WCAG contrast. */
export function onAccentFor(hex: string): string {
  return wcagContrast(hex, '#ffffff') >= wcagContrast(hex, DARK_ON_ACCENT)
    ? '#ffffff'
    : DARK_ON_ACCENT
}

/** Dark-mode variant: raise OKLCH lightness to at least 0.62 (keeps C and H as far as the gamut allows). */
export function darkAccentFor(hex: string): string {
  const lch = oklch(parse(hex))

  if (!lch || lch.l >= 0.62) {
    return hex.toLowerCase()
  }

  return formatHex(clampChroma({ ...lch, l: 0.62 }, 'oklch'))
}

/** Contrast of a hex color against the page background in a scheme. */
export function contrastOnPaper(hex: string, scheme: 'light' | 'dark'): number {
  return wcagContrast(hex, PAPER[scheme])
}

/** WCAG 1.4.11 non-text contrast for the accent (focus rings, checked boxes, bars). */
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
