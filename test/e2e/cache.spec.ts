/**
 * Moving between pages with cached server data, as one story: placeholders only for slow first
 * loads, pages opened before come back at once, background refreshes never wipe a page or an edited
 * form, and nothing the owner loaded is left after signing out or when the session ends.
 */
import type { Page } from '@playwright/test'
import type { KlappeApi } from './helpers/api'
import { ownerPassword, uniqueName } from './helpers/env'
import { seedFile } from './helpers/seed'
import { expect, test } from './helpers/test'
import {
  chooseFiles,
  fileRow,
  loginViaUi,
  openShare,
  submitOwnerPassword
} from './helpers/ui'
import { sleep } from './helpers/util'

const STALE_MS = 16_000

/** Notes every loading placeholder that was ever in the document, however short. */
async function watchLoading(page: Page): Promise<() => Promise<boolean>> {
  await page.addInitScript(() => {
    const w = window as unknown as { loadingSeen: boolean }
    w.loadingSeen = false
    new MutationObserver(() => {
      w.loadingSeen ||=
        document.querySelector('[data-testid="loading"]') !== null
    }).observe(document, { childList: true, subtree: true })
  })

  return () =>
    page.evaluate(
      () => (window as unknown as { loadingSeen: boolean }).loadingSeen
    )
}

/** Answers GETs of `path` with the real response, exactly `ms` after the request. */
async function answerAfter(
  page: Page,
  api: KlappeApi,
  path: string,
  ms: number
): Promise<void> {
  const body = await api.ok('GET', path)
  await page.unroute(`**${path}`)
  await page.route(`**${path}`, async (route) => {
    await sleep(ms)
    await route.fulfill({ json: body })
  })
}

/** Holds requests to `pattern` back until the returned function is called. */
async function hold(
  page: Page,
  pattern: string
): Promise<{ held: () => number; release: () => Promise<void> }> {
  let release = () => {}

  const released = new Promise<void>((resolve) => {
    release = resolve
  })

  let held = 0
  await page.route(pattern, async (route) => {
    held++
    await released
    await route.continue().catch(() => undefined)
  })

  return {
    held: () => held,
    release: async () => {
      release()
      await page.unroute(pattern)
    }
  }
}

/** Comes back to the tab after long enough that cached data is refreshed. */
async function returnToTab(page: Page): Promise<void> {
  await page.clock.fastForward(STALE_MS)
  await page.evaluate(() =>
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
  )
}

test('cached pages: no loading flash, safe refreshes, nothing left after signing out', async ({
  newContext,
  owner,
  guestApi,
  fx
}) => {
  test.setTimeout(180_000)

  const folder = await owner.createFolder({
    name: uniqueName('E2E cache'),
    expiry: { kind: 'days', days: 7 }
  })

  await seedFile(guestApi, folder.code, fx, fx.one('dup1'), 'first.mov')

  const original = await owner.ok<{ zipTimezone: string }>(
    'GET',
    '/api/admin/settings'
  )

  const sharePath = `/api/s/${folder.code}`
  const page = await (await newContext()).newPage()
  const loadingSeen = await watchLoading(page)
  const loading = page.getByTestId('loading')
  const nav = page.locator('#owner-nav')
  const title = page.getByTestId('folder-title')
  const name = page.getByTestId('settings-display-name')
  const timezone = page.locator('input[name="zipTimezone"]')

  const row = page.locator(
    `[data-testid="folder-row"][data-folder-id="${folder.id}"]`
  )

  await page.clock.install()
  await loginViaUi(page, ownerPassword())

  try {
    for (const [path, api, ready] of [
      ['/admin', '/api/admin/folders', row],
      ['/admin/settings', '/api/admin/settings', name],
      [folder.sharePath, sharePath, title]
    ] as const) {
      await answerAfter(page, owner, api, 200)
      await page.goto(path)
      await expect(ready).toBeVisible()
      expect(await loadingSeen(), `${path} after 200 ms`).toBe(false)

      await answerAfter(page, owner, api, 1_500)
      await page.goto(path)
      await expect(loading).toBeVisible()
      await expect(ready).toBeVisible()
      await expect(loading).toHaveCount(0)
      await page.unroute(`**${api}`)
    }

    await page.goto('/admin')
    await expect(row).toBeVisible()
    await nav.getByRole('link').nth(1).click()
    await expect(name).toBeVisible()
    await expect(page.getByTestId('storage-cost-usd')).toBeVisible()
    await page.clock.fastForward(STALE_MS)
    const admin = await hold(page, '**/api/admin/**')
    await nav.getByRole('link').first().click()
    await expect(row).toBeVisible({ timeout: 1_000 })
    await expect.poll(admin.held).toBeGreaterThan(0)
    await nav.getByRole('link').nth(1).click()
    await expect(name).toBeVisible({ timeout: 1_000 })
    await nav.getByRole('link').first().click()
    await expect(row).toBeVisible({ timeout: 1_000 })
    await admin.release()

    await row.getByRole('link').first().click()
    await expect(title).toBeVisible()
    await page.goBack()
    await expect(row).toBeVisible()
    await seedFile(guestApi, folder.code, fx, fx.one('dup2'), 'second.mov')
    const share = await hold(page, `**${sharePath}`)
    await row.getByRole('link').first().click()
    await expect(title).toBeVisible({ timeout: 1_000 })
    await expect(fileRow(page, 'first.mov')).toBeVisible()
    await expect.poll(share.held).toBeGreaterThan(0)
    await expect(fileRow(page, 'second.mov')).toHaveCount(0)
    await share.release()
    await expect(fileRow(page, 'second.mov')).toBeVisible()

    const older = await owner.ok('GET', sharePath)
    const answer = Promise.withResolvers<void>()
    let asked = 0
    await page.route(`**${sharePath}`, async (route) => {
      /** Only the request that was running: the page loads the folder again after the upload. */
      if (++asked > 1) {
        return route.continue()
      }

      await answer.promise
      await route.fulfill({ json: older }).catch(() => undefined)
    })
    await returnToTab(page)
    await expect.poll(() => asked).toBe(1)
    await chooseFiles(page, [fx.abs(fx.one('dup1'))])
    await expect(page.getByTestId('file-row')).toHaveCount(3)
    answer.resolve()
    await sleep(300)
    await expect(page.getByTestId('file-row')).toHaveCount(3)
    await page.unroute(`**${sharePath}`)

    for (const [status, code] of [
      [500, 'INTERNAL'],
      [429, 'RATE_LIMITED']
    ] as const) {
      let failed = 0
      await page.route(`**${sharePath}`, async (route) => {
        await route.fulfill({ status, json: { error: { code, message: '' } } })
        failed++
      })
      await expect
        .poll(async () => {
          await returnToTab(page)

          return failed
        })
        .toBeGreaterThan(0)
      await sleep(300)
      await expect(title).toBeVisible()
      await expect(page.getByTestId('file-row')).toHaveCount(3)
      await page.unroute(`**${sharePath}`)
    }

    await page.route('**/api/admin/folders', (route) =>
      route.fulfill({
        status: 500,
        json: { error: { code: 'INTERNAL', message: '' } }
      })
    )
    await page.goBack()
    await expect(page.getByRole('alert')).toBeVisible()
    await expect(row).toBeVisible()
    await page.unroute('**/api/admin/folders')
    await page.getByRole('alert').locator('..').getByRole('button').click()
    await expect(page.getByRole('alert')).toHaveCount(0)
    await expect(row).toBeVisible()

    await nav.getByRole('link').nth(1).click()
    await name.fill('Half-typed na')
    await owner.ok('PUT', '/api/admin/settings', { zipTimezone: 'Asia/Tokyo' })
    await expect
      .poll(async () => {
        await returnToTab(page)

        return timezone.inputValue()
      })
      .toBe('Asia/Tokyo')
    await expect(name).toHaveValue('Half-typed na')
    expect(await loadingSeen(), 'revisits and refreshes').toBe(false)

    await nav.getByRole('link').first().click()
    await row.getByRole('link').first().click()
    await expect(page.getByTestId('owner-bar')).toBeVisible()
    const guestView = await hold(page, `**${sharePath}`)
    await page.getByTestId('logout-button').click()
    await expect(page.getByTestId('owner-bar')).toHaveCount(0)
    await expect(title).toHaveCount(0)
    await expect.poll(guestView.held).toBeGreaterThan(0)
    await guestView.release()
    await expect(title).toBeVisible()
    await expect(page.getByTestId('owner-bar')).toHaveCount(0)
    await page.goBack()
    await page.waitForURL((u) => u.pathname === '/admin/login')
    await expect(row).toHaveCount(0)

    const afterLogin = await hold(page, '**/api/admin/**')
    await submitOwnerPassword(page, ownerPassword())
    await page.waitForURL((u) => u.pathname === '/admin')
    await expect(loading).toBeVisible()
    await expect(row).toHaveCount(0)
    await afterLogin.release()
    await expect(row).toBeVisible()

    await page.context().clearCookies()
    await returnToTab(page)
    await page.waitForURL((u) => u.pathname === '/admin/login')
    await expect(page.getByTestId('login-email')).toBeVisible()
    await expect(nav).toHaveCount(0)

    await openShare(page, folder.sharePath)
    await owner.deleteFolder(folder.id)
    await returnToTab(page)
    await expect(page.getByTestId('expired-page')).toBeVisible()
  } finally {
    await owner.ok('PUT', '/api/admin/settings', {
      zipTimezone: original.zipTimezone
    })
  }
})
