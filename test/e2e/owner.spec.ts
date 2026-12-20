/**
 * The owner side, as one story per test:
 *  1. First visit and setup: health/branding/security headers, the public pages (landing, 404,
 *     unknown link), owner login (wrong + right), the "New folder" dialog with every expiry choice,
 *     settings branding that guests see, a guest opening the link, slug redirects, logout.
 *  2. A folder's life: guests have no owner rights and are scoped to their own folder, cross-site
 *     form posts are refused, expiry shows the expired page to everybody and extending (dashboard)
 *     brings it back, "New link" invalidates the old link at once, "Delete folder" removes it.
 */
import { readFile } from 'node:fs/promises'
import pkg from '../../package.json' with { type: 'json' }
import { errorCodeOf } from './helpers/api'
import { ownerPassword, uniqueName } from './helpers/env'
import { seedFile } from './helpers/seed'
import { expect, test } from './helpers/test'
import {
  createFolderViaUi,
  expectFileTree,
  loginViaUi,
  openShare
} from './helpers/ui'
import { sleep } from './helpers/util'

const DAY = 86_400_000

test.describe('owner', () => {
  test('first visit: public pages, login, new folders, branding, guest link, logout', async ({
    newContext,
    owner,
    guestApi,
    browserName
  }) => {
    test.setTimeout(180_000)

    expect(await guestApi.ok<{ ok: boolean }>('GET', '/api/health')).toEqual({
      ok: true
    })
    const session = await guestApi.session()
    expect(session.authenticated).toBe(false)
    expect(
      session.loginAvailable,
      'OWNER_PASSWORD must be set in .dev.vars'
    ).toBe(true)
    const brandingRes = await guestApi.fetch('/api/branding')
    expect(brandingRes.status).toBe(200)
    expect(
      ((await brandingRes.json()) as { accentColor: string }).accentColor
    ).toMatch(/^#[0-9a-f]{6}$/)
    expect(brandingRes.headers.get('x-content-type-options')).toBe('nosniff')
    expect(brandingRes.headers.get('referrer-policy')).toBe('no-referrer')
    expect(brandingRes.headers.get('x-frame-options')).toBe('DENY')
    expect(brandingRes.headers.get('content-security-policy') ?? '').toContain(
      'sandbox'
    )
    expect(brandingRes.headers.get('cache-control') ?? '').toContain('no-store')

    const visitor = await (await newContext()).newPage()
    expect((await visitor.goto('/'))?.status()).toBe(200)
    await expect(visitor.getByTestId('lang-switch')).toBeVisible()
    expect((await visitor.goto('/this/does/not/exist'))?.status()).toBe(404)
    await expect(visitor.getByTestId('not-found-page')).toBeVisible()
    expect((await visitor.goto('/nothing-here-abcdefghijkm'))?.status()).toBe(
      404
    )
    await expect(visitor.getByTestId('expired-page')).toBeVisible()

    const page = await (await newContext()).newPage()
    await page.goto('/admin')
    await page.waitForURL((u) => u.pathname === '/admin/login')
    await expect(page.getByTestId('login-password')).toBeFocused()
    await page.getByTestId('login-password').fill('definitely-not-the-password')
    await page.getByTestId('login-submit').click()
    await expect(page.getByTestId('login-error')).toBeVisible()
    await expect(page).toHaveURL(/\/admin\/login(\?.*)?$/)

    await loginViaUi(page, ownerPassword())

    const cookie = (await page.context().cookies()).find(
      (c) => c.name === 'klappe_owner'
    )

    expect(cookie, 'owner session cookie').toBeDefined()
    expect(cookie!.httpOnly).toBe(true)
    expect(cookie!.sameSite).toBe('Strict')

    if (browserName === 'chromium') {
      await page
        .context()
        .grantPermissions(['clipboard-read', 'clipboard-write'])
    }

    const before = Date.now()

    const seven = await createFolderViaUi(
      page,
      uniqueName('E2E Seven Days'),
      '7'
    )

    expect(seven.shareUrl.startsWith(new URL(page.url()).origin + '/')).toBe(
      true
    )
    await page.getByTestId('copy-link-button').click()

    if (browserName === 'chromium') {
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
        seven.shareUrl
      )
    }

    await page.keyboard.press('Escape')

    const never = await createFolderViaUi(
      page,
      uniqueName('E2E never'),
      'never'
    )

    await page.keyboard.press('Escape')
    const target = new Date(Date.now() + 45 * DAY)
    const ymd = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}-${String(target.getDate()).padStart(2, '0')}`

    const custom = await createFolderViaUi(page, uniqueName('E2E custom'), {
      custom: ymd
    })

    await page.keyboard.press('Escape')

    const folders = await owner.listFolders()

    const byCode = (code: string) => {
      const f = folders.find((x) => x.code === code)
      expect(f, `folder ${code} in the owner list`).toBeDefined()

      return f!
    }

    const f7 = byCode(seven.code)
    expect(f7.name).toBe(seven.name)
    expect(f7.sharePath).toBe(seven.sharePath)
    expect(f7.expiresAt!).toBeGreaterThanOrEqual(before + 7 * DAY - 60_000)
    expect(f7.expiresAt!).toBeLessThanOrEqual(Date.now() + 7 * DAY + 60_000)
    expect(byCode(never.code).expiresAt).toBeNull()
    const fc = byCode(custom.code)
    expect(fc.expiresAt!).toBeGreaterThan(target.getTime() - DAY)
    expect(fc.expiresAt!).toBeLessThan(target.getTime() + 2 * DAY)

    await page.reload()

    for (const code of [seven.code, never.code, custom.code]) {
      await expect(
        page.locator(
          `[data-testid="folder-row"][data-folder-id="${byCode(code).id}"]`
        )
      ).toBeVisible()
    }

    const original = await owner.ok<{ displayName: string }>(
      'GET',
      '/api/admin/settings'
    )

    const displayName = uniqueName('Owner').slice(0, 60)

    try {
      await page.goto('/admin/settings')
      await expect(page.getByTestId('app-version')).toContainText(
        `Klappe ${pkg.version}`
      )
      await expect(page.getByTestId('storage-cost-usd')).toContainText('$')
      await page.getByTestId('settings-display-name').fill(displayName)
      await page.getByTestId('settings-save').click()
      await expect
        .poll(
          async () =>
            (await guestApi.ok<{ displayName: string }>('GET', '/api/branding'))
              .displayName
        )
        .toBe(displayName)

      const guest = await (await newContext()).newPage()
      await openShare(guest, seven.shareUrl)
      await expect(guest.getByTestId('folder-title')).toHaveText(seven.name)
      await expect(guest.getByTestId('drop-zone').first()).toBeVisible()
      await expect(guest.getByTestId('owner-bar')).toHaveCount(0)
      await expect(guest.getByText(displayName).first()).toBeVisible()

      expect(seven.sharePath).toMatch(
        new RegExp(`^/e2e-seven-days-[a-z0-9-]+-${seven.code}$`)
      )

      for (const variant of [
        `/totally-wrong-${seven.code}`,
        `/${seven.code}`
      ]) {
        await guest.goto(variant)
        await expect(guest.getByTestId('folder-title')).toBeVisible()
        expect(new URL(guest.url()).pathname).toBe(seven.sharePath)
      }

      await guest.goto(`/wrong-${seven.code}?x=1`)
      await expect(guest.getByTestId('folder-title')).toBeVisible()
      expect(new URL(guest.url()).pathname + new URL(guest.url()).search).toBe(
        `${seven.sharePath}?x=1`
      )
    } finally {
      await owner.ok('PUT', '/api/admin/settings', {
        displayName: original.displayName
      })
    }

    await openShare(page, seven.shareUrl)
    await expect(page.getByTestId('owner-bar')).toBeVisible()
    await page.goto('/admin')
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
    await openShare(page, seven.shareUrl)
    await expect(page.getByTestId('owner-bar')).toHaveCount(0)

    for (const f of [seven, never, custom]) {
      await owner.deleteFolder(byCode(f.code).id)
    }
  })

  test("a folder's life: scoped guests, expiry and extend, new link, delete", async ({
    newContext,
    owner,
    guestApi,
    base,
    fx
  }) => {
    test.setTimeout(180_000)

    const a = await owner.createFolder({
      name: uniqueName('E2E Folder A'),
      expiry: { kind: 'days', days: 7 }
    })

    const b = await owner.createFolder({
      name: uniqueName('E2E Folder B'),
      expiry: { kind: 'days', days: 7 }
    })

    const fileA = await seedFile(guestApi, a.code, fx, fx.one('dup1'), 'a.mov')

    const fileB = await seedFile(
      guestApi,
      b.code,
      fx,
      fx.one('dup2'),
      'secret.mov'
    )

    const big = fx.byUploadPath('camera', 'Shoot_Day1/Camera-A/C0003.mov')
    const bigBytes = new Uint8Array(await readFile(fx.abs(big)))

    const partialB = await guestApi.uploadBytesPartially(
      b.code,
      'C0003.mov',
      bigBytes,
      big.mtimeMs,
      (n) => n === 1
    )

    expect(partialB.action).toBe('partial')
    const uploadB = partialB.session!

    for (const [method, path] of [
      ['GET', '/api/admin/folders'],
      ['GET', `/api/admin/folders/${a.id}`],
      ['PATCH', `/api/admin/folders/${a.id}`],
      ['DELETE', `/api/admin/folders/${a.id}`],
      ['POST', `/api/admin/folders/${a.id}/regenerate-code`],
      ['DELETE', `/api/admin/folders/${a.id}/files/${fileA.id}`],
      ['GET', '/api/admin/settings'],
      ['GET', '/api/admin/storage-cost']
    ] as const) {
      const r = await guestApi.json(
        method,
        path,
        method === 'PATCH' ? { name: 'hijacked' } : undefined
      )

      expect(r.status, `${method} ${path}`).toBe(401)
      expect(errorCodeOf(r.body)).toBe('UNAUTHORIZED')
    }

    const forged = await guestApi.json('GET', '/api/admin/folders', undefined, {
      cookie: 'klappe_owner=v1.1.0.9999999999999.AAAA'
    })

    expect(forged.status).toBe(401)
    const guestView = await guestApi.share(a.code)
    expect(guestView.isOwner).toBe(false)
    expect(guestView.ownerFolderId).toBeUndefined()
    const ownerView = await owner.share(a.code)
    expect(ownerView.isOwner).toBe(true)
    expect(ownerView.ownerFolderId).toBe(a.id)

    const csrf = await owner.fetch(`/api/admin/folders/${a.id}`, {
      method: 'DELETE',
      headers: {
        origin: 'https://evil.example',
        'content-type': 'application/x-www-form-urlencoded'
      }
    })

    expect(csrf.status).toBe(403)
    expect(errorCodeOf(await csrf.json())).toBe('FORBIDDEN_ORIGIN')
    expect((await owner.getFolder(a.id)).id).toBe(a.id)

    for (const headers of [{}, { range: 'bytes=0-9' }] as Record<
      string,
      string
    >[]) {
      const r = await guestApi.json(
        'GET',
        `/api/s/${a.code}/files/${fileB.id}`,
        undefined,
        headers
      )

      expect(r.status).toBe(404)
      expect(errorCodeOf(r.body)).toBe('FILE_NOT_FOUND')
    }

    const put = await guestApi.putPart(a.code, uploadB, bigBytes, 2)
    expect(put.status).toBe(404)
    expect(errorCodeOf(put.body)).toBe('UPLOAD_NOT_FOUND')

    const complete = await guestApi.json(
      'POST',
      `/api/s/${a.code}/uploads/${uploadB.id}/complete`,
      {
        crc32: big.crc32
      }
    )

    expect(complete.status).toBe(404)
    expect(errorCodeOf(complete.body)).toBe('UPLOAD_NOT_FOUND')
    expect(await guestApi.abortUpload(a.code, uploadB.id)).toBe(204)

    const subZip = await guestApi.json(
      'GET',
      `/api/s/${a.code}/zip?prefix=secret.mov`
    )

    expect(subZip.status).toBe(404)

    const crossDelete = await owner.json(
      'DELETE',
      `/api/admin/folders/${a.id}/files/${fileB.id}`
    )

    expect(crossDelete.status).toBe(404)

    const initA = await guestApi.initUpload(a.code, {
      clientPath: 'C0003.mov',
      size: bigBytes.length,
      lastModified: big.mtimeMs
    })

    expect(initA.action).toBe('upload')

    if (initA.action === 'upload') {
      expect(initA.upload.id).not.toBe(uploadB.id)
      expect(initA.upload.parts).toEqual([])
      expect(await guestApi.abortUpload(a.code, initA.upload.id)).toBe(204)
    }

    const viewB = await guestApi.share(b.code)
    expect(viewB.files.map((f) => f.id)).toEqual([fileB.id])
    expect(viewB.incompleteUploads.map((u) => u.id)).toEqual([uploadB.id])
    expect(viewB.incompleteUploads[0]!.doneBytes).toBe(uploadB.partSize)
    expect((await guestApi.share(a.code)).files.map((f) => f.id)).toEqual([
      fileA.id
    ])

    const urlA = new URL(a.sharePath, base).toString()
    const guest = await (await newContext()).newPage()
    await openShare(guest, urlA)
    await expectFileTree(guest, ['a.mov'])
    const expiresAt = Date.now() + 3_000
    expect(
      (
        await owner.updateFolder(a.id, {
          expiry: { kind: 'date', at: expiresAt }
        })
      ).expiresAt
    ).toBe(expiresAt)
    await sleep(Math.max(0, expiresAt - Date.now()) + 500)

    const nav = await guest.goto(urlA)
    expect(nav?.status()).toBe(404)
    await expect(guest.getByTestId('expired-page')).toBeVisible()
    await expect(guest.getByTestId('drop-zone')).toHaveCount(0)
    const api = await guestApi.json('GET', `/api/s/${a.code}`)
    expect(api.status).toBe(404)
    expect(errorCodeOf(api.body)).toBe('LINK_INVALID')
    const dl = await guestApi.json('GET', fileA.downloadUrl)
    expect(dl.status).toBe(404)
    expect(errorCodeOf(dl.body)).toBe('LINK_INVALID')

    const ownerPage = await (await newContext({ owner: true })).newPage()
    await ownerPage.goto(urlA)
    await expect(ownerPage.getByTestId('expired-page')).toBeVisible()

    await ownerPage.goto('/admin')

    const row = ownerPage.locator(
      `[data-testid="folder-row"][data-folder-id="${a.id}"]`
    )

    await expect(row).toHaveAttribute('data-expired', 'true')
    await row.getByTestId('folder-extend').click()
    await ownerPage.getByTestId('extend-submit').click()
    await expect(row).not.toHaveAttribute('data-expired', 'true')
    expect((await owner.getFolder(a.id)).expired).toBe(false)
    await openShare(guest, urlA)
    await expectFileTree(guest, ['a.mov'])
    expect((await guestApi.download(fileA.downloadUrl)).status).toBe(200)

    await openShare(ownerPage, urlA)
    await ownerPage.getByTestId('owner-menu').click()
    await ownerPage.getByTestId('owner-link-settings').click()
    await expect(ownerPage.getByTestId('owner-expiry')).toBeVisible()
    await ownerPage.getByTestId('owner-new-link').click()
    await ownerPage.getByTestId('confirm-ok').click()
    await expect
      .poll(async () => (await owner.getFolder(a.id)).code)
      .not.toBe(a.code)
    const renewed = await owner.getFolder(a.id)
    const newUrl = new URL(renewed.sharePath, base).toString()
    await guest.goto(urlA)
    await expect(guest.getByTestId('expired-page')).toBeVisible()
    expect((await guestApi.json('GET', fileA.downloadUrl)).status).toBe(404)
    await openShare(guest, newUrl)
    await expectFileTree(guest, ['a.mov'])

    await openShare(ownerPage, newUrl)
    await ownerPage.getByTestId('owner-menu').click()
    await ownerPage.getByTestId('owner-delete-folder').click()
    await ownerPage.getByTestId('confirm-cancel').click()
    expect((await owner.getFolder(a.id)).id).toBe(a.id)
    await ownerPage.getByTestId('owner-menu').click()
    await ownerPage.getByTestId('owner-delete-folder').click()
    await ownerPage.getByTestId('confirm-ok').click()
    await expect
      .poll(
        async () =>
          (await owner.json('GET', `/api/admin/folders/${a.id}`)).status
      )
      .toBe(404)
    await guest.goto(newUrl)
    await expect(guest.getByTestId('expired-page')).toBeVisible()

    expect((await guestApi.share(b.code)).files.map((f) => f.id)).toEqual([
      fileB.id
    ])
    await owner.deleteFolder(b.id)
  })
})
