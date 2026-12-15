/// <reference types="vite/client" />
/**
 * Worker entry.
 * Hono app: global middleware (request time, CSRF/Origin), API routes, navigation/shell handling,
 * error mapping, security headers on every response, and the cron entry point.
 */
import { Hono, type Context } from 'hono'
import { parseSharePath, sharePath } from '../shared/slug'
import { registerAuthRoutes } from './api/auth'
import { registerFileRoutes } from './api/files'
import { registerFolderRoutes } from './api/folders'
import { registerSettingsRoutes } from './api/settings'
import { registerShareRoutes } from './api/share'
import { registerUploadRoutes } from './api/uploads'
import { runCleanup } from './cleanup'
import type { AppEnv, Env } from './env'
import { ApiError, errorResponse, mapD1Error, r2ErrorCode } from './lib/errors'
import { lookupShare } from './lib/share-access'
import { withSecurityHeaders, type ResponseKind } from './lib/security-headers'

/** Internal marker on HTML shell responses; stripped before the response leaves the Worker. */
const SHELL_MARKER = 'x-klappe-shell'
const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** Request headers never forwarded when fetching the shell (its status is decided here). */
const SHELL_DROP_HEADERS = [
  'if-none-match',
  'if-modified-since',
  'if-match',
  'if-unmodified-since',
  'range',
  'if-range'
]

/** Vite dev server (HMR needs inline scripts, so the shell gets no CSP). False in builds and tests. */
const IS_DEV = import.meta.env?.DEV === true && import.meta.env?.MODE !== 'test'

function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/')
}

const app = new Hono<AppEnv>()

// 1. Request time.
app.use('*', async (c, next) => {
  c.set('now', Date.now())
  await next()
})

// 2. CSRF / Origin for state-changing API requests (login included). A missing Origin is allowed.
app.use('/api/*', async (c, next) => {
  if (STATE_CHANGING.has(c.req.method)) {
    const origin = c.req.header('origin')

    if (origin !== undefined) {
      let ok = false

      try {
        ok =
          new URL(origin).origin === new URL(c.req.url).origin &&
          origin !== 'null'
      } catch {
        ok = false
      }

      if (!ok) {
        throw new ApiError(
          403,
          'FORBIDDEN_ORIGIN',
          'Cross-origin request refused'
        )
      }
    }
  }

  await next()
})

app.get('/api/health', (c) =>
  c.body(JSON.stringify({ ok: true }), 200, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store'
  })
)

registerSettingsRoutes(app)

registerAuthRoutes(app)

registerFolderRoutes(app)

registerShareRoutes(app)

registerUploadRoutes(app)

registerFileRoutes(app)

app.all('/api/*', () => {
  throw new ApiError(404, 'NOT_FOUND', 'Unknown API route')
})

// 5. Non-API GET/HEAD: static files and the SPA shell (assets run Worker-first, see wrangler.jsonc).
async function serveShell(
  c: Context<AppEnv>,
  status: number,
  extra?: Record<string, string>
): Promise<Response> {
  const url = new URL(c.req.url)
  const headers = new Headers(c.req.raw.headers)

  for (const h of SHELL_DROP_HEADERS) {
    headers.delete(h)
  }

  const shell = await c.env.ASSETS.fetch(
    new Request(new URL('/', url), { headers })
  )

  const out = new Headers(shell.headers)
  out.set('cache-control', 'no-store')
  out.set(SHELL_MARKER, '1')

  if (extra) {
    for (const [k, v] of Object.entries(extra)) {
      out.set(k, v)
    }
  }

  return new Response(c.req.method === 'HEAD' ? null : shell.body, {
    status,
    headers: out
  })
}

app.get('*', async (c) => {
  const url = new URL(c.req.url)
  const accept = c.req.header('accept') ?? ''

  const isNavigation =
    c.req.header('sec-fetch-mode') === 'navigate' ||
    accept.includes('text/html')

  if (!isNavigation) {
    return c.env.ASSETS.fetch(c.req.raw)
  }

  const path = url.pathname

  if (path === '/' || path === '/admin' || path.startsWith('/admin/')) {
    return serveShell(c, 200)
  }

  const parsed = parseSharePath(path)

  if (!parsed) {
    return serveShell(c, 404)
  }

  const r = await lookupShare(c, parsed.code)

  if (r.kind === 'rate_limited') {
    return serveShell(c, 429, { 'retry-after': String(r.retryAfter) })
  }

  if (r.kind === 'invalid') {
    return serveShell(c, 404)
  }

  const f = r.share.folder
  const canonical = sharePath(f.slug, f.show_slug === 1, f.code)

  if (path !== canonical) {
    return new Response(null, {
      status: 302,
      headers: { location: canonical + url.search, 'cache-control': 'no-store' }
    })
  }

  return serveShell(c, 200)
})

// 4. Errors.
app.notFound((c) => {
  const kind = isApiPath(new URL(c.req.url).pathname)
    ? 'Unknown API route'
    : 'Not found'

  return errorResponse(new ApiError(404, 'NOT_FOUND', kind))
})

app.onError((err) => {
  if (err instanceof ApiError) {
    return errorResponse(err)
  }

  const mapped = mapD1Error(err)

  if (mapped) {
    if (mapped.code === 'INTERNAL') {
      console.error(err)
    }

    return errorResponse(mapped)
  }

  if (r2ErrorCode(err) !== null) {
    console.error(err)

    return errorResponse(new ApiError(502, 'STORAGE_ERROR', 'Storage error'))
  }

  console.error(err)

  return errorResponse(new ApiError(500, 'INTERNAL', 'Internal error'))
})

// 3. Security headers on every response.
function finalize(req: Request, res: Response): Response {
  let kind: ResponseKind

  if (isApiPath(new URL(req.url).pathname)) {
    kind = 'api'
  } else if (res.headers.get(SHELL_MARKER) !== null) {
    kind = 'shell'
  } else {
    kind = 'asset'
  }

  const out = withSecurityHeaders(res, kind, IS_DEV)
  out.headers.delete(SHELL_MARKER)

  return out
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    const res = await app.fetch(request, env, ctx)

    // Some answers (part `already_done`, size/hash rejections) are sent without reading the request body,
    // as specified. Vite's dev proxy (undici → miniflare) turns such an early answer to a still-streaming
    // upload into "fetch failed" + an HTML 500, so in dev only, drain the unread body first.
    if (IS_DEV && request.body && !request.bodyUsed) {
      await request.body.pipeTo(new WritableStream()).catch(() => undefined)
    }

    return finalize(request, res)
  },
  async scheduled(
    controller: ScheduledController,
    env: Env,
    ctx: ExecutionContext
  ) {
    // The CleanupReport is logged here as one JSON line (runCleanup only logs step errors).
    ctx.waitUntil(
      runCleanup(env, controller.scheduledTime).then(
        (report) =>
          console.log(
            JSON.stringify({
              event: 'cleanup',
              scheduledTime: controller.scheduledTime,
              ...report
            })
          ),
        (e: unknown) => console.error('cleanup failed', e)
      )
    )
  }
} satisfies ExportedHandler<Env>
