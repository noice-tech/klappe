/**
 * Owner login / logout / session.
 */
import type { Hono } from 'hono'
import type { SessionDto } from '../../shared/api'
import { RATE_LIMITS } from '../../shared/constants'
import type { AppEnv } from '../env'
import type { SettingsRow } from '../types'
import { loadSettings, settingsStmt } from '../lib/db'
import { ApiError } from '../lib/errors'
import { json, noContent, readJsonObject } from '../lib/http'
import {
  clientRateKey,
  liveCount,
  LOGIN_GLOBAL_KEY,
  rateLimitedError,
  rateSelectStmt,
  rateUpsertStmt,
  retryAfterSeconds,
  SCOPE_LOGIN,
  type RateRow
} from '../lib/ratelimit'
import {
  checkPassword,
  createSessionValue,
  loginAvailable,
  sessionClearCookie,
  sessionCookieOf,
  sessionSetCookie,
  verifySessionValue
} from '../lib/session'

/** Longest password we hash (anything longer is a mistake or an attack). */
const MAX_PASSWORD_LENGTH = 1024

export function registerAuthRoutes(app: Hono<AppEnv>): void {
  app.post('/api/owner/login', async (c) => {
    const env = c.env

    if (!loginAvailable(env)) {
      throw new ApiError(
        503,
        'LOGIN_DISABLED',
        'OWNER_PASSWORD is not configured'
      )
    }

    const body = await readJsonObject(c)
    const password = body.password

    if (
      typeof password !== 'string' ||
      password.length === 0 ||
      password.length > MAX_PASSWORD_LENGTH
    ) {
      throw new ApiError(400, 'BAD_REQUEST', 'password is required', {
        field: 'password'
      })
    }

    const now = c.get('now')
    const db = env.DB
    const key = await clientRateKey(c, SCOPE_LOGIN)

    // Increment first (atomic, RETURNING), so a concurrent burst cannot pass the limit.
    const [mine, global, settingsRes] = await db.batch([
      rateUpsertStmt(db, key, now, RATE_LIMITS.loginPerIp.windowMs),
      rateSelectStmt(db, LOGIN_GLOBAL_KEY),
      settingsStmt(db)
    ])

    const attempt = mine!.results[0] as RateRow
    const globalRow = (global!.results[0] as RateRow | undefined) ?? null

    const underAttack =
      liveCount(globalRow, now, RATE_LIMITS.loginGlobal) >=
      RATE_LIMITS.loginGlobal.limit

    const perKey = underAttack
      ? RATE_LIMITS.loginStrictPerIp
      : RATE_LIMITS.loginPerIp

    if (attempt.count > perKey.limit) {
      throw rateLimitedError(
        retryAfterSeconds(attempt, now, RATE_LIMITS.loginPerIp)
      )
    }

    if (!(await checkPassword(env, password))) {
      await rateUpsertStmt(
        db,
        LOGIN_GLOBAL_KEY,
        now,
        RATE_LIMITS.loginGlobal.windowMs
      ).run()
      throw new ApiError(401, 'INVALID_PASSWORD', 'Wrong password')
    }

    const settings =
      (settingsRes!.results[0] as SettingsRow | undefined) ??
      (await loadSettings(db))

    const value = await createSessionValue(env, settings.session_epoch, now)
    // A successful login clears this client's attempt counter (the owner is not penalised for typos).
    await db.prepare('DELETE FROM rate_limits WHERE key = ?').bind(key).run()

    return noContent({ 'set-cookie': sessionSetCookie(c, value) })
  })

  app.post('/api/owner/logout', (c) =>
    noContent({ 'set-cookie': sessionClearCookie(c) })
  )

  app.get('/api/owner/session', async (c) => {
    const available = loginAvailable(c.env)
    let authenticated = false
    const cookie = sessionCookieOf(c)

    if (available && cookie) {
      const settings = await loadSettings(c.env.DB)
      authenticated = await verifySessionValue(
        c.env,
        cookie,
        settings.session_epoch,
        c.get('now')
      )
    }

    const dto: SessionDto = { authenticated, loginAvailable: available }

    return json(dto)
  })
}
