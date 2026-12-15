/**
 * `owner` auth kind: a valid owner session cookie, else 401 UNAUTHORIZED.
 */
import type { Context } from 'hono'
import type { AppEnv } from '../env'
import type { SettingsRow } from '../types'
import { loadSettings } from './db'
import { ApiError } from './errors'
import { sessionCookieOf, verifySessionValue } from './session'

/** Throws 401 unless the request carries a valid owner session. Returns the settings row it loaded. */
export async function requireOwner(c: Context<AppEnv>): Promise<SettingsRow> {
  const cookie = sessionCookieOf(c)

  if (!cookie) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Owner session required')
  }

  const settings = await loadSettings(c.env.DB)

  if (
    !(await verifySessionValue(
      c.env,
      cookie,
      settings.session_epoch,
      c.get('now')
    ))
  ) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Owner session required')
  }

  return settings
}
