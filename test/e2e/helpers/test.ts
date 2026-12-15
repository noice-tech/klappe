/**
 * Playwright fixtures shared by every Klappe E2E spec.
 *
 * - The owner logs in ONCE per worker process through POST /api/owner/login (login attempts are
 *   rate-limited); the session cookie is then injected into owner contexts.
 * - Every test gets its own random `CF-Connecting-IP`, sent by all its browser contexts and API
 *   clients, so rate-limit buckets never leak between tests or browsers.
 * - `newContext()` creates clean contexts (a guest "on another machine"); they are closed after the test.
 */
import {
  test as base,
  expect,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Page
} from '@playwright/test'
import { KlappeApi, type OwnerCookie } from './api'
import { DEFAULT_BASE_URL, ownerPassword, randomClientIp } from './env'
import { ensureFixtures, type Fixtures } from './fixtures'

export interface ContextRequest {
  /** Inject the owner session cookie. */
  owner?: boolean
  /** Override the client IP (defaults to the test's). */
  clientIp?: string
  /** Extra context options. */
  options?: BrowserContextOptions
}

interface TestFixtures {
  /** Generated fixture files + manifest (scripts/make-fixtures.mjs). */
  fx: Fixtures
  /** This test's client key (CF-Connecting-IP). */
  clientIp: string
  /** Owner-authenticated API client. */
  owner: KlappeApi
  /** Guest API client (no cookie). */
  guestApi: KlappeApi
  /** Creates a fresh, isolated browser context (closed automatically after the test). */
  newContext: (req?: ContextRequest) => Promise<BrowserContext>
  /** A page in a fresh owner context. */
  ownerPage: Page
  /** A page in a fresh guest context (no cookies, empty storage). */
  guestPage: Page
  /** Resolved base URL. */
  base: string
}

interface WorkerFixtures {
  /**
   * Once per worker: loads the main screens and runs one tiny upload in a throwaway folder, so the
   * Vite dev server discovers and pre-bundles every lazily imported dependency (e.g. hash-wasm in the
   * hash worker) BEFORE a test runs. Otherwise the first upload triggers Vite's "optimized
   * dependencies changed, reloading" full page reload, which silently drops the selected files.
   */
  devWarmup: void
  /** Lazily logs the owner in once per worker process and returns the session cookie. */
  ownerCookie: () => Promise<OwnerCookie>
  workerBaseURL: string
}

export function contextOptionsFor(
  base: string,
  clientIp: string,
  extra: BrowserContextOptions = {}
): BrowserContextOptions {
  return {
    acceptDownloads: true,
    ...extra,
    baseURL: base,
    extraHTTPHeaders: {
      ...(extra.extraHTTPHeaders ?? {}),
      'CF-Connecting-IP': clientIp
    }
  }
}

export async function addOwnerCookie(
  context: BrowserContext,
  base: string,
  cookie: OwnerCookie
): Promise<void> {
  await context.addCookies([
    {
      name: cookie.name,
      value: cookie.value,
      url: base,
      httpOnly: true,
      sameSite: 'Strict',
      expires: cookie.expires
    }
  ])
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  workerBaseURL: [
    async ({}, use, workerInfo) => {
      await use(workerInfo.project.use.baseURL ?? DEFAULT_BASE_URL)
    },
    { scope: 'worker' }
  ],
  ownerCookie: [
    async ({ workerBaseURL }, use) => {
      let pending: Promise<OwnerCookie> | undefined
      await use(() => {
        pending ??= KlappeApi.login(
          workerBaseURL,
          ownerPassword(),
          randomClientIp()
        ).then((api) => api.ownerCookie!)
        // A failed login must not poison later tests of this worker.
        pending.catch(() => {
          pending = undefined
        })

        return pending
      })
    },
    { scope: 'worker' }
  ],
  devWarmup: [
    async ({ browser, workerBaseURL, ownerCookie }, use) => {
      await warmUpDevServer(browser, workerBaseURL, ownerCookie).catch(
        (err: unknown) => {
          // Never fail the run here: the tests report real problems with better context.
          console.warn(
            `E2E warm-up failed: ${err instanceof Error ? err.message : String(err)}`
          )
        }
      )
      await use()
    },
    { scope: 'worker', auto: true }
  ],
  base: async ({ baseURL }, use) => {
    await use(baseURL ?? DEFAULT_BASE_URL)
  },
  fx: async ({}, use) => {
    await use(ensureFixtures())
  },
  clientIp: async ({}, use) => {
    await use(randomClientIp())
  },
  owner: async ({ base, clientIp, ownerCookie }, use) => {
    await use(new KlappeApi(base, clientIp, await ownerCookie()))
  },
  guestApi: async ({ base, clientIp }, use) => {
    await use(new KlappeApi(base, clientIp))
  },
  newContext: async ({ browser, base, clientIp, ownerCookie }, use) => {
    const contexts: BrowserContext[] = []
    await use(async (req: ContextRequest = {}) => {
      const ctx = await createContext(
        browser,
        base,
        req.clientIp ?? clientIp,
        req.options
      )

      if (req.owner) {
        await addOwnerCookie(ctx, base, await ownerCookie())
      }

      contexts.push(ctx)

      return ctx
    })

    for (const ctx of contexts) {
      await ctx.close().catch(() => undefined)
    }
  },
  ownerPage: async ({ newContext }, use) => {
    const ctx = await newContext({ owner: true })
    await use(await ctx.newPage())
  },
  guestPage: async ({ newContext }, use) => {
    const ctx = await newContext()
    await use(await ctx.newPage())
  }
})

async function warmUpDevServer(
  browser: Browser,
  base: string,
  ownerCookie: () => Promise<OwnerCookie>
): Promise<void> {
  const cookie = await ownerCookie()
  const ip = randomClientIp()
  const api = new KlappeApi(base, ip, cookie)

  const folder = await api.createFolder({
    name: `E2E warm-up ${Date.now()}`,
    expiry: { kind: 'days', days: 1 }
  })

  const ctx = await createContext(browser, base, ip)

  try {
    await addOwnerCookie(ctx, base, cookie)
    const page = await ctx.newPage()

    for (const path of ['/', '/admin', '/admin/settings', folder.sharePath]) {
      await page.goto(path)
      await page.waitForLoadState('networkidle')
    }

    await page.getByTestId('input-files').setInputFiles({
      name: 'warm-up.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('warm-up\n')
    })
    const deadline = Date.now() + 30_000

    while (
      Date.now() < deadline &&
      (await api.share(folder.code)).files.length === 0
    ) {
      // A dependency-optimisation reload drops the selection: select again after it.
      await page.waitForTimeout(1_000)

      if ((await page.getByTestId('upload-row').count()) === 0) {
        await page.waitForLoadState('networkidle')
        await page.getByTestId('input-files').setInputFiles({
          name: 'warm-up.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('warm-up\n')
        })
      }
    }

    await page.waitForLoadState('networkidle')
  } finally {
    await ctx.close().catch(() => undefined)
    await api.deleteFolder(folder.id).catch(() => undefined)
  }
}

async function createContext(
  browser: Browser,
  base: string,
  clientIp: string,
  extra?: BrowserContextOptions
): Promise<BrowserContext> {
  return browser.newContext(contextOptionsFor(base, clientIp, extra))
}

export { expect }
