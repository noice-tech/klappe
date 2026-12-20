/**
 * The team, as one story: the owner invites Jasmin, who works with every folder but finds neither the team
 * page nor the settings, becomes a second owner, and is removed while her page is open. A pending invite is
 * sent again and withdrawn, and a guest is invited to the team.
 */
import type { Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { emailAfter } from './helpers/dev'
import { REPO_ROOT } from './helpers/env'
import { expect, test } from './helpers/test'
import { fileRow, waitForUploads } from './helpers/ui'

const uniqueEmail = (name: string) =>
  `${name}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`

const personRow = (page: Page, email: string) =>
  page.locator(`[data-testid="team-person"][data-email="${email}"]`)

async function inviteToTeam(page: Page, email: string, name: string) {
  await page.getByTestId('invite-email').fill(email)
  await page.getByTestId('invite-name').fill(name)
  await page.getByTestId('invite-submit').click()
}

test('a team member joins, works, becomes an owner, and is removed', async ({
  owner,
  ownerPage,
  newContext,
  base
}) => {
  test.setTimeout(180_000)
  const jasmin = uniqueEmail('jasmin')
  const name = `Made by the owner ${Date.now()}`

  const folder = await owner.createFolder({
    name,
    expiry: { kind: 'days', days: 7 }
  })

  await ownerPage.goto('/admin/settings')
  await ownerPage.getByTestId('settings-team').click()
  await expect(personRow(ownerPage, jasmin)).toHaveCount(0)
  const own = ownerPage.getByTestId('team-members').getByText('You').first()
  await expect(own).toBeVisible()

  const mail = await emailAfter(base, jasmin, () =>
    inviteToTeam(ownerPage, jasmin, 'Jasmin')
  )

  await expect(ownerPage.getByTestId('invite-sent')).toContainText(jasmin)
  const row = personRow(ownerPage, jasmin)
  await expect(row).toContainText('Invited')
  await expect(row).toContainText('Team member')

  const context = await newContext()
  const page = await context.newPage()
  await page.goto(mail.link)
  await expect(page.locator('main')).toContainText('invited to the team')
  await page.getByTestId('invite-open').click()
  await page.waitForURL((u) => u.pathname === '/admin')

  const theirs = page.getByTestId('folder-row').filter({ hasText: name })
  await expect(theirs.getByTestId('folder-created-by')).toBeVisible()
  await expect(page.locator('#owner-nav')).not.toContainText('Settings')

  for (const path of ['/admin/settings', '/admin/settings/team']) {
    await page.goto(path)
    await page.waitForURL((u) => u.pathname === '/admin')
  }

  const statuses = await page.evaluate(() =>
    Promise.all(
      ['team', 'settings', 'storage-cost'].map(
        async (path) => (await fetch(`/api/admin/${path}`)).status
      )
    )
  )

  expect(statuses).toEqual([403, 403, 403])

  const hers = `Made by Jasmin ${Date.now()}`
  await page.getByTestId('new-folder-button').click()
  await page.getByTestId('new-folder-name').fill(hers)
  await page.getByTestId('new-folder-submit').click()
  await page.getByTestId('new-folder-share').click()
  await expect(page.getByTestId('anyone-with-link')).toBeEnabled()
  const guest = uniqueEmail('guest')

  await emailAfter(base, guest, () => inviteToTeam(page, guest, 'Gil'))
  await page.getByTestId('share-done').click()
  await page.goto(folder.sharePath)
  await expect(page.getByTestId('owner-bar')).toBeVisible()

  /** Emails about new files are off for her, unless she wants them for this folder. */
  await page.getByTestId('owner-menu').click()
  await page.getByTestId('folder-notifications').click()
  const choice = page.getByTestId('notifications-choice')
  await expect(choice.locator('option:checked')).toContainText('off')
  await page.keyboard.press('Escape')

  await page.getByTestId('input-files').setInputFiles({
    name: 'cut.mp4',
    mimeType: 'video/mp4',
    buffer: await readFile(
      path.join(REPO_ROOT, 'test', 'fixtures', 'video', 'h264.mp4')
    )
  })
  await waitForUploads(page, ['cut.mp4'])
  await fileRow(page, 'cut.mp4').getByTestId('file-watch').click()
  await expect(page.getByTestId('video-time')).toContainText('of 0:06')
  await page.getByTestId('comment-text').fill('First cut')
  await page.getByTestId('comment-submit').click()
  await expect(page.getByTestId('comment-author')).toHaveText('Jasmin (you)')

  /** The owner sees whose folder it is, and makes her an owner. */
  await ownerPage.goto('/admin')
  const herRow = ownerPage.getByTestId('folder-row').filter({ hasText: hers })
  await expect(herRow).toContainText('created by Jasmin')
  await ownerPage.goto('/admin/settings/team')
  await row.getByTestId('team-role').selectOption('owner')
  await expect(ownerPage.getByRole('alertdialog')).toContainText('Owner')
  await expect(row.getByTestId('team-role')).toHaveValue('member')
  await ownerPage.getByTestId('confirm-ok').click()
  await expect(row.getByTestId('team-role')).toHaveValue('owner')
  await page.goto('/admin/settings/team')
  await expect(page.getByTestId('team-members')).toContainText(jasmin)
  await page
    .getByTestId('team-members')
    .getByTestId('team-remove')
    .first()
    .click()
  await expect(page.getByRole('alertdialog')).toContainText('OWNER_PASSWORD')
  await page.getByTestId('confirm-cancel').click()

  /** The guest she invited is listed, and can be invited to the team. */
  const guestRow = personRow(ownerPage, guest)
  await ownerPage.reload()
  await guestRow.getByTestId('team-invite-guest').click()
  await expect(ownerPage.getByTestId('invite-email')).toHaveValue(guest)
  await emailAfter(base, guest, () =>
    ownerPage.getByTestId('invite-submit').click()
  )
  await expect(
    ownerPage.getByTestId('team-members').locator(guestRow)
  ).toContainText('Invited')
  await emailAfter(base, guest, () =>
    guestRow.getByTestId('team-resend').click()
  )
  await guestRow.getByTestId('team-remove').click()
  await ownerPage.getByTestId('confirm-ok').click()
  await expect(
    ownerPage.getByTestId('team-guests').locator(guestRow)
  ).toBeVisible()

  /** Demoted while the page is open: it notices with the next request. */
  await row.getByTestId('team-role').selectOption('member')
  await ownerPage.getByTestId('confirm-ok').click()
  await expect(row.getByTestId('team-role')).toHaveValue('member')
  await personRow(page, guest).getByTestId('team-remove').click()
  await page.getByTestId('confirm-ok').click()
  await page.waitForURL((u) => u.pathname === '/admin')
  await expect(page.locator('#owner-nav')).not.toContainText('Settings')

  await row.getByTestId('team-remove').click()
  await expect(ownerPage.getByRole('alertdialog')).toContainText(
    'Former team member'
  )
  await ownerPage.getByTestId('confirm-ok').click()
  await expect(row).toHaveCount(0)
  await page.reload()
  await page.waitForURL((u) => u.pathname === '/admin/login')
  await ownerPage.goto('/admin')
  await expect(herRow).toContainText('created by a former team member')
  await ownerPage.goto(folder.sharePath)
  await expect(ownerPage.locator('main')).toContainText('Former team member')
  await fileRow(ownerPage, 'cut.mp4').getByTestId('file-watch').click()
  await expect(ownerPage.getByTestId('comment-author')).toHaveText(
    'Former team member'
  )

  const { folders } = await owner.ok<{
    folders: { id: string; name: string }[]
  }>('GET', '/api/admin/folders')

  for (const f of folders.filter((x) => x.name === name || x.name === hers)) {
    await owner.deleteFolder(f.id)
  }
})
