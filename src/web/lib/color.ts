/**
 * Accent color math for runtime branding (culori): OKLCH lightness, WCAG and APCA contrast.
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
  wcagContrast,
  type Oklch
} from 'culori/fn'

useMode(modeRgb)

useMode(modeLrgb)

useMode(modeOklab)

useMode(modeOklch)

const oklch = converter('oklch')
const rgb = converter('rgb')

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

/** WCAG 1.4.11 non-text contrast for the accent (focus rings, checked boxes, bars). */
const MIN_UI_CONTRAST = 3

/** APCA Lc for medium-weight button labels at 14–16px. */
const MIN_BUTTON_LC = 60

/** Contrast of a hex color against the page background in a scheme. */
export function contrastOnPaper(hex: string, scheme: 'light' | 'dark'): number {
  return wcagContrast(hex, PAPER[scheme])
}

/** sRGB screen luminance as APCA defines it (simple 2.4 exponent, no linear toe). */
function apcaY(color: string): number {
  const c = rgb(parse(color))

  if (!c) {
    return 0
  }

  const lin = (v: number) => Math.min(1, Math.max(0, v)) ** 2.4

  return 0.2126729 * lin(c.r) + 0.7151522 * lin(c.g) + 0.072175 * lin(c.b)
}

/**
 * APCA (0.0.98G-4g) lightness contrast Lc of text on a background, as an absolute value: 0 to
 * about 106. Models perception better than the WCAG 2 ratio, which overrates dark text on bright
 * saturated colors (orange, blue, emerald).
 */
export function apcaContrast(text: string, background: string): number {
  const soft = (y: number) => (y > 0.022 ? y : y + (0.022 - y) ** 1.414)
  const yt = soft(apcaY(text))
  const yb = soft(apcaY(background))

  if (Math.abs(yb - yt) < 0.0005) {
    return 0
  }

  if (yb > yt) {
    const s = (yb ** 0.56 - yt ** 0.57) * 1.14

    return s < 0.1 ? 0 : (s - 0.027) * 100
  }

  const s = (yb ** 0.65 - yt ** 0.62) * 1.14

  return s > -0.1 ? 0 : -(s + 0.027) * 100
}

/**
 * The color itself when `ok`, otherwise the OKLCH lightness nearest to it, toward `limit` (0 =
 * darker, 1 = lighter), that is `ok`. Keeps C and H as far as the gamut allows.
 */
function nearestLightness(
  hex: string,
  limit: 0 | 1,
  ok: (candidate: string) => boolean
): string {
  const lch = oklch(parse(hex)) as Oklch | undefined

  if (!lch || ok(hex)) {
    return hex.toLowerCase()
  }

  const at = (l: number) => formatHex(clampChroma({ ...lch, l }, 'oklch'))
  let fail = lch.l
  let pass: number = limit

  for (let i = 0; i < 20; i++) {
    const mid = (fail + pass) / 2

    if (ok(at(mid))) {
      pass = mid
    } else {
      fail = mid
    }
  }

  return at(pass)
}

/**
 * Accent for thin elements (progress bars, checked-box borders, drag outline, focus ring): the
 * accent color, or the nearest lightness with 3:1 on the paper of the scheme (darker on light
 * paper, lighter on dark paper, so near-black accent colors stay visible in dark mode).
 */
export function uiAccentFor(hex: string, scheme: 'light' | 'dark'): string {
  return nearestLightness(
    hex,
    scheme === 'dark' ? 1 : 0,
    (c) => contrastOnPaper(c, scheme) >= MIN_UI_CONTRAST
  )
}

/** Dark-mode base accent: see uiAccentFor. */
export function darkAccentFor(hex: string): string {
  return uiAccentFor(hex, 'dark')
}

/**
 * Filled button colors for an accent: white or ink label, whichever has the higher APCA contrast
 * (white on a tie). When that is under Lc 60, the fill moves to the nearest lightness that
 * reaches it (darker under white, lighter under ink), so the accent color changes as little as
 * possible.
 */
export function buttonColorsFor(hex: string): { fill: string; text: string } {
  const text =
    apcaContrast('#ffffff', hex) >= apcaContrast(DARK_ON_ACCENT, hex)
      ? '#ffffff'
      : DARK_ON_ACCENT

  return {
    fill: nearestLightness(
      hex,
      text === '#ffffff' ? 0 : 1,
      (c) => apcaContrast(text, c) >= MIN_BUTTON_LC
    ),
    text
  }
}
