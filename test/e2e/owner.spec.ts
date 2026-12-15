/**
 * Owner flows through the real UI: login (wrong + right password), the "New folder" dialog with
 * every expiry choice, settings, logout.
 */
import { ownerPassword, uniqueName } from './helpers/env'
import { expect, test } from './helpers/test'
import { createFolderViaUi, loginViaUi } from './helpers/ui'

const DAY = 86_400_000

test.describe('owner', () => {
  test('login: wrong password shows an error, the right one opens the dashboard', async ({
    newContext
  }) => {
    const page = await (await newContext()).newPage()
    await page.goto('/admin')
    // Not logged in → the dashboard sends us to the login page.
    await page.waitForURL((u) => u.pathname === '/admin/login')
    await page.getByTestId('login-password').fill('definitely-not-the-password')
    await page.getByTestId('login-submit').click()
    await expect(page.getByTestId('login-error')).toBeVisible()
    await expect(page).toHaveURL(/\/admin\/login(\?.*)?$/)

    await loginViaUi(page, ownerPassword())
    const cookies = await page.context().cookies()
    const session = cookies.find((c) => c.name === 'klappe_owner')
    expect(session, 'owner session cookie').toBeDefined()
    expect(session!.httpOnly).toBe(true)
    expect(session!.sameSite).toBe('Strict')
  })

  test('new folder dialog: link shown with Copy focused; every expiry option is stored', async ({
    ownerPage,
    owner,
    browserName
  }) => {
    if (browserName === 'chromium') {
      await ownerPage
        .context()
        .grantPermissions(['clipboard-read', 'clipboard-write'])
    }

    const before = Date.now()

    const seven = await createFolderViaUi(
      ownerPage,
      uniqueName('E2E seven days'),
      '7'
    )

    expect(
      seven.shareUrl.startsWith(new URL(ownerPage.url()).origin + '/')
    ).toBe(true)

    await ownerPage.getByTestId('copy-link-button').click()

    if (browserName === 'chromium') {
      expect(
        await ownerPage.evaluate(() => navigator.clipboard.readText())
      ).toBe(seven.shareUrl)
    }

    await ownerPage.keyboard.press('Escape')

    const never = await createFolderViaUi(
      ownerPage,
      uniqueName('E2E never'),
      'never'
    )

    await ownerPage.keyboard.press('Escape')

    const target = new Date(Date.now() + 45 * DAY)
    const ymd = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`

    const custom = await createFolderViaUi(
      ownerPage,
      uniqueName('E2E custom'),
      { custom: ymd }
    )

    await ownerPage.keyboard.press('Escape')

    const folders = await owner.listFolders()

    const byCode = (code: string) => {
      const f = folders.find((x) => x.code === code)
      expect(f, `folder ${code} in the owner list`).toBeDefined()

      return f!
    }

    const f7 = byCode(seven.code)
    expect(f7.name).toBe(seven.name)
    expect(f7.sharePath).toBe(seven.sharePath)
    expect(f7.expiresAt).not.toBeNull()
    expect(f7.expiresAt!).toBeGreaterThanOrEqual(before + 7 * DAY - 60_000)
    expect(f7.expiresAt!).toBeLessThanOrEqual(Date.now() + 7 * DAY + 60_000)
    expect(byCode(never.code).expiresAt).toBeNull()
    const fc = byCode(custom.code)
    // The UI sends the end of the chosen local day.
    expect(fc.expiresAt!).toBeGreaterThan(target.getTime() - DAY)
    expect(fc.expiresAt!).toBeLessThan(target.getTime() + 2 * DAY)

    // Every new folder has a row with its id.
    await ownerPage.reload()

    for (const code of [seven.code, never.code, custom.code]) {
      await expect(
        ownerPage.locator(
          `[data-testid="folder-row"][data-folder-id="${byCode(code).id}"]`
        )
      ).toBeVisible()
    }
  })

  test('the share link of a new folder opens for a guest without login', async ({
    ownerPage,
    newContext
  }) => {
    const created = await createFolderViaUi(
      ownerPage,
      uniqueName('E2E guest opens'),
      '30'
    )

    const guest = await (await newContext()).newPage()
    await guest.goto(created.shareUrl)
    await expect(guest.getByTestId('folder-title')).toHaveText(created.name)
    await expect(guest.getByTestId('drop-zone')).toBeVisible()
    await expect(guest.getByTestId('owner-bar')).toHaveCount(0)
  })

  test('settings: studio name is saved and appears in public branding', async ({
    ownerPage,
    owner,
    guestApi
  }) => {
    const original = await owner.ok<{ studioName: string }>(
      'GET',
      '/api/admin/settings'
    )

    const name = uniqueName('Studio').slice(0, 60)

    try {
      await ownerPage.goto('/admin/settings')
      await ownerPage.getByTestId('settings-studio-name').fill(name)
      await ownerPage.getByTestId('settings-save').click()
      await expect
        .poll(
          async () =>
            (await guestApi.ok<{ studioName: string }>('GET', '/api/branding'))
              .studioName
        )
        .toBe(name)
      await ownerPage.goto('/')
      await expect(ownerPage.getByText(name).first()).toBeVisible()
    } finally {
      await owner.ok('PUT', '/api/admin/settings', {
        studioName: original.studioName
      })
    }
  })

  test('logout ends the session', async ({ newContext }) => {
    const page = await (await newContext()).newPage()
    await loginViaUi(page, ownerPassword())
    await page.getByTestId('logout-button').click()
    await expect
      .poll(
        async () =>
          (await page.request.get('/api/owner/session').then((r) => r.json()))
            .authenticated
      )
      .toBe(false)
    await page.goto('/admin')
    await page.waitForURL((u) => u.pathname === '/admin/login')
  })
})
