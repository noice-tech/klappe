/**
 * Worker entry: the JSON API under /api (typed for the web client via Hono RPC), share-link
 * navigations served with the app shell, security headers, error mapping and the cron.
 */
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { createMiddleware } from 'hono/factory'
import { HTTPException } from 'hono/http-exception'
import { secureHeaders } from 'hono/secure-headers'
import {
  ACCOUNT_PATH,
  INVITE_PATH,
  SHARED_PATH,
  SIGN_IN_LINK_PATH,
  UNSUBSCRIBE_API_PATH,
  UNSUBSCRIBE_PATH
} from '../shared/constants'
import { parseSharePath, sharePath } from '../shared/slug'
import { authRoutes } from './api/auth'
import { commentRoutes } from './api/comments'
import { dirRoutes } from './api/dirs'
import { folderRoutes } from './api/folders'
import {
  folderNotificationRoutes,
  notificationRoutes
} from './api/notifications'
import { folderPeopleRoutes, guestRoutes } from './api/people'
import { progressRoutes } from './api/progress'
import { settingsRoutes } from './api/settings'
import { shareRoutes } from './api/share'
import { teamRoutes } from './api/team'
import { uploadRoutes } from './api/uploads'
import { runCleanup } from './cleanup'
import { getDb } from './db'
import { IS_DEV, type AppEnv, type Env } from './env'
import { currentUser, folderViewer, lookupFolder } from './lib/access'
import { ApiError, errorResponse, mapD1Error, r2ErrorCode } from './lib/errors'
import { NOTIFICATIONS_CRON, sendNotifications } from './lib/notifications'

const SHELL_CSP = {
  defaultSrc: ["'self'"],
  scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
  styleSrc: ["'self'", "'unsafe-inline'"],
  imgSrc: ["'self'", 'data:', 'blob:'],
  connectSrc: ["'self'"],
  workerSrc: ["'self'", 'blob:'],
  frameAncestors: ["'none'"],
  baseUri: ["'none'"],
  formAction: ["'self'"]
}

/** A production build run locally (`vite preview`, `wrangler dev`) has no https. */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/** Pages of the web app besides /admin and the folder links. */
const APP_PATHS = new Set([
  ACCOUNT_PATH,
  INVITE_PATH,
  SHARED_PATH,
  SIGN_IN_LINK_PATH,
  UNSUBSCRIBE_PATH
])

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

/**
 * A browser always sends Origin on writes; refuse any that is not this site (any content type).
 * Unsubscribing is meant to work from a mail provider's site and needs no cookie.
 */
const sameOriginWrites = createMiddleware<AppEnv>(async (c, next) => {
  const origin = c.req.header('origin')

  if (
    !READ_METHODS.has(c.req.method) &&
    c.req.path !== UNSUBSCRIBE_API_PATH &&
    origin !== undefined &&
    origin !== new URL(c.req.url).origin
  ) {
    throw new ApiError(403, 'FORBIDDEN_ORIGIN', 'Cross-origin request refused')
  }

  await next()
})

const api = new Hono<AppEnv>()
  .use(
    secureHeaders({
      xFrameOptions: 'DENY',
      contentSecurityPolicy: {
        defaultSrc: ["'none'"],
        sandbox: [],
        frameAncestors: ["'none'"]
      }
    }),
    sameOriginWrites,
    async (c, next) =>
      (c.req.header('content-type') ?? '').startsWith('application/json') ||
      c.req.path.startsWith('/api/auth/')
        ? bodyLimit({
            maxSize: 64 * 1024,
            onError: () => {
              throw new ApiError(
                413,
                'PAYLOAD_TOO_LARGE',
                'Request body too large'
              )
            }
          })(c, next)
        : next(),
    async (c, next) => {
      await next()
      c.res.headers.set(
        'cache-control',
        c.res.headers.get('cache-control') ?? 'no-store'
      )
    }
  )
  .get('/health', (c) => c.json({ ok: true }))
  .route('/', authRoutes)
  .route('/', settingsRoutes)
  .route('/', folderRoutes)
  .route('/', folderPeopleRoutes)
  .route('/', teamRoutes)
  .route('/', guestRoutes)
  .route('/', notificationRoutes)
  .route('/', shareRoutes)
  .route('/', uploadRoutes)
  .route('/', dirRoutes)
  .route('/', folderNotificationRoutes)
  .route('/', progressRoutes)
  .route('/', commentRoutes)
  .all('*', () => {
    throw new ApiError(404, 'NOT_FOUND', 'Unknown API route')
  })

export type ApiType = typeof api

/** The app shell for a navigation, with its own status (index.html from the static assets). */
async function shell(
  c: Context<AppEnv>,
  status: number,
  headers: Record<string, string> = {}
) {
  const res = await c.env.ASSETS.fetch(new URL('/', c.req.url))

  return new Response(c.req.method === 'HEAD' ? null : res.body, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      ...headers
    }
  })
}

const app = new Hono<AppEnv>()
  // EXTERNAL: a custom domain also answers on http, where browsers drop the Secure session cookie.
  .use(async (c, next) => {
    const url = new URL(c.req.url)

    if (!IS_DEV && url.protocol === 'http:' && !LOCAL_HOSTS.has(url.hostname)) {
      url.protocol = 'https:'

      return c.redirect(url.href, 308)
    }

    await next()
  })
  .use(async (c, next) => {
    c.set('now', Date.now())
    c.set('db', getDb(c.env.DB))
    await next()
  })
  .route('/api', api)
  .get(
    '*',
    secureHeaders({
      xFrameOptions: 'DENY',
      // EXTERNAL: Vite's HMR needs inline scripts, so the dev shell gets no CSP.
      contentSecurityPolicy: IS_DEV ? undefined : SHELL_CSP
    }),
    async (c) => {
      const isNavigation =
        c.req.header('sec-fetch-mode') === 'navigate' ||
        (c.req.header('accept') ?? '').includes('text/html')

      if (!isNavigation) {
        const res = await c.env.ASSETS.fetch(c.req.raw)

        return new Response(res.body, res)
      }

      const path = c.req.path

      if (
        path === '/' ||
        path === '/admin' ||
        path.startsWith('/admin/') ||
        APP_PATHS.has(path)
      ) {
        return shell(c, 200)
      }

      const parsed = parseSharePath(path)
      const f = parsed ? await lookupFolder(c, parsed.code) : 'invalid'

      if (f === 'rate_limited') {
        return shell(c, 429, { 'retry-after': '60' })
      }

      if (f === 'invalid') {
        return shell(c, 404)
      }

      // EXTERNAL: a link in an email or chat opens without the session cookie (SameSite=Strict), so this
      // may be somebody with access. The app asks the API, which then gets the cookie.
      if (!(await folderViewer(c, f, await currentUser(c)))) {
        return shell(c, 200)
      }

      const { slug, showSlug, code } = f.folder
      const canonical = sharePath(slug, showSlug, code)

      if (path !== canonical) {
        return c.redirect(canonical + new URL(c.req.url).search, 302)
      }

      return shell(c, 200)
    }
  )
  .onError((err) => {
    if (err instanceof ApiError) {
      return errorResponse(err)
    }

    if (err instanceof HTTPException) {
      return errorResponse(
        err.status === 403
          ? new ApiError(
              403,
              'FORBIDDEN_ORIGIN',
              'Cross-origin request refused'
            )
          : new ApiError(err.status, 'BAD_REQUEST', err.message)
      )
    }

    const mapped =
      mapD1Error(err) ??
      (r2ErrorCode(err) === null
        ? null
        : new ApiError(502, 'STORAGE_ERROR', 'Storage error'))

    if (!mapped || (mapped.status >= 500 && mapped.status !== 507)) {
      console.error(err)
    }

    return errorResponse(
      mapped ?? new ApiError(500, 'INTERNAL', 'Internal error')
    )
  })

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    const res = await app.fetch(request, env, ctx)

    // EXTERNAL: Vite's dev proxy (undici → miniflare) turns an answer sent before the request body is read
    // into "fetch failed" + an HTML 500, so in dev drain the unread body first.
    if (IS_DEV && request.body && !request.bodyUsed) {
      await request.body.pipeTo(new WritableStream()).catch(() => undefined)
    }

    return res
  },
  async scheduled(
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ) {
    const notify = controller.cron === NOTIFICATIONS_CRON
    const event = notify ? 'notifications' : 'cleanup'

    const run = notify
      ? sendNotifications(env, controller.scheduledTime)
      : runCleanup(env, controller.scheduledTime)

    ctx.waitUntil(
      run.then(
        (report) =>
          console.log(
            JSON.stringify({
              event,
              scheduledTime: controller.scheduledTime,
              ...report
            })
          ),
        (e: unknown) => console.error(`${event} failed`, e)
      )
    )
  }
} satisfies ExportedHandler<Env>
