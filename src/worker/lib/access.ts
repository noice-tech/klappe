/**
 * Route guards: `ownerOnly` (valid owner session, else 401) and `shareAccess` (a known, unexpired
 * link code, else 404 LINK_INVALID; too many bad codes from one client → 429).
 */
import { eq } from 'drizzle-orm'
import type { Context } from 'hono'
import { createMiddleware } from 'hono/factory'
import { isValidCode } from '../../shared/ids'
import { folders, isExpired, loadSettings, type ShareContext } from '../db'
import type { AppEnv, OwnerEnv, ShareEnv } from '../env'
import { ApiError } from './errors'
import { hasSessionCookie, isOwnerSession } from './session'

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

export const ownerOnly = createMiddleware<OwnerEnv>(async (c, next) => {
  const settings = await loadSettings(c.var.db)

  if (!(await isOwnerSession(c, settings.sessionEpoch))) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Owner session required')
  }

  c.set('settings', settings)
  await next()
})

export async function lookupShare<E extends AppEnv>(
  c: Context<E>,
  code: string
): Promise<ShareContext | 'invalid' | 'rate_limited'> {
  const db = c.var.db

  const [folder] = isValidCode(code)
    ? await db.select().from(folders).where(eq(folders.code, code))
    : []

  if (!folder || isExpired(folder.expiresAt, c.var.now)) {
    const { success } = await c.env.LINK_LIMITER.limit({ key: clientIp(c) })

    return success ? 'invalid' : 'rate_limited'
  }

  const isOwner =
    hasSessionCookie(c) &&
    (await isOwnerSession(c, (await loadSettings(db)).sessionEpoch))

  return { code: folder.code, folder, isOwner }
}

export const shareAccess = createMiddleware<ShareEnv>(async (c, next) => {
  const share = await lookupShare(c, c.req.param('code') ?? '')

  if (share === 'rate_limited') {
    throw rateLimited()
  }

  if (share === 'invalid') {
    throw new ApiError(
      404,
      'LINK_INVALID',
      'This link is unknown or has expired'
    )
  }

  c.set('share', share)
  await next()
})
