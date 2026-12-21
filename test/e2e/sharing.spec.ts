/**
 * Sharing a folder with people, as one story per test:
 *  1. Anna: the owner invites her, she opens the emailed link, uploads, sees whose files are whose, finds
 *     her folder again, is turned down where she may not go, and is locked out when she is removed.
 *  2. Closed and open links: a guest who may only view, the sign-in page and the no-access page, the typed
 *     name of somebody with the link, the switch in Settings.
 *  3. A subfolder link opened while signed out leads back to it after signing in, with the rights of the guest.
 *  4. Without email: the invite link is copied by hand and works once.
 */
import type { Page } from '@playwright/test'
import { emailAfter, runSql } from './helpers/dev'
import { ownerEmail } from './helpers/env'
import { expect, test } from './helpers/test'
import { dirRow, fileRow, openShare, waitForUploads } from './helpers/ui'

const uniqueEmail = (name: string) =>
  `${name}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`

const textFile = (name: string) => ({
  name,
  mimeType: 'text/plain',
  buffer: Buffer.from(`${name}\n`)
})

async function uploadText(page: Page, name: string): Promise<void> {
  await page.getByTestId('input-files').setInputFiles(textFile(name))
  await waitForUploads(page, [name])
}

async function invite(
  page: Page,
  email: string,
  name: string,
  role: 'view' | 'upload'
): Promise<void> {
  await page.getByTestId('invite-email').fill(email)
  await page.getByTestId('invite-name').fill(name)
  await page.getByTestId('invite-role').selectOption(role)
  await page.getByTestId('invite-submit').click()
  await expect(
    page.getByTestId('person-row').filter({ hasText: email })
  ).toBeVisible()
}

test.describe('sharing', () => {
  test.beforeAll(({ workerBaseURL }) =>
    runSql(workerBaseURL, "UPDATE settings SET display_name = 'Jade Films'")
  )

  test.afterAll(({ workerBaseURL }) =>
    runSql(
      workerBaseURL,
      "UPDATE settings SET display_name = '', features = '{}'"
    )
  )

  test('Anna is invited, uploads, and is removed again', async ({
    owner,
    ownerPage,
    newContext,
    base
  }) => {
    const anna = uniqueEmail('anna')
    const expiry = { kind: 'days', days: 30 } as const

    const other = await owner.createFolder({
      name: 'Not for Anna',
      expiry,
      anyoneWithLink: false
    })

    await ownerPage.goto('/admin')
    await ownerPage.getByTestId('new-folder-button').click()
    await ownerPage.getByTestId('new-folder-name').fill('Hochzeit Rohmaterial')
    await expect(ownerPage.getByTestId('anyone-with-link')).not.toBeChecked()
    await ownerPage.getByTestId('new-folder-submit').click()
    const url = await ownerPage.getByTestId('share-link-input').inputValue()
    const code = url.slice(-12)
    await expect(ownerPage.getByTestId('new-folder-share')).toBeFocused()
    await ownerPage.getByTestId('new-folder-share').click()

    await ownerPage.getByTestId('invite-submit').click()
    await expect(ownerPage.getByTestId('invite-email')).toBeFocused()
    await ownerPage.getByTestId('invite-email').fill(ownerEmail())
    await ownerPage.getByTestId('invite-name').fill('Me')
    await ownerPage.getByTestId('invite-submit').click()
    await expect(ownerPage.getByRole('alert')).toContainText('on the team')

    const mail = await emailAfter(base, anna, async () => {
      await invite(ownerPage, anna, 'Anna', 'upload')
      await expect(ownerPage.getByTestId('invite-sent')).toContainText(anna)
    })

    expect(mail.subject).toContain('Hochzeit Rohmaterial')
    await expect(ownerPage.getByTestId('person-row')).toContainText('Invited')
    await ownerPage.getByTestId('share-done').click()

    await openShare(ownerPage, url)
    await uploadText(ownerPage, 'from-the-owner.txt')

    const context = await newContext()
    const page = await context.newPage()
    await page.goto(mail.link)
    await expect(page.getByTestId('invite-open')).toBeVisible()
    expect(await context.cookies()).toEqual([])
    await page.getByTestId('invite-open').click()
    await expect(page.getByTestId('folder-title')).toHaveText(
      'Hochzeit Rohmaterial'
    )
    expect(page.url()).toBe(url)

    await expect(page.getByTestId('owner-bar')).toHaveCount(0)
    await expect(page.getByTestId('uploader-name')).toHaveCount(0)
    await expect(page.locator('#owner-files-title')).toContainText('Jade Films')
    await uploadText(page, 'from-anna.txt')
    await expect(fileRow(page, 'from-anna.txt')).toContainText('Anna (you)')
    await fileRow(page, 'from-anna.txt').getByTestId('file-details').click()
    await expect(page.getByTestId('file-delete')).toHaveCount(1)
    await fileRow(page, 'from-the-owner.txt')
      .getByTestId('file-details')
      .click()
    await expect(page.getByTestId('file-delete')).toHaveCount(1)

    await openShare(ownerPage, url)
    await expect(fileRow(ownerPage, 'from-anna.txt')).toContainText(
      'Anna (guest)'
    )

    for (const path of ['/', '/admin', '/admin/settings', '/admin/login']) {
      await page.goto(path)
      await page.waitForURL((u) => u.pathname === '/shared')
    }

    const folders = page.getByTestId('shared-folder')
    await expect(folders).toHaveCount(1)
    await expect(folders).toContainText('Hochzeit Rohmaterial')
    await expect(folders).toContainText('from Jade Films')
    await expect(page.getByRole('link', { name: 'Settings' })).toHaveCount(0)

    await page.goto(other.sharePath)
    await expect(page.getByTestId('no-access-page')).toContainText(anna)
    await expect(page.locator('body')).not.toContainText('Not for Anna')
    await expect(page).not.toHaveTitle(/Not for Anna/)

    const again = await (await newContext()).newPage()
    await again.goto(mail.link)
    await again.getByTestId('invite-open').click()
    await expect(again.getByTestId('invite-error')).toContainText(
      'already used'
    )

    await openShare(page, url)
    await ownerPage.getByTestId('owner-share').click()
    await ownerPage.getByTestId('person-remove').click()
    await ownerPage.getByTestId('confirm-ok').click()
    await expect(ownerPage.getByTestId('person-row')).toHaveCount(0)
    await page.getByTestId('input-files').setInputFiles(textFile('late.txt'))
    await expect(page.getByTestId('no-access-page')).toBeVisible()
    await page.goto('/shared')
    await expect(page.getByTestId('shared-empty')).toBeVisible()

    const names = (await owner.share(code)).files.map((f) => f.path)
    expect(names.sort()).toEqual(['from-anna.txt', 'from-the-owner.txt'])

    await owner.deleteFolder((await owner.share(code)).manage!.folderId)
    await owner.deleteFolder(other.id)
  })

  test('view only, closed and open links', async ({
    owner,
    ownerPage,
    newContext,
    base
  }) => {
    const ben = uniqueEmail('ben')
    const name = `Closed folder ${Date.now()}`

    const folder = await owner.createFolder({
      name,
      expiry: { kind: 'never' },
      anyoneWithLink: false
    })

    await owner.uploadBytes(folder.code, 'cut.txt', Buffer.from('cut'))

    const stranger = await (await newContext()).newPage()
    await stranger.goto(`/anything-${folder.code}`)
    await stranger.waitForURL((u) => u.pathname === '/admin/login')
    await expect(stranger.locator('body')).not.toContainText(name)
    expect(stranger.url()).not.toContain('closed-folder')

    await ownerPage.goto('/admin')

    const row = ownerPage.getByTestId('folder-row').filter({ hasText: name })

    await expect(row.getByTestId('folder-open-link')).toHaveCount(0)
    await row.getByTestId('folder-share').click()

    const mail = await emailAfter(base, ben, () =>
      invite(ownerPage, ben, 'Ben', 'view')
    )

    const context = await newContext()
    const page = await context.newPage()
    await page.goto(mail.link)
    await page.getByTestId('invite-open').click()
    await expect(fileRow(page, 'cut.txt')).toBeVisible()
    await expect(page.getByTestId('input-files')).toHaveCount(0)
    await fileRow(page, 'cut.txt').getByTestId('file-details').click()
    await expect(fileRow(page, 'cut.txt')).toContainText('CRC-32')
    await expect(page.getByTestId('file-delete')).toHaveCount(0)

    const refused = await page.evaluate(
      async (path) =>
        (
          await fetch(path, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              clientPath: 'x.txt',
              size: 1,
              lastModified: 1
            })
          })
        ).status,
      `/api/s/${folder.code}/uploads`
    )

    expect(refused).toBe(403)

    await ownerPage.getByTestId('anyone-with-link').check()
    await expect(ownerPage.getByTestId('anyone-with-link')).toBeEnabled()

    /** Ben has signed in, can still be invited again, and keeps the open link when he is removed. */
    await ownerPage.reload()
    await row.getByTestId('folder-share').click()
    const benRow = ownerPage.getByTestId('person-row')
    await expect(benRow).not.toContainText('Invited')
    await benRow.getByTestId('person-resend').click()
    await expect(ownerPage.getByTestId('invite-sent')).toContainText(ben)
    await expect(benRow).toContainText('Invited')
    await benRow.getByTestId('person-remove').click()
    await expect(ownerPage.getByRole('alertdialog')).toContainText(
      'can still open the folder through its link'
    )
    await ownerPage.getByTestId('confirm-cancel').click()
    await ownerPage.getByTestId('share-done').click()
    await expect(row.getByTestId('folder-open-link')).toBeVisible()

    await openShare(stranger, folder.sharePath)
    await stranger.getByTestId('uploader-name').fill('Igor')
    await uploadText(stranger, 'from-the-link.txt')
    await expect(fileRow(stranger, 'from-the-link.txt')).toContainText('You')
    await openShare(ownerPage, folder.sharePath)
    await expect(fileRow(ownerPage, 'from-the-link.txt')).toContainText(
      'Someone with the link: “Igor” (not verified)'
    )

    await ownerPage.goto('/admin/settings')
    const feature = ownerPage.getByTestId('feature-anyoneWithLink')
    await feature.getByRole('checkbox').uncheck()
    await ownerPage.getByTestId('settings-save').click()
    await expect(ownerPage.getByText('Settings saved.')).toBeVisible()
    await stranger.goto(folder.sharePath)
    await stranger.waitForURL((u) => u.pathname === '/admin/login')
    await openShare(page, folder.sharePath)
    await ownerPage.goto('/admin')
    await expect(row).toBeVisible()
    await expect(row.getByTestId('folder-open-link')).toHaveCount(0)
    await openShare(ownerPage, folder.sharePath)
    await ownerPage.getByTestId('owner-share').click()
    await expect(ownerPage.getByTestId('anyone-with-link')).toBeDisabled()

    await owner.deleteFolder(folder.id)
  })

  test('a subfolder link leads back to the subfolder after signing in', async ({
    owner,
    ownerPage,
    newContext,
    base
  }) => {
    const folder = await owner.createFolder({
      name: `Subfolders ${Date.now()}`,
      expiry: { kind: 'never' },
      anyoneWithLink: false
    })

    const dir = 'Tag 1 & Ton/Übersicht'
    await owner.uploadBytes(folder.code, `${dir}/cut.txt`, Buffer.from('cut'))
    await owner.ok('POST', `/api/s/${folder.code}/dirs`, { path: 'Empty' })
    const link = `${folder.sharePath}?folder=${encodeURIComponent(dir)}`

    await openShare(ownerPage, folder.sharePath)
    await ownerPage.getByTestId('owner-share').click()

    const join = async (name: string, role: 'view' | 'upload') => {
      const email = uniqueEmail(name.toLowerCase())

      const mail = await emailAfter(base, email, () =>
        invite(ownerPage, email, name, role)
      )

      const first = await (await newContext()).newPage()
      await first.goto(mail.link)
      await first.getByTestId('invite-open').click()
      await expect(first.getByTestId('folder-title')).toBeVisible()

      /** Another browser, signed out. */
      const page = await (await newContext()).newPage()
      await page.goto(link)
      await page.waitForURL((u) => u.pathname === '/admin/login')
      await expect(page.locator('body')).not.toContainText(/Subfolders|Tag 1/)
      await page.getByTestId('login-email').fill(email)

      const signIn = await emailAfter(base, email, () =>
        page.getByTestId('login-send-link').click()
      )

      await page.goto(signIn.link)
      await page.getByTestId('link-sign-in').click()
      await expect(page.getByTestId('dir-bar')).toHaveAttribute(
        'data-path',
        dir
      )
      expect(new URL(page.url()).searchParams.get('folder')).toBe(dir)
      await expect(fileRow(page, `${dir}/cut.txt`)).toBeVisible()

      return page
    }

    const ben = await join('Ben', 'view')
    await expect(ben.getByTestId('dir-download')).toBeVisible()
    await ben.getByTestId('dir-crumb').first().click()
    await expect(ben.getByTestId('dir-bar')).toHaveCount(0)
    await expect(fileRow(ben, `${dir}/cut.txt`)).toContainText('Jade Films')

    for (const id of [
      'input-files',
      'dir-new',
      'dir-menu',
      'file-select',
      'folder-delete'
    ]) {
      await expect(ben.getByTestId(id)).toHaveCount(0)
    }

    await dirRow(ben, 'Empty').getByTestId('dir-open').click()
    await expect(ben.getByTestId('file-tree')).toContainText(
      'This folder is empty.'
    )

    const anna = await join('Anna', 'upload')
    await expect(anna.getByTestId('dir-bar-menu')).toHaveCount(0)
    await anna.getByTestId('input-files').setInputFiles(textFile('anna.txt'))
    await waitForUploads(anna, [`${dir}/anna.txt`])
    await expect(fileRow(anna, `${dir}/anna.txt`)).toContainText('Anna (you)')
    await anna.getByTestId('dir-new').click()
    await anna.getByTestId('dir-name').fill('Takes')
    await anna.getByTestId('dir-submit').click()
    await expect(dirRow(anna, `${dir}/Takes`)).toBeVisible()
    await expect(anna.getByTestId('dir-menu')).toHaveCount(0)

    await ben.goto(link)
    await expect(fileRow(ben, `${dir}/anna.txt`)).toContainText('Anna (guest)')

    await owner.deleteFolder(folder.id)
  })

  test('no email: a link to copy, which works once', async ({
    owner,
    ownerPage,
    newContext,
    base
  }) => {
    const cleo = uniqueEmail('cleo')

    const folder = await owner.createFolder({
      name: 'By hand',
      expiry: { kind: 'never' },
      anyoneWithLink: false
    })

    /** The dev server has email, so the answer of an instance without it is put together from the email. */
    await ownerPage.route('**/access', async (route) => {
      if (route.request().method() !== 'POST') {
        return route.continue()
      }

      let json = {}

      const { link } = await emailAfter(base, cleo, async () => {
        json = await (await route.fetch()).json()
      })

      const { pathname, hash } = new URL(link)

      await route.fulfill({
        json: { ...json, delivery: 'link', path: pathname + hash }
      })
    })

    await openShare(ownerPage, folder.sharePath)
    await ownerPage.getByTestId('owner-share').click()
    await invite(ownerPage, cleo, 'Cleo', 'upload')
    await expect(ownerPage.getByTestId('invite-link')).toContainText('once')
    const link = await ownerPage.getByTestId('invite-link-input').inputValue()
    await expect(ownerPage.getByTestId('invite-link-copy')).toBeVisible()

    const page = await (await newContext()).newPage()
    await page.goto(link)
    await page.getByTestId('invite-open').click()
    await expect(page.getByTestId('folder-title')).toHaveText('By hand')

    const second = await (await newContext()).newPage()
    await second.goto(link)
    await second.getByTestId('invite-open').click()
    await expect(second.getByTestId('invite-error')).toBeVisible()

    await owner.deleteFolder(folder.id)
  })
})
