/**
 * `link` auth kind. One D1 batch: link-failure rate-limit row, folder by code and (when an
 * owner cookie is present or the route needs it) the settings row. The 429 decision is made on the
 * batch result before anything else. Unknown or expired → 404 LINK_INVALID plus a counted failure.
 */
import type { Context } from 'hono'
import { isValidCode } from '../../shared/ids'
import { RATE_LIMITS } from '../../shared/constants'
import type { AppEnv } from '../env'
import type { FolderRow, SettingsRow, ShareContext } from '../types'
import { settingsStmt } from './db'
import { isExpired } from './dto'
import { ApiError } from './errors'
import {
  clientRateKey,
  liveCount,
  rateLimitedError,
  rateSelectStmt,
  rateUpsertStmt,
  retryAfterSeconds,
  SCOPE_LINK,
  type RateRow
} from './ratelimit'
import { sessionCookieOf, verifySessionValue } from './session'

export type ShareLookup =
  | { kind: 'ok'; share: ShareContext; settings: SettingsRow | null }
  | { kind: 'invalid' }
  | { kind: 'rate_limited'; retryAfter: number }

/**
 * Resolve a share code without throwing (except for D1 errors). A failed lookup is counted with one
 * upsert (check-then-count is fine for 60-bit codes); successful lookups write nothing.
 */
export async function lookupShare(
  c: Context<AppEnv>,
  code: string,
  opts: { needSettings?: boolean } = {}
): Promise<ShareLookup> {
  const db = c.env.DB
  const now = c.get('now')
  const rateKey = await clientRateKey(c, SCOPE_LINK)
  const cookie = sessionCookieOf(c)
  const wantSettings = opts.needSettings === true || cookie !== null
  const validShape = isValidCode(code)

  const stmts: D1PreparedStatement[] = [rateSelectStmt(db, rateKey)]

  if (validShape) {
    stmts.push(db.prepare('SELECT * FROM folders WHERE code = ?').bind(code))
  }

  if (wantSettings) {
    stmts.push(settingsStmt(db))
  }

  const results = await db.batch(stmts)

  const rate = (results[0]!.results[0] as RateRow | undefined) ?? null
  const w = RATE_LIMITS.linkPerIp

  if (liveCount(rate, now, w) >= w.limit) {
    return {
      kind: 'rate_limited',
      retryAfter: retryAfterSeconds(rate!, now, w)
    }
  }

  const folder = validShape
    ? ((results[1]!.results[0] as FolderRow | undefined) ?? null)
    : null

  const settings = wantSettings
    ? ((results[results.length - 1]!.results[0] as SettingsRow | undefined) ??
      null)
    : null

  if (!folder || isExpired(folder.expires_at, now)) {
    await rateUpsertStmt(db, rateKey, now, w.windowMs).run()

    return { kind: 'invalid' }
  }

  let isOwner = false

  if (cookie && settings) {
    isOwner = await verifySessionValue(
      c.env,
      cookie,
      settings.session_epoch,
      now
    )
  }

  return { kind: 'ok', share: { code: folder.code, folder, isOwner }, settings }
}

/** Like lookupShare, but throws LINK_INVALID / RATE_LIMITED (API routes). */
export async function requireShare(
  c: Context<AppEnv>,
  opts: { needSettings?: boolean } = {}
): Promise<{ share: ShareContext; settings: SettingsRow | null }> {
  const code = c.req.param('code') ?? ''
  const r = await lookupShare(c, code, opts)

  if (r.kind === 'rate_limited') {
    throw rateLimitedError(r.retryAfter)
  }

  if (r.kind === 'invalid') {
    throw new ApiError(
      404,
      'LINK_INVALID',
      'This link is unknown or has expired'
    )
  }

  return { share: r.share, settings: r.settings }
}
