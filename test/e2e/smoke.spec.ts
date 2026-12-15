/**
 * Smoke: the dev server is up with migrations applied and a configured owner password, the shell
 * renders, routing of unknown paths and unknown links works, and the security headers are present.
 */
import { readFileSync } from 'node:fs'
import { expect, test } from './helpers/test'

test.describe('smoke', () => {
  test('health, session and branding answer', async ({ guestApi }) => {
    expect(await guestApi.ok<{ ok: boolean }>('GET', '/api/health')).toEqual({
      ok: true
    })
    const session = await guestApi.session()
    expect(session.authenticated).toBe(false)
    // The harness needs OWNER_PASSWORD in .dev.vars; otherwise owner login is disabled (setup message).
    expect(
      session.loginAvailable,
      'OWNER_PASSWORD must be set in .dev.vars for the E2E run'
    ).toBe(true)

    const branding = await guestApi.json<{ accentColor: string }>(
      'GET',
      '/api/branding'
    )

    expect(branding.status).toBe(200)
    expect(branding.body.accentColor).toMatch(/^#[0-9a-f]{6}$/)
  })

  test('API responses carry the security headers', async ({ guestApi }) => {
    const res = await guestApi.fetch('/api/branding')
    await res.arrayBuffer()
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    expect(res.headers.get('x-frame-options')).toBe('DENY')
    expect(res.headers.get('content-security-policy') ?? '').toContain(
      'sandbox'
    )
    expect(res.headers.get('cache-control') ?? '').toContain('no-store')
  })

  test('THIRD-PARTY-LICENSES.txt covers every production dependency', () => {
    const text = readFileSync(
      new URL('../../THIRD-PARTY-LICENSES.txt', import.meta.url),
      'utf8'
    )

    const pkg = JSON.parse(
      readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
    ) as { dependencies: Record<string, string> }

    // Stale after a dependency change → run `pnpm licenses:generate` and commit the result.
    for (const name of Object.keys(pkg.dependencies)) {
      expect(text, `license entry for ${name}`).toContain(name)
    }
  })

  test('landing page renders and links to the studio login', async ({
    guestPage
  }) => {
    const res = await guestPage.goto('/')
    expect(res?.status()).toBe(200)
    await expect(guestPage.getByTestId('lang-switch')).toBeVisible()
    await guestPage.goto('/admin/login')
    await expect(guestPage.getByTestId('login-password')).toBeVisible()
    await expect(guestPage.getByTestId('login-password')).toBeFocused()
  })

  test('unknown paths show the not-found page with status 404', async ({
    guestPage
  }) => {
    const res = await guestPage.goto('/this/does/not/exist')
    expect(res?.status()).toBe(404)
    await expect(guestPage.getByTestId('not-found-page')).toBeVisible()
  })

  test('a well-formed but unknown link shows the expired page with status 404', async ({
    guestPage
  }) => {
    const res = await guestPage.goto('/nothing-here-abcdefghijkm')
    expect(res?.status()).toBe(404)
    await expect(guestPage.getByTestId('expired-page')).toBeVisible()
  })
})
