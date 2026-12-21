/**
 * Sign-in and sessions. Better Auth answers under /auth, but only for the routes listed here: its other
 * endpoints (sign-up, changing the email, the whole admin API, ...) do not exist over HTTP.
 */
import { and, eq, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import type { SessionDto, SignInMethodsDto } from '../../shared/api'
import type { FeatureId } from '../../shared/features'
import { sessionQuerySchema, signInLinkSchema } from '../../shared/schemas'
import { loadSettings, user as users } from '../db'
import type { AppEnv } from '../env'
import { authNotConfigured, hasSessionCookie, rateLimited } from '../lib/access'
import {
  auth,
  ownerPasswordSet,
  toSessionUser,
  type SessionUser
} from '../lib/auth'
import { ApiError } from '../lib/errors'
import { featureActive } from '../lib/features'
import { valid } from '../lib/validate'

/** Method and exact path below /api/auth, with the feature that must be on. */
const ROUTES: Record<string, FeatureId | null> = {
  'POST /sign-in/owner-password': null,
  'POST /sign-in/email': 'passwordSignIn',
  'POST /sign-in/magic-link': 'magicLink',
  'POST /magic-link/verify': 'magicLink',
  'POST /accept-invite': null,
  'POST /sign-out': null,
  'GET /get-session': null,
  'GET /list-sessions': null,
  'GET /list-accounts': null,
  'POST /revoke-sessions': null,
  'POST /update-user': null,
  'POST /set-password': 'passwordSignIn',
  'POST /change-password': 'passwordSignIn',
  'POST /replace-password': 'passwordSignIn'
}

const VERIFY_PATH = '/magic-link/verify'

/**
 * Better Auth verifies a sign-in link on GET, where a mail scanner would use it up. That GET is not in
 * ROUTES; a POST with the token in its body becomes one here.
 */
async function verifyRequest(request: Request): Promise<Request> {
  const body = signInLinkSchema.safeParse(
    await request.json().catch(() => null)
  )

  if (!body.success) {
    throw new ApiError(400, 'INVALID_TOKEN', 'Missing sign-in token')
  }

  const url = new URL(request.url)
  url.search = new URLSearchParams({ token: body.data.token }).toString()
  const headers = new Headers(request.headers)
  headers.delete('content-type')
  headers.delete('content-length')

  return new Request(url, { headers })
}

export const authRoutes = new Hono<AppEnv>()
  .on(['GET', 'POST'], '/auth/*', async (c) => {
    const path = new URL(c.req.url).pathname.slice('/api/auth'.length)
    const route = `${c.req.raw.method} ${path}`

    if (!Object.hasOwn(ROUTES, route)) {
      throw new ApiError(404, 'NOT_FOUND', 'Unknown API route')
    }

    if (!auth) {
      throw authNotConfigured()
    }

    const feature = ROUTES[route]

    if (
      feature &&
      !featureActive(c.env, await loadSettings(c.var.db), feature)
    ) {
      throw new ApiError(403, 'FEATURE_DISABLED', `${feature} is off`, {
        feature
      })
    }

    const res = await auth.handler(
      path === VERIFY_PATH ? await verifyRequest(c.req.raw) : c.req.raw
    )

    if (res.status === 429) {
      throw rateLimited()
    }

    // EXTERNAL: Better Auth reports a bad link as a redirect.
    if (path === VERIFY_PATH && res.status === 302) {
      throw new ApiError(
        400,
        'INVALID_TOKEN',
        'This sign-in link is unknown, used or expired'
      )
    }

    return res
  })
  .get('/session', valid('query', sessionQuerySchema), async (c) => {
    const { locale } = c.req.valid('query')
    let user: SessionUser | null = null

    if (auth && hasSessionCookie(c)) {
      const { headers, response } = await auth.api.getSession({
        headers: c.req.raw.headers,
        returnHeaders: true
      })

      for (const cookie of headers.getSetCookie()) {
        c.header('set-cookie', cookie, { append: true })
      }

      user = response && toSessionUser(response.user)

      if (user && locale) {
        c.executionCtx.waitUntil(
          c.var.db
            .update(users)
            .set({ locale })
            .where(
              and(eq(users.id, user.id), sql`${users.locale} IS NOT ${locale}`)
            )
        )
      }
    }

    return c.json<SessionDto>({
      user,
      authConfigured: auth !== null,
      ownerPasswordSet: ownerPasswordSet()
    })
  })
  .get('/sign-in-methods', async (c) => {
    const settings = await loadSettings(c.var.db)

    const active = (id: FeatureId) =>
      auth !== null && featureActive(c.env, settings, id)

    return c.json<SignInMethodsDto>({
      passwordSignIn: active('passwordSignIn'),
      magicLink: active('magicLink')
    })
  })
