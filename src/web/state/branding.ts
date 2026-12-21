/**
 * Branding (display name, accent, logo) and the document title. An effect applies the accent
 * variables on <html> (see applyAccent); the stylesheet picks the light or dark set by
 * prefers-color-scheme, so no JS is needed when the OS scheme changes.
 */
import { effect, signal } from '@preact/signals'
import type { BrandingDto } from '../../shared/api'
import { lang, t } from '../i18n'
import {
  buttonColorsFor,
  darkAccentFor,
  isHexColor,
  uiAccentFor
} from '../lib/color'
import { brandingQuery } from '../queries/branding'
import { queryClient } from '../queries/client'

export const DEFAULT_ACCENT = '#b4532a'

export const branding = signal<BrandingDto>({
  displayName: '',
  accentColor: DEFAULT_ACCENT,
  logoUrl: null
})

/** Page-specific part of the document title (e.g. the folder name). */
export const pageTitle = signal<string>('')

export async function loadBranding(): Promise<void> {
  try {
    setBranding(await queryClient.fetchQuery(brandingQuery()))
  } catch {}
}

export function setBranding(b: BrandingDto): void {
  const cur = branding.value

  if (
    cur.displayName === b.displayName &&
    cur.accentColor === b.accentColor &&
    cur.logoUrl === b.logoUrl
  ) {
    return
  }

  branding.value = {
    displayName: b.displayName,
    accentColor: b.accentColor,
    logoUrl: b.logoUrl
  }
}

export { isHexColor } from '../lib/color'

/**
 * Sets the runtime accent variables on <html>, per scheme (light, then -dk for dark):
 * --k-accent / --k-on-accent: filled button and its label (APCA-picked, fill nudged if needed),
 * --k-accent-ui: thin elements, at least 3:1 on the paper.
 * In dark mode both start from the accent color raised to 3:1 on dark paper, so near-black accent
 * colors stay visible. Any accent color works: no combination ends up hard to read.
 */
export function applyAccent(accent: string): void {
  const value = isHexColor(accent) ? accent.toLowerCase() : DEFAULT_ACCENT
  const dark = darkAccentFor(value)
  const light = buttonColorsFor(value)
  const darkButton = buttonColorsFor(dark)
  const root = document.documentElement.style
  root.setProperty('--k-accent', light.fill)
  root.setProperty('--k-on-accent', light.text)
  root.setProperty('--k-accent-ui', uiAccentFor(value, 'light'))
  root.setProperty('--k-accent-dk', darkButton.fill)
  root.setProperty('--k-on-accent-dk', darkButton.text)
  root.setProperty('--k-accent-ui-dk', dark)
}

effect(() => applyAccent(branding.value.accentColor))

effect(() => {
  const ownerName = branding.value.displayName.trim() || t('app.name')
  const page = pageTitle.value
  void lang.value
  document.title = page ? `${page} · ${ownerName}` : ownerName
})

effect(() => {
  document.documentElement.lang = lang.value
})
