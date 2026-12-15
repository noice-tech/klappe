/**
 * Owner session cookie. Value: `v1.<epoch>.<iat>.<exp>.<sigB64url>` with
 * sig = HMAC-SHA256(key, "v1.<epoch>.<iat>.<exp>") and
 * key = HMAC-SHA256(SESSION_SECRET || "klappe-session-v1", SHA-256(OWNER_PASSWORD)).
 * The key always depends on the password, so rotating the password logs every session out.
 */
import type { Context } from 'hono'
import { SESSION_COOKIE, SESSION_TTL_MS } from '../../shared/constants'
import type { AppEnv, Env } from '../env'
import { parseCookies } from './http'

const enc = new TextEncoder()
const DEFAULT_SECRET = 'klappe-session-v1'

/** Per-isolate cache of the derived HMAC key (keyed by a digest of its inputs, never the raw password). */
let keyCache: { fingerprint: string; key: Promise<CryptoKey> } | null = null

export function loginAvailable(env: Env): boolean {
  return typeof env.OWNER_PASSWORD === 'string' && env.OWNER_PASSWORD.length > 0
}

async function sha256(data: string): Promise<ArrayBuffer> {
  return crypto.subtle.digest('SHA-256', enc.encode(data))
}

function toHex(buf: ArrayBuffer): string {
  let out = ''

  for (const b of new Uint8Array(buf)) {
    out += b.toString(16).padStart(2, '0')
  }

  return out
}

function b64url(buf: ArrayBuffer): string {
  let bin = ''

  for (const b of new Uint8Array(buf)) {
    bin += String.fromCharCode(b)
  }

  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromB64url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) {
    return null
  }

  try {
    const bin = atob(
      s.replace(/-/g, '+').replace(/_/g, '/') +
        '='.repeat((4 - (s.length % 4)) % 4)
    )

    const out = new Uint8Array(bin.length)

    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i)
    }

    return out
  } catch {
    return null
  }
}

async function sessionKey(env: Env): Promise<CryptoKey | null> {
  if (!loginAvailable(env)) {
    return null
  }

  const password = env.OWNER_PASSWORD!
  const secret = env.SESSION_SECRET || DEFAULT_SECRET
  const pwHash = await sha256(password)
  const fingerprint = toHex(await sha256(`${toHex(pwHash)}\u0000${secret}`))

  if (keyCache && keyCache.fingerprint === fingerprint) {
    return keyCache.key
  }

  const key = (async () => {
    const outer = await crypto.subtle.importKey(
      'raw',
      enc.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    )

    const raw = await crypto.subtle.sign('HMAC', outer, pwHash)

    return crypto.subtle.importKey(
      'raw',
      raw,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    )
  })()

  keyCache = { fingerprint, key }

  try {
    return await key
  } catch (e) {
    keyCache = null
    throw e
  }
}

function timingSafeEqualBytes(
  a: ArrayBuffer | Uint8Array,
  b: ArrayBuffer | Uint8Array
): boolean {
  if (a.byteLength !== b.byteLength) {
    return false
  }

  return crypto.subtle.timingSafeEqual(a, b)
}

/** Constant-time password check (both sides SHA-256-hashed). False when login is disabled. */
export async function checkPassword(
  env: Env,
  candidate: string
): Promise<boolean> {
  if (!loginAvailable(env)) {
    return false
  }

  const [a, b] = await Promise.all([
    sha256(candidate),
    sha256(env.OWNER_PASSWORD!)
  ])

  return timingSafeEqualBytes(a, b)
}

/** Create a signed cookie value for the given settings epoch. */
export async function createSessionValue(
  env: Env,
  epoch: number,
  now: number
): Promise<string> {
  const key = await sessionKey(env)

  if (!key) {
    throw new Error('login disabled')
  }

  const payload = `v1.${epoch}.${now}.${now + SESSION_TTL_MS}`
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload))

  return `${payload}.${b64url(sig)}`
}

/** Verify a cookie value: signature, expiry and epoch. */
export async function verifySessionValue(
  env: Env,
  value: string,
  epoch: number,
  now: number
): Promise<boolean> {
  const m =
    /^v1\.(\d{1,15})\.(\d{1,16})\.(\d{1,16})\.([A-Za-z0-9_-]{43})$/.exec(value)

  if (!m) {
    return false
  }

  const key = await sessionKey(env)

  if (!key) {
    return false
  }

  const payload = `v1.${m[1]}.${m[2]}.${m[3]}`
  const given = fromB64url(m[4]!)

  if (!given) {
    return false
  }

  const expected = await crypto.subtle.sign('HMAC', key, enc.encode(payload))

  if (!timingSafeEqualBytes(expected, given)) {
    return false
  }

  if (!(Number(m[3]) > now)) {
    return false
  }

  return Number(m[1]) === epoch
}

/** The raw owner cookie value of this request, if any. */
export function sessionCookieOf(c: Context<AppEnv>): string | null {
  return parseCookies(c.req.header('cookie')).get(SESSION_COOKIE) ?? null
}

/** Valid owner session on this request (requires the current settings epoch). */
export async function isOwnerRequest(
  c: Context<AppEnv>,
  epoch: number
): Promise<boolean> {
  const value = sessionCookieOf(c)

  if (!value) {
    return false
  }

  return verifySessionValue(c.env, value, epoch, c.get('now'))
}

function cookieSecure(c: Context<AppEnv>): boolean {
  const url = new URL(c.req.url)

  return !(
    url.protocol === 'http:' &&
    (url.hostname === 'localhost' || url.hostname === '127.0.0.1')
  )
}

export function sessionSetCookie(c: Context<AppEnv>, value: string): string {
  const maxAge = Math.floor(SESSION_TTL_MS / 1000)

  return `${SESSION_COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAge}${cookieSecure(c) ? '; Secure' : ''}`
}

export function sessionClearCookie(c: Context<AppEnv>): string {
  return `${SESSION_COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${cookieSecure(c) ? '; Secure' : ''}`
}
