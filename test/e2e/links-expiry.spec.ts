/**
 * Links and expiry: an expired folder shows the "expired or wrong link" page
 * immediately — for guests AND the owner — and its file URLs stop working; extending it from the
 * owner side brings it back. A wrong slug with the right code redirects to the canonical URL.
 * "New link" invalidates the old link at once; "Delete folder" removes it.
 */
import { errorCodeOf } from './helpers/api'
import { uniqueName } from './helpers/env'
import { recordEvidence } from './helpers/evidence'
import { seedFile } from './helpers/seed'
import { expect, test } from './helpers/test'
import { openShare } from './helpers/ui'
import { sleep } from './helpers/util'

test.describe('links and expiry', () => {
  test('an expired link shows the expired page immediately; files are gone; extending restores it', async ({
    newContext,
    owner,
    guestApi,
    base,
    fx
  }, testInfo) => {
    const folder = await owner.createFolder({
      name: uniqueName('E2E expiry'),
      expiry: { kind: 'days', days: 7 }
    })

    const file = await seedFile(guestApi, folder.code, fx, fx.one('dup1'))
    const url = new URL(folder.sharePath, base).toString()
    const guest = await (await newContext()).newPage()
    await openShare(guest, url)

    // Owner sets the expiry a few seconds ahead and we wait (PATCH also accepts a past date; creation does not).
    const expiresAt = Date.now() + 3_000

    const patched = await owner.updateFolder(folder.id, {
      expiry: { kind: 'date', at: expiresAt }
    })

    expect(patched.expiresAt).toBe(expiresAt)
    await sleep(Math.max(0, expiresAt - Date.now()) + 500)

    // Guest: expired page right away, with 404 on the navigation.
    const nav = await guest.goto(url)
    expect(nav?.status()).toBe(404)
    await expect(guest.getByTestId('expired-page')).toBeVisible()
    await expect(guest.getByTestId('drop-zone')).toHaveCount(0)
    // API and file URLs: indistinguishable from a wrong link.
    const api = await guestApi.json('GET', `/api/s/${folder.code}`)
    expect(api.status).toBe(404)
    expect(errorCodeOf(api.body)).toBe('LINK_INVALID')
    const dl = await guestApi.json('GET', file.downloadUrl)
    expect(dl.status).toBe(404)
    expect(errorCodeOf(dl.body)).toBe('LINK_INVALID')

    // The owner cannot open it through the link either …
    const ownerPage = await (await newContext({ owner: true })).newPage()
    await ownerPage.goto(url)
    await expect(ownerPage.getByTestId('expired-page')).toBeVisible()
    // … but sees it in the dashboard as expired, and can extend it.
    const listed = (await owner.listFolders()).find((f) => f.id === folder.id)
    expect(listed?.expired).toBe(true)
    await owner.updateFolder(folder.id, { expiry: { kind: 'days', days: 7 } })
    await openShare(guest, url)
    const again = await guestApi.download(file.downloadUrl)
    expect(again.status).toBe(200)
    await recordEvidence(testInfo, 'scenario4-expired-link', {
      expiresAt: new Date(expiresAt).toISOString(),
      afterExpiry: {
        navigationStatus: nav?.status(),
        expiredPageVisible: true,
        apiShare: { status: api.status, code: errorCodeOf(api.body) },
        fileDownload: { status: dl.status, code: errorCodeOf(dl.body) },
        ownerViaLink: 'expired-page visible'
      },
      afterExtend: { fileDownloadStatus: again.status },
      result: 'all assertions passed'
    })
  })

  test('wrong slug and bare code redirect to the canonical link', async ({
    guestPage,
    owner,
    base
  }) => {
    const folder = await owner.createFolder({
      name: uniqueName('E2E Slug Prüfung'),
      expiry: { kind: 'days', days: 7 }
    })

    expect(folder.sharePath).toMatch(
      new RegExp(`^/e2e-slug-pruefung-[a-z0-9-]+-${folder.code}$`)
    )

    for (const variant of [
      `/totally-wrong-${folder.code}`,
      `/${folder.code}`
    ]) {
      await guestPage.goto(variant)
      await expect(guestPage.getByTestId('folder-title')).toBeVisible()
      expect(new URL(guestPage.url()).pathname).toBe(folder.sharePath)
    }

    // Query strings survive the redirect.
    const res = await fetch(new URL(`/wrong-${folder.code}?x=1`, base), {
      redirect: 'manual',
      headers: { 'sec-fetch-mode': 'navigate', accept: 'text/html' }
    })

    expect(res.status).toBe(302)
    expect(
      new URL(res.headers.get('location')!, base).pathname +
        new URL(res.headers.get('location')!, base).search
    ).toBe(`${folder.sharePath}?x=1`)
  })

  test('owner bar: New link invalidates the old link; Delete folder removes it', async ({
    newContext,
    owner,
    guestApi,
    base
  }) => {
    const folder = await owner.createFolder({
      name: uniqueName('E2E owner bar'),
      expiry: { kind: 'days', days: 30 }
    })

    const oldUrl = new URL(folder.sharePath, base).toString()
    const ownerPage = await (await newContext({ owner: true })).newPage()
    await openShare(ownerPage, oldUrl)
    const bar = ownerPage.getByTestId('owner-bar')
    await expect(bar).toBeVisible()
    await expect(bar.getByTestId('owner-expiry')).toBeVisible()

    // New link (with confirmation).
    await bar.getByTestId('owner-new-link').click()
    await ownerPage.getByTestId('confirm-ok').click()
    await expect
      .poll(async () => (await owner.getFolder(folder.id)).code)
      .not.toBe(folder.code)
    const renewed = await owner.getFolder(folder.id)
    const guest = await (await newContext()).newPage()
    await guest.goto(oldUrl)
    await expect(guest.getByTestId('expired-page')).toBeVisible()
    expect((await guestApi.json('GET', `/api/s/${folder.code}`)).status).toBe(
      404
    )
    await openShare(guest, new URL(renewed.sharePath, base).toString())

    // Delete folder (cancel first, then confirm).
    const newUrl = new URL(renewed.sharePath, base).toString()
    await openShare(ownerPage, newUrl)
    await ownerPage.getByTestId('owner-delete-folder').click()
    await ownerPage.getByTestId('confirm-cancel').click()
    expect((await owner.getFolder(folder.id)).id).toBe(folder.id)
    await ownerPage.getByTestId('owner-delete-folder').click()
    await ownerPage.getByTestId('confirm-ok').click()
    await expect
      .poll(
        async () =>
          (await owner.json('GET', `/api/admin/folders/${folder.id}`)).status
      )
      .toBe(404)
    await guest.goto(newUrl)
    await expect(guest.getByTestId('expired-page')).toBeVisible()
  })
})
