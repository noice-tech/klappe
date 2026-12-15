/**
 * Hand-rolled request validators (no validation library). Every failure is
 * `400 BAD_REQUEST` with `details.field`. Unknown fields are ignored by construction.
 */
import type { ExpiryInput } from '../../shared/api'
import { ApiError } from './errors'

const SHA256_RE = /^[0-9a-f]{64}$/
export const MAX_EXPIRY_DAYS = 3650
const DAY_MS = 86_400_000

export function badField(
  field: string,
  message = `Invalid field: ${field}`
): ApiError {
  return new ApiError(400, 'BAD_REQUEST', message, { field })
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === 'object' && !Array.isArray(v)
}

export function optBoolean(
  body: Record<string, unknown>,
  field: string
): boolean | undefined {
  const v = body[field]

  if (v === undefined) {
    return undefined
  }

  if (typeof v !== 'boolean') {
    throw badField(field)
  }

  return v
}

/** Lowercase 64-hex SHA-256 (input accepted in any case). */
export function parseSha256(v: unknown): string | null {
  if (typeof v !== 'string') {
    return null
  }

  const s = v.toLowerCase()

  return SHA256_RE.test(s) ? s : null
}

/** Unsigned 32-bit integer. */
export function parseCrc32(v: unknown): number | null {
  if (
    typeof v !== 'number' ||
    !Number.isInteger(v) ||
    v < 0 ||
    v > 0xffffffff
  ) {
    return null
  }

  return v
}

/** Decimal header value of an unsigned 32-bit integer. */
export function parseCrc32Header(v: string | null | undefined): number | null {
  if (!v || !/^\d{1,10}$/.test(v.trim())) {
    return null
  }

  return parseCrc32(Number(v.trim()))
}

/** Folder name: 1..200 chars after trimming. */
export function parseFolderName(v: unknown, field = 'name'): string {
  if (typeof v !== 'string') {
    throw badField(field)
  }

  const name = v.trim()

  if (name.length < 1 || name.length > 200) {
    throw badField(field, 'Name must be 1..200 characters')
  }

  return name
}

/** Positive safe integer number of bytes (quota / cap). */
export function parsePositiveBytes(v: unknown, field: string): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v <= 0) {
    throw badField(field)
  }

  return v
}

/**
 * ExpiryInput → expires_at (ms) or null = never. On creation a `date` must lie in the future.
 * `allowPast` (folder PATCH) lets the owner end a transfer right away with a past date.
 */
export function parseExpiry(
  v: unknown,
  now: number,
  opts: { allowPast?: boolean } = {},
  field = 'expiry'
): number | null {
  if (!isPlainObject(v)) {
    throw badField(field)
  }

  const input = v as Partial<ExpiryInput> & Record<string, unknown>

  switch (input.kind) {
    case 'never':
      return null
    case 'days': {
      const days = input.days

      if (
        typeof days !== 'number' ||
        !Number.isInteger(days) ||
        days < 1 ||
        days > MAX_EXPIRY_DAYS
      ) {
        throw badField(`${field}.days`)
      }

      return now + days * DAY_MS
    }

    case 'date': {
      const at = input.at

      if (typeof at !== 'number' || !Number.isSafeInteger(at) || at < 0) {
        throw badField(`${field}.at`)
      }

      if (!opts.allowPast && at <= now) {
        throw badField(`${field}.at`, 'Expiry date must be in the future')
      }

      return at
    }

    default:
      throw badField(`${field}.kind`)
  }
}

/** Expiry from settings default (days or null = never). */
export function defaultExpiry(
  defaultDays: number | null,
  now: number
): number | null {
  return defaultDays === null ? null : now + defaultDays * DAY_MS
}
