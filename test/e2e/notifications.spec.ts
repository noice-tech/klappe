/**
 * Emails about new files, as one story: Anna uploads and the owner gets one email, the owner answers and Anna
 * gets one. Then every way to switch it off: for one folder, on the account page, with the link in the email
 * and for the whole instance. Last, an instance without email.
 */
import type { Page } from '@playwright/test'
import {
  emailAfter,
  runSql,
  sendNotifications,
  sentEmails
} from './helpers/dev'
import { ownerEmail } from './helpers/env'
import { expect, test } from './helpers/test'
import { openShare, waitForUploads } from './helpers/ui'

async function uploadTexts(page: Page, names: string[]): Promise<void> {
  await page.getByTestId('input-files').setInputFiles(
    names.map((name) => ({
      name,
      mimeType: 'text/plain',
      buffer: Buffer.from(`${name}\n`)
    }))
  )
  await waitForUploads(page, names)
}

async function choose(
  page: Page,
  menu: 'owner-menu' | 'guest-menu',
  choice: 'account' | 'on' | 'off'
): Promise<void> {
  await page.getByTestId(menu).click()
  await page.getByTestId('folder-notifications').click()
  await expect(page.getByTestId('notifications-choice')).toBeEnabled()
  await page.getByTestId('notifications-choice').selectOption(choice)
  await page.getByTestId('notifications-save').click()
  await expect(page.getByTestId('notifications-dialog')).toHaveCount(0)
}

test('emails about new files, and switching them off', async ({
  owner,
  ownerPage,
  newContext,
  base
}) => {
  const anna = `anna-${Date.now()}@example.com`
  const me = ownerEmail()
  const name = `Dailies ${Date.now()}`

  /** Other specs leave uploads behind that would be announced first. */
  await runSql(base, 'DELETE FROM notification_batches')
  await runSql(base, "UPDATE settings SET display_name = 'Jade Films'")

  const folder = await owner.createFolder({
    name,
    expiry: { kind: 'never' },
    anyoneWithLink: false
  })

  const count = async (address: string) =>
    (await sentEmails(base)).filter(
      (m) => m.to.includes(address) && m.subject.includes(name)
    ).length

  const invite = await emailAfter(base, anna, async () => {
    await owner.ok('POST', `/api/admin/folders/${folder.id}/access`, {
      email: anna,
      name: 'Anna',
      role: 'upload',
      locale: 'en'
    })
  })

  const page = await (await newContext()).newPage()
  await page.goto(invite.link)
  await page.getByTestId('invite-open').click()
  await expect(page.getByTestId('folder-title')).toHaveText(name)

  await uploadTexts(page, ['one.txt', 'two.txt', 'three.txt'])

  const forOwner = await emailAfter(base, me, () => sendNotifications(base))
  await sendNotifications(base, 30)
  expect(await count(me)).toBe(1)
  expect(forOwner.subject).toBe(`${name}: Anna uploaded 3 files`)

  for (const file of ['one.txt', 'two.txt', 'three.txt']) {
    expect(forOwner.text).toContain(file)
  }

  await openShare(ownerPage, forOwner.link)
  await expect(ownerPage.getByTestId('folder-title')).toHaveText(name)

  await uploadTexts(ownerPage, ['answer.txt'])
  const annaBefore = await count(anna)
  const forAnna = await emailAfter(base, anna, () => sendNotifications(base))
  expect(forAnna.subject).toBe(`${name}: Jade Films sent 1 file`)
  expect(await count(anna)).toBe(annaBefore + 1)
  expect(await count(me)).toBe(1)

  /** Opening the link in the email changes nothing, the button does, without signing in. */
  const unsubscribe = /https?:\S+\/unsubscribe#\S+/.exec(forAnna.text)![0]
  const stranger = await (await newContext()).newPage()
  await stranger.goto(unsubscribe)
  await expect(stranger.getByTestId('unsubscribe')).toBeVisible()
  await page.getByTestId('guest-menu').click()
  await page.getByTestId('folder-notifications').click()
  await expect(page.getByTestId('notifications-choice')).toHaveValue('account')
  await page.keyboard.press('Escape')
  await stranger.getByTestId('unsubscribe').click()
  await expect(stranger.getByTestId('unsubscribe-page')).toContainText('Done')
  await stranger.goto('/unsubscribe#token=wrong')
  await stranger.reload()
  await stranger.getByTestId('unsubscribe').click()
  await expect(stranger.getByRole('alert')).toContainText('doesn’t work')

  await page.getByTestId('guest-menu').click()
  await page.getByTestId('folder-notifications').click()
  await expect(page.getByTestId('notifications-choice')).toHaveValue('off')
  await page.keyboard.press('Escape')
  await uploadTexts(ownerPage, ['unheard.txt'])
  await sendNotifications(base)
  expect(await count(anna)).toBe(annaBefore + 1)

  /** Off for the account, then on for this folder only. */
  await page.goto('/account')
  const setting = page.getByTestId('account-notifications')
  await expect(setting).toBeChecked()
  await setting.uncheck()
  await expect(page.getByText('Notifications saved.')).toBeVisible()
  await page.reload()
  await expect(setting).not.toBeChecked()
  await openShare(page, folder.sharePath)
  await choose(page, 'guest-menu', 'account')
  await uploadTexts(ownerPage, ['still-unheard.txt'])
  await sendNotifications(base)
  expect(await count(anna)).toBe(annaBefore + 1)
  await choose(page, 'guest-menu', 'on')
  await uploadTexts(ownerPage, ['heard.txt'])
  await emailAfter(base, anna, () => sendNotifications(base))

  await choose(ownerPage, 'owner-menu', 'off')
  await uploadTexts(page, ['quiet.txt'])
  await sendNotifications(base)
  expect(await count(me)).toBe(1)

  /** The server has email here, so its answers for an instance without it are put together. */
  await ownerPage.route('**/notifications', async (route) => {
    const response = await route.fetch()
    await route.fulfill({
      json: { ...(await response.json()), unavailable: 'NO_EMAIL' }
    })
  })
  await ownerPage.route('**/api/admin/settings', async (route) => {
    const json = await (await route.fetch()).json()

    for (const feature of json.features) {
      if (feature.id === 'notifications') {
        feature.unavailableReason = 'EMAIL_FROM_MISSING'
      }
    }

    await route.fulfill({ json })
  })
  await ownerPage.goto('/account')
  await expect(ownerPage.getByTestId('account-notifications')).toBeDisabled()
  await expect(ownerPage.locator('main')).toContainText('isn’t set up to send')
  await openShare(ownerPage, folder.sharePath)
  await ownerPage.getByTestId('owner-menu').click()
  await ownerPage.getByTestId('folder-notifications').click()
  await expect(ownerPage.getByTestId('notifications-choice')).toBeDisabled()
  await expect(ownerPage.getByTestId('notifications-note')).toContainText(
    'isn’t set up to send'
  )
  await ownerPage.goto('/admin/settings')
  const feature = ownerPage.getByTestId('feature-notifications')
  await expect(feature).toContainText('Unavailable')
  await expect(feature.getByRole('checkbox')).toBeDisabled()

  await owner.deleteFolder(folder.id)
  await runSql(base, "UPDATE settings SET display_name = ''")
})
