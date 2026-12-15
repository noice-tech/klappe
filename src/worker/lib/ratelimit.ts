/**
 * D1 fixed-window rate limiting. Rows: `<scope>:<16 hex of SHA-256(normalised client key)>`.
 */
import type { Context } from 'hono'
import type { AppEnv } from '../env'
import { ApiError } from './errors'

export interface Window {
  limit: number
  windowMs: number
}

export interface RateRow {
  count: number
  window_start: number
}

/** Scope names (row key prefixes). `login-global` is a single instance-wide row. */
export const SCOPE_LOGIN = 'login'
export const SCOPE_LINK = 'link'
export const LOGIN_GLOBAL_KEY = 'login-global'

/** Expand an IPv6 address to 8 numeric groups, or null when it is not valid IPv6. */
function ipv6Groups(ip: string): number[] | null {
  let addr = ip.trim().toLowerCase()
  const zone = addr.indexOf('%')

  if (zone >= 0) {
    addr = addr.slice(0, zone)
  }

  if (addr.startsWith('[') && addr.endsWith(']')) {
    addr = addr.slice(1, -1)
  }

  const parseSide = (s: string): number[] | null => {
    if (s === '') {
      return []
    }

    const out: number[] = []
    const parts = s.split(':')

    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]!

      if (i === parts.length - 1 && p.includes('.')) {
        const v4 = p.split('.')

        if (
          v4.length !== 4 ||
          v4.some((x) => !/^\d{1,3}$/.test(x) || Number(x) > 255)
        ) {
          return null
        }

        const [a, b, c, d] = v4.map(Number) as [number, number, number, number]
        out.push((a << 8) | b, (c << 8) | d)
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(p)) {
          return null
        }

        out.push(parseInt(p, 16))
      }
    }

    return out
  }

  const halves = addr.split('::')

  if (halves.length > 2) {
    return null
  }

  const left = parseSide(halves[0]!)

  if (!left) {
    return null
  }

  if (halves.length === 1) {
    return left.length === 8 ? left : null
  }

  const right = parseSide(halves[1]!)

  if (!right) {
    return null
  }

  const missing = 8 - left.length - right.length

  if (missing < 1) {
    return null
  }

  return [...left, ...new Array<number>(missing).fill(0), ...right]
}

/**
 * Normalised client key: IPv4 → the address; IPv6 → its /64 (first 4 hextets), because one host
 * controls a whole /64. Missing header → "local".
 */
export function normalizeClientKey(ip: string | null | undefined): string {
  if (!ip || !ip.trim()) {
    return 'local'
  }

  const raw = ip.trim()

  if (raw.includes(':')) {
    const groups = ipv6Groups(raw)

    if (groups) {
      // IPv4-mapped (::ffff:a.b.c.d) → the IPv4 address itself.
      if (groups.slice(0, 5).every((g) => g === 0) && groups[5] === 0xffff) {
        const hi = groups[6]!
        const lo = groups[7]!

        return `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`
      }

      return `${groups
        .slice(0, 4)
        .map((g) => g.toString(16))
        .join(':')}::/64`
    }
  }

  return raw.toLowerCase()
}

async function hash16(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  let out = ''

  for (const b of new Uint8Array(buf).subarray(0, 8)) {
    out += b.toString(16).padStart(2, '0')
  }

  return out
}

/** `scope:<hash16(normalised client key)>` for this request. */
export async function clientRateKey(
  c: Context<AppEnv>,
  scope: string
): Promise<string> {
  return `${scope}:${await hash16(normalizeClientKey(c.req.header('cf-connecting-ip')))}`
}

/** Atomic increment (new window when the old one ended), returning the post-increment row. */
export function rateUpsertStmt(
  db: D1Database,
  key: string,
  now: number,
  windowMs: number
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO rate_limits (key, window_start, count) VALUES (?1, ?2, 1)
       ON CONFLICT(key) DO UPDATE SET
         count = CASE WHEN window_start <= ?3 THEN 1 ELSE count + 1 END,
         window_start = CASE WHEN window_start <= ?3 THEN ?2 ELSE window_start END
       RETURNING count, window_start`
    )
    .bind(key, now, now - windowMs)
}

export function rateSelectStmt(
  db: D1Database,
  key: string
): D1PreparedStatement {
  return db
    .prepare('SELECT count, window_start FROM rate_limits WHERE key = ?')
    .bind(key)
}

/** Current count of a row inside its window (0 when absent or the window ended). */
export function liveCount(
  row: RateRow | null | undefined,
  now: number,
  w: Window
): number {
  if (!row || row.window_start <= now - w.windowMs) {
    return 0
  }

  return row.count
}

export function retryAfterSeconds(
  row: RateRow,
  now: number,
  w: Window
): number {
  return Math.max(1, Math.ceil((row.window_start + w.windowMs - now) / 1000))
}

export function rateLimitedError(retryAfter: number): ApiError {
  return new ApiError(
    429,
    'RATE_LIMITED',
    'Too many attempts, try again later',
    { retryAfterSeconds: retryAfter },
    {
      'retry-after': String(retryAfter)
    }
  )
}
