/**
 * Who is asking, and the route guards: `ownerOnly` (signed in as an owner, else 401 or 403) and
 * `shareAccess` (a known, unexpired link code, else 404 LINK_INVALID; too many bad codes from one
 * client → 429).
 */
import { eq } from 'drizzle-orm'
import type { Context } from 'hono'
import { createMiddleware } from 'hono/factory'
import { SESSION_COOKIE } from '../../shared/constants'
import { isValidCode } from '../../shared/ids'
import { folders, isExpired, loadSettings, type Folder } from '../db'
import type { AppEnv, OwnerEnv, ShareEnv } from '../env'
import { auth, toSessionUser, type SessionUser } from './auth'
import { ApiError } from './errors'

export const clientIp = <E extends AppEnv>(c: Context<E>) =>
  c.req.header('cf-connecting-ip') ?? 'local'

export function rateLimited(retryAfterSeconds = 60): ApiError {
  return new ApiError(
    429,
    'RATE_LIMITED',
    'Too many requests',
    { retryAfterSeconds },
    { 'retry-after': String(retryAfterSeconds) }
  )
}

export const authNotConfigured = () =>
  new ApiError(
    503,
    'AUTH_NOT_CONFIGURED',
    'BETTER_AUTH_SECRET is missing or shorter than 32 characters'
  )

export const hasSessionCookie = <E extends AppEnv>(c: Context<E>) =>
  (c.req.header('cookie') ?? '').includes(`${SESSION_COOKIE}=`)

/**
 * The signed-in user. Costs nothing without a session cookie. The web app renews the session when it
 * loads (GET /session), so reads here never write.
 */
export async function currentUser<E extends AppEnv>(
  c: Context<E>
): Promise<SessionUser | null> {
  if (!auth || !hasSessionCookie(c)) {
    return null
  }

  const found = await auth.api.getSession({
    headers: c.req.raw.headers,
    query: { disableRefresh: true }
  })

  return found && toSessionUser(found.user)
}

// EXTERNAL: in Hono '/x/*' also matches '/x', so a guard registered for both runs twice per request.
export const ownerOnly = createMiddleware<OwnerEnv>(async (c, next) => {
  if (c.var.user) {
    return next()
  }

  if (!auth) {
    throw authNotConfigured()
  }

  const user = await currentUser(c)

  if (!user) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Not signed in')
  }

  if (user.role !== 'owner') {
    throw new ApiError(403, 'FORBIDDEN', 'Only an owner can do this')
  }

  c.set('user', user)
  c.set('settings', await loadSettings(c.var.db))
  await next()
})

/** The folder behind a link code; a wrong or expired one counts against the client. */
export async function lookupFolder<E extends AppEnv>(
  c: Context<E>,
  code: string
): Promise<Folder | 'invalid' | 'rate_limited'> {
  const db = c.var.db

  const [folder] = isValidCode(code)
    ? await db.select().from(folders).where(eq(folders.code, code))
    : []

  if (!folder || isExpired(folder.expiresAt, c.var.now)) {
    const { success } = await c.env.LINK_LIMITER.limit({ key: clientIp(c) })

    return success ? 'invalid' : 'rate_limited'
  }

  return folder
}

export const shareAccess = createMiddleware<ShareEnv>(async (c, next) => {
  if (c.var.share) {
    return next()
  }

  const [folder, user] = await Promise.all([
    lookupFolder(c, c.req.param('code') ?? ''),
    currentUser(c)
  ])

  if (folder === 'rate_limited') {
    throw rateLimited()
  }

  if (folder === 'invalid') {
    throw new ApiError(
      404,
      'LINK_INVALID',
      'This link is unknown or has expired'
    )
  }

  c.set('share', { code: folder.code, folder, user })
  await next()
})
