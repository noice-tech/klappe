/**
 * Studio branding (name, accent, logo) and the document title. An effect applies the accent
 * variables on <html> (see applyAccent); the stylesheet picks the light or dark set by
 * prefers-color-scheme, so no JS is needed when the OS scheme changes.
 */
import { effect, signal } from '@preact/signals'
import type { BrandingDto } from '../../shared/api'
import { lang, t } from '../i18n'
import { api } from '../lib/api-client'
import {
  contrastOnPaper,
  darkAccentFor,
  isHexColor,
  onAccentFor
} from '../lib/color'

export const DEFAULT_ACCENT = '#b4532a'

export const branding = signal<BrandingDto>({
  studioName: '',
  accentColor: DEFAULT_ACCENT,
  logoUrl: null
})

/** Page-specific part of the document title (e.g. the folder name). */
export const pageTitle = signal<string>('')

export async function loadBranding(): Promise<void> {
  try {
    setBranding(await api.branding())
  } catch {
    /* keep defaults; branding is cosmetic */
  }
}

export function setBranding(b: BrandingDto): void {
  const cur = branding.value

  if (
    cur.studioName === b.studioName &&
    cur.accentColor === b.accentColor &&
    cur.logoUrl === b.logoUrl
  ) {
    return
  }

  branding.value = {
    studioName: b.studioName,
    accentColor: b.accentColor,
    logoUrl: b.logoUrl
  }
}

export { isHexColor, accentHasLowContrast } from '../lib/color'

/**
 * Sets the runtime accent variables on <html>:
 * --k-accent / --k-on-accent (light), --k-accent-dk / --k-on-accent-dk (dark: lightness raised to
 * 0.62 so near-black studio colors stay visible), and the focus-ring source per scheme. The focus
 * ring mixes the accent with ink; when the accent alone is under 3:1 against the paper of a
 * scheme, that scheme's ring uses ink only (WCAG 1.4.11).
 */
export function applyAccent(accent: string): void {
  const value = isHexColor(accent) ? accent.toLowerCase() : DEFAULT_ACCENT
  const dark = darkAccentFor(value)
  const root = document.documentElement.style
  root.setProperty('--k-accent', value)
  root.setProperty('--k-on-accent', onAccentFor(value))
  root.setProperty('--k-accent-dk', dark)
  root.setProperty('--k-on-accent-dk', onAccentFor(dark))
  root.setProperty(
    '--k-focus-src',
    contrastOnPaper(value, 'light') < 3 ? 'var(--k-ink)' : 'var(--k-accent)'
  )
  root.setProperty(
    '--k-focus-src-dk',
    contrastOnPaper(dark, 'dark') < 3 ? 'var(--k-ink)' : 'var(--k-accent-dk)'
  )
}

effect(() => applyAccent(branding.value.accentColor))

effect(() => {
  const studio = branding.value.studioName.trim() || t('app.name')
  const page = pageTitle.value
  void lang.value
  document.title = page ? `${page} · ${studio}` : studio
})

effect(() => {
  document.documentElement.lang = lang.value
})
