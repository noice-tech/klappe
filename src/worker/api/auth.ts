import { Hono } from 'hono'
import { loginSchema } from '../../shared/schemas'
import { loadSettings } from '../db'
import type { AppEnv } from '../env'
import { clientIp, rateLimited } from '../lib/access'
import { ApiError } from '../lib/errors'
import {
  checkPassword,
  endSession,
  isOwnerSession,
  loginAvailable,
  startSession
} from '../lib/session'
import { valid } from '../lib/validate'

export const authRoutes = new Hono<AppEnv>()
  .post('/owner/login', valid('json', loginSchema), async (c) => {
    if (!loginAvailable(c.env)) {
      throw new ApiError(
        503,
        'LOGIN_DISABLED',
        'OWNER_PASSWORD is not configured'
      )
    }

    if (!(await c.env.LOGIN_LIMITER.limit({ key: clientIp(c) })).success) {
      throw rateLimited()
    }

    if (!(await checkPassword(c.env, c.req.valid('json').password))) {
      throw new ApiError(401, 'INVALID_PASSWORD', 'Wrong password')
    }

    await startSession(c, (await loadSettings(c.var.db)).sessionEpoch)

    return c.body(null, 204)
  })
  .post('/owner/logout', (c) => {
    endSession(c)

    return c.body(null, 204)
  })
  .get('/owner/session', async (c) => {
    const available = loginAvailable(c.env)

    const authenticated =
      available &&
      (await isOwnerSession(c, (await loadSettings(c.var.db)).sessionEpoch))

    return c.json({ authenticated, loginAvailable: available })
  })
