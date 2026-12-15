/**
 * Owner session: an HS256 JWT cookie `{ epoch, exp }`. The key is HMAC(SESSION_SECRET, SHA-256(password)),
 * so changing OWNER_PASSWORD logs every session out; bumping settings.session_epoch does too.
 */
import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { sign, verify } from 'hono/jwt'
import { SESSION_COOKIE, SESSION_TTL_MS } from '../../shared/constants'
import type { AppEnv, Env } from '../env'

const enc = new TextEncoder()

export function loginAvailable(env: Env): boolean {
  return typeof env.OWNER_PASSWORD === 'string' && env.OWNER_PASSWORD.length > 0
}

const sha256 = (s: string) => crypto.subtle.digest('SHA-256', enc.encode(s))

async function sessionKey(env: Env): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(env.SESSION_SECRET || 'klappe-session-v1'),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )

  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    await sha256(env.OWNER_PASSWORD!)
  )

  return btoa(String.fromCharCode(...new Uint8Array(mac)))
}

/** Password check on SHA-256 digests: comparing them leaks nothing about the password. */
export async function checkPassword(
  env: Env,
  candidate: string
): Promise<boolean> {
  const [a, b] = await Promise.all([
    sha256(candidate),
    sha256(env.OWNER_PASSWORD!)
  ])

  return new Uint8Array(a).every((x, i) => x === new Uint8Array(b)[i])
}

const cookieOptions = <E extends AppEnv>(c: Context<E>) => ({
  httpOnly: true,
  sameSite: 'Strict' as const,
  path: '/',
  secure: new URL(c.req.url).protocol === 'https:'
})

export async function startSession<E extends AppEnv>(
  c: Context<E>,
  epoch: number
): Promise<void> {
  const exp = Math.floor((c.get('now') + SESSION_TTL_MS) / 1000)
  const token = await sign({ epoch, exp }, await sessionKey(c.env), 'HS256')
  setCookie(c, SESSION_COOKIE, token, {
    ...cookieOptions(c),
    maxAge: SESSION_TTL_MS / 1000
  })
}

export function endSession<E extends AppEnv>(c: Context<E>): void {
  deleteCookie(c, SESSION_COOKIE, cookieOptions(c))
}

export const hasSessionCookie = <E extends AppEnv>(c: Context<E>) =>
  getCookie(c, SESSION_COOKIE) !== undefined

/** Valid owner session on this request for the current settings epoch. */
export async function isOwnerSession<E extends AppEnv>(
  c: Context<E>,
  epoch: number
): Promise<boolean> {
  const token = getCookie(c, SESSION_COOKIE)

  if (!token || !loginAvailable(c.env)) {
    return false
  }

  try {
    const payload = await verify(token, await sessionKey(c.env), 'HS256')

    return payload.epoch === epoch
  } catch {
    return false
  }
}
