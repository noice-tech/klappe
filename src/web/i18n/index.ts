/**
 * Tiny i18n runtime (EN + DE). Language = saved choice (localStorage "klappe.lang") → browser
 * language (de* → de) → en. Switching re-renders every component that reads `lang` / calls t().
 */
import { signal } from '@preact/signals'
import type { AnyErrorCode } from '../../shared/api'
import { de } from './de'
import { en, type MessageKey } from './en'

export type Lang = 'en' | 'de'

export type { MessageKey }

const dictionaries: Record<Lang, Record<MessageKey, string>> = { en, de }
const STORAGE_KEY = 'klappe.lang'

function detect(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)

    if (saved === 'en' || saved === 'de') {
      return saved
    }
  } catch {}

  const langs =
    typeof navigator !== 'undefined'
      ? (navigator.languages ?? [navigator.language])
      : []

  return langs.some((l) => l?.toLowerCase().startsWith('de')) ? 'de' : 'en'
}

export const lang = signal<Lang>(detect())

export function setLang(l: Lang): void {
  lang.value = l

  try {
    localStorage.setItem(STORAGE_KEY, l)
  } catch {}

  document.documentElement.lang = l
}

export type Params = Record<string, string | number>

function interpolate(s: string, params?: Params): string {
  if (!params) {
    return s
  }

  return s.replace(/\{(\w+)\}/g, (m, k: string) =>
    k in params ? String(params[k]) : m
  )
}

/** Translate a key. Reads the `lang` signal, so components re-render on language change. */
export function t(key: MessageKey, params?: Params): string {
  const dict = dictionaries[lang.value]

  return interpolate(dict[key] ?? en[key] ?? key, params)
}

/** Plural: looks up `${base}_one` / `${base}_other` using Intl.PluralRules; params.count is required. */
export function tn(base: string, count: number, params?: Params): string {
  const rule =
    new Intl.PluralRules(lang.value).select(count) === 'one' ? 'one' : 'other'

  return t(`${base}_${rule}` as MessageKey, { count, ...params })
}

/** Translate an API/client error code. Better Auth has more codes than we list: those read as UNKNOWN. */
export function tError(code: AnyErrorCode, params?: Params): string {
  const key = `error.${code}` as const

  return t(key in en ? key : 'error.UNKNOWN', params)
}

/** Locale-aware formatting helpers (tabular numerals are applied by CSS). */
export function locale(): string {
  return lang.value === 'de' ? 'de-DE' : 'en-GB'
}
