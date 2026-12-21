/**
 * Locale-aware formatting for sizes, dates, durations.
 * Sizes use decimal units like macOS Finder (1 kB = 1000 B). Formatters are cached per locale.
 */
import type { UsdRange } from '../../shared/constants'
import { locale, t } from '../i18n'

const UNITS = ['B', 'kB', 'MB', 'GB', 'TB', 'PB'] as const

const numberFormats = new Map<string, Intl.NumberFormat>()

function numberFormat(digits: number): Intl.NumberFormat {
  const key = `${locale()}|${digits}`
  let f = numberFormats.get(key)

  if (!f) {
    f = new Intl.NumberFormat(locale(), {
      maximumFractionDigits: digits,
      minimumFractionDigits: 0
    })
    numberFormats.set(key, f)
  }

  return f
}

/** "1.23 GB", "523 MB", "0 B". */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) {
    bytes = 0
  }

  if (bytes < 1000) {
    return `${numberFormat(0).format(bytes)}\u00a0B`
  }

  let unit = 0
  let value = bytes

  while (value >= 1000 && unit < UNITS.length - 1) {
    value /= 1000
    unit++
  }

  let digits = value < 10 ? 2 : value < 100 ? 1 : 0

  if (Number(value.toFixed(digits)) >= 1000 && unit < UNITS.length - 1) {
    value /= 1000
    unit++
    digits = 2
  }

  return `${numberFormat(digits).format(value)}\u00a0${UNITS[unit]}`
}

/** "85.2 MB/s" */
export function formatSpeed(bytesPerSecond: number): string {
  return t('format.perSecond', { size: formatBytes(bytesPerSecond) })
}

export function formatNumber(n: number): string {
  return numberFormat(0).format(n)
}

/** Percentage 0..100 without decimals ("42 %" in de, "42%" in en). */
export function formatPercent(fraction: number): string {
  const key = `${locale()}|pct`
  let f = numberFormats.get(key)

  if (!f) {
    f = new Intl.NumberFormat(locale(), {
      style: 'percent',
      maximumFractionDigits: 0
    })
    numberFormats.set(key, f)
  }

  return f.format(Math.min(1, Math.max(0, fraction)))
}

/** "US$18.32" / "18,32 $"; up to four decimals for unit prices ("US$0.0185"). */
export function formatUsd(usd: number): string {
  return usdFormat().format(usd)
}

/** "US$15.00 – US$18.50", or one amount when both are the same. */
export const formatUsdRange = ({ min, max }: UsdRange): string =>
  min === max ? formatUsd(min) : usdFormat().formatRange(min, max)

function usdFormat(): Intl.NumberFormat {
  const key = `${locale()}|usd`
  let f = numberFormats.get(key)

  if (!f) {
    f = new Intl.NumberFormat(locale(), {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 4
    })
    numberFormats.set(key, f)
  }

  return f
}

const dateFormats = new Map<string, Intl.DateTimeFormat>()

const DATE_OPTIONS = {
  // EXTERNAL: German dateStyle "medium" is numeric ("08.01.2027"); explicit fields match the
  // short-month list dates ("9. Dez.").
  dateTime: {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  },
  date: { day: 'numeric', month: 'short', year: 'numeric' },
  full: { dateStyle: 'full' },
  day: { day: 'numeric', month: 'short' }
} as const satisfies Record<string, Intl.DateTimeFormatOptions>

function dateFormat(kind: keyof typeof DATE_OPTIONS): Intl.DateTimeFormat {
  const key = `${locale()}|${kind}`
  let f = dateFormats.get(key)

  if (!f) {
    f = new Intl.DateTimeFormat(locale(), DATE_OPTIONS[kind])
    dateFormats.set(key, f)
  }

  return f
}

/** "8 Dec 2026, 14:05" */
export function formatDateTime(ms: number): string {
  return dateFormat('dateTime').format(ms)
}

/** "8 Dec 2026" */
export function formatDate(ms: number): string {
  return dateFormat('date').format(ms)
}

/** "Friday, 15 January 2027" / "Freitag, 15. Januar 2027" (the custom-expiry read-back). */
export function formatDateFull(ms: number): string {
  return dateFormat('full').format(ms)
}

/** Compact list date: "9 Dec" / "9. Dez."; with the year ("8 Jan 2027") when not the current year. */
export function formatDay(ms: number, now: number = Date.now()): string {
  return new Date(ms).getFullYear() === new Date(now).getFullYear()
    ? dateFormat('day').format(ms)
    : dateFormat('date').format(ms)
}

/** Remaining time, rounded for humans: "less than a minute", "about 5 min", "2 h 10 min", "3 days". */
export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) {
    return ''
  }

  if (seconds < 60) {
    return t('format.underMinute')
  }

  const minutes = Math.round(seconds / 60)

  if (minutes < 60) {
    return t('format.minutes', { m: minutes })
  }

  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60

  if (hours < 48) {
    return rest === 0
      ? t('format.hours', { h: hours })
      : t('format.hoursMinutes', { h: hours, m: rest })
  }

  return t('format.days', { d: Math.round(hours / 24) })
}

/** Position in a video: "1:23", "1:02:03". */
export function formatTimecode(seconds: number): string {
  const s = Math.floor(seconds)
  const pad = (n: number) => String(n).padStart(2, '0')
  const minutes = Math.floor(s / 60)

  return minutes < 60
    ? `${minutes}:${pad(s % 60)}`
    : `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(s % 60)}`
}

/** CRC-32 as 8 lowercase hex digits. */
export function formatCrc32(crc: number): string {
  return (crc >>> 0).toString(16).padStart(8, '0')
}

/** Absolute share URL for a canonical share path. */
export function shareUrl(sharePath: string): string {
  return `${location.origin}${sharePath}`
}

/** "YYYY-MM-DD" of a local date (for <input type=date>). */
export function toDateInputValue(ms: number): string {
  const d = new Date(ms)
  const pad = (n: number) => String(n).padStart(2, '0')

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** End of the chosen local day (23:59:59.999) for a "YYYY-MM-DD" value, or null when invalid. */
export function endOfLocalDay(value: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)

  if (!m) {
    return null
  }

  const d = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    23,
    59,
    59,
    999
  )

  return Number.isNaN(d.getTime()) ? null : d.getTime()
}
