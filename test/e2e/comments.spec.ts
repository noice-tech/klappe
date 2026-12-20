/**
 * Comments on a video, as one story: the owner writes one at the moment on screen, a guest who may only view
 * jumps to it and adds her own, somebody with the link only reads, and the owner deletes a guest's comment.
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { emailAfter } from './helpers/dev'
import { REPO_ROOT, uniqueName } from './helpers/env'
import { expect, test } from './helpers/test'
import { fileRow, openShare } from './helpers/ui'

const fixture = async (name: string) =>
  new Uint8Array(
    await readFile(path.join(REPO_ROOT, 'test', 'fixtures', 'video', name))
  )

const video = (page: Page) =>
  page.locator('video').evaluate((v: HTMLVideoElement) => ({
    time: v.currentTime,
    paused: v.paused
  }))

async function watch(page: Page, file: string): Promise<void> {
  await fileRow(page, file).getByTestId('file-watch').click()
  await expect(page.getByTestId('video-time')).toContainText('of 0:06')
}

async function seekToMiddle(page: Page): Promise<void> {
  const bar = (await page.getByTestId('video-timeline').boundingBox())!
  await page.mouse.click(bar.x + bar.width / 2, bar.y + bar.height / 2)
}

test('comment on a video, jump to comments, read them with the link', async ({
  owner,
  ownerPage,
  guestPage: stranger,
  newContext,
  base,
  browserName
}) => {
  const folder = await owner.createFolder({
    name: uniqueName('E2E Comments'),
    expiry: { kind: 'days', days: 7 }
  })

  await owner.uploadBytes(folder.code, 'cut.mp4', await fixture('h264.mp4'))

  const raw = await owner.uploadBytes(
    folder.code,
    'raw.mov',
    await fixture('prores.mov')
  )

  await owner.ok(
    'POST',
    `/api/s/${folder.code}/files/${raw.file.id}/comments`,
    {
      timecodeMs: 3_723_000,
      body: 'Use this take'
    }
  )

  /** The owner: the box stops the video, keeps its moment, and its keys do not reach the player. */
  await openShare(ownerPage, folder.sharePath)
  await watch(ownerPage, 'cut.mp4')
  const text = ownerPage.getByTestId('comment-text')
  await expect(ownerPage.getByTestId('comments-empty')).toBeVisible()
  await seekToMiddle(ownerPage)
  await text.click()
  await expect.poll(() => video(ownerPage)).toMatchObject({ paused: true })
  const { time } = await video(ownerPage)
  expect(time).toBeGreaterThan(2.9)
  await text.pressSequentially('The colour jumps <b>here</b>')
  await text.press('Enter')
  await text.pressSequentially('twice')
  await text.press('ArrowLeft')
  expect(await video(ownerPage)).toEqual({ time, paused: true })

  await ownerPage.getByTestId('video-timeline').focus()
  await ownerPage.keyboard.press('ArrowLeft')
  await expect(ownerPage.getByTestId('comment-use-time')).toBeVisible()
  await expect(ownerPage.getByTestId('comment-time')).toContainText('at 0:03')
  await ownerPage.keyboard.press('Escape')
  await expect(text).toHaveValue('The colour jumps <b>here</b>\ntwice')
  await text.press('Control+Enter')
  await expect(text).toHaveValue('')
  await expect(ownerPage.getByTestId('comment')).toHaveCount(1)

  await ownerPage.reload()
  await expect(
    fileRow(ownerPage, 'cut.mp4').getByTestId('file-comments')
  ).toHaveText('1 comment')
  await watch(ownerPage, 'cut.mp4')
  await expect(ownerPage.getByTestId('comment-body')).toHaveText(
    'The colour jumps <b>here</b>\ntwice'
  )

  /** Anna may only view the folder. */
  const email = `anna-${Date.now()}-${browserName}@example.com`

  const mail = await emailAfter(base, email, () =>
    owner.ok('POST', `/api/admin/folders/${folder.id}/access`, {
      email,
      name: 'Anna',
      role: 'view'
    })
  )

  const anna = await (await newContext()).newPage()
  await anna.goto(mail.link)
  await anna.getByTestId('invite-open').click()
  await watch(anna, 'cut.mp4')

  const jumped = async (page: Page) => {
    await expect
      .poll(async () => {
        const now = await video(page)

        return now.paused && Math.abs(now.time - time) < 0.01
      })
      .toBe(true)
  }

  await anna.getByTestId('comment-jump').focus()
  await anna.keyboard.press('Enter')
  await jumped(anna)
  await anna.getByTestId('video-timeline').focus()
  await anna.keyboard.press('ArrowLeft')
  await expect.poll(async () => (await video(anna)).time).toBe(0)
  await anna.getByTestId('comment-marker').click()
  await jumped(anna)
  await anna.getByTestId('video-timeline').focus()
  await anna.keyboard.press('ArrowLeft')
  await expect(anna.getByTestId('comment-time')).toHaveText('at 0:00')
  await anna.getByTestId('comment-text').fill('Great start')
  await anna.getByTestId('comment-submit').click()

  const mine = anna.getByTestId('comment').first()
  await expect(mine).toContainText('Anna (you)')
  await expect(anna.getByTestId('comment-marker')).toHaveCount(2)
  await expect(anna.getByTestId('comment-edit')).toHaveCount(1)
  await expect(anna.getByTestId('comment-delete')).toHaveCount(1)
  await mine.getByTestId('comment-edit').click()
  await expect(mine.getByTestId('comment-edit-text')).toBeFocused()
  await mine.getByTestId('comment-edit-text').fill('Great opening')
  await mine.getByTestId('comment-save').click()
  await expect(mine.getByTestId('comment-body')).toHaveText('Great opening')
  await expect(mine).toContainText('edited')
  await expect(mine.getByTestId('comment-edit')).toBeFocused()

  /** Somebody with the link reads and jumps. */
  await openShare(stranger, folder.sharePath)
  await watch(stranger, 'cut.mp4')
  await expect(stranger.getByTestId('comment')).toHaveCount(2)
  await expect(stranger.getByTestId('comment').first()).toContainText('A guest')
  await expect(stranger.getByTestId('comments-read-only')).toBeVisible()
  await stranger.getByTestId('comment-jump').last().click()
  await jumped(stranger)

  for (const id of ['comment-form', 'comment-edit', 'comment-delete']) {
    await expect(stranger.getByTestId(id)).toHaveCount(0)
  }

  const cut = (await owner.share(folder.code)).files.find(
    (f) => f.path === 'cut.mp4'
  )!

  const refused = await owner
    .asGuest()
    .json('POST', `/api/s/${folder.code}/files/${cut.id}/comments`, {
      timecodeMs: 0,
      body: 'x'
    })

  expect(refused.status).toBe(403)

  /** Opening the video again loads what others wrote. The owner deletes it but cannot edit it. */
  await ownerPage.getByTestId('video-close').click()
  await watch(ownerPage, 'cut.mp4')
  const annas = ownerPage.getByTestId('comment').first()
  await expect(annas).toContainText('Anna (guest)')
  await expect(annas.getByTestId('comment-edit')).toHaveCount(0)
  await annas.getByTestId('comment-delete').click()
  await ownerPage.getByTestId('confirm-ok').click()
  await expect(ownerPage.getByTestId('comment')).toHaveCount(1)
  await ownerPage.keyboard.press('Escape')
  await expect(ownerPage.getByTestId('video-dialog')).toHaveCount(0)
  await expect(
    fileRow(ownerPage, 'cut.mp4').getByTestId('file-comments')
  ).toHaveText('1 comment')

  /** On a phone, no marker covers another: comments too close together share one. */
  for (const timecodeMs of [4_000, 4_130, 4_260]) {
    await owner.ok('POST', `/api/s/${folder.code}/files/${cut.id}/comments`, {
      timecodeMs,
      body: 'Flicker'
    })
  }

  await stranger.setViewportSize({ width: 390, height: 844 })
  await openShare(stranger, folder.sharePath)
  await watch(stranger, 'cut.mp4')
  await expect(stranger.getByTestId('comment')).toHaveCount(4)
  const markers = stranger.getByTestId('comment-marker')
  await expect(markers).toHaveCount(2)

  const [left, right] = await markers.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect)
  )

  expect(left!.right).toBeLessThanOrEqual(right!.left)
  await markers.last().click()
  await expect.poll(async () => (await video(stranger)).time).toBeCloseTo(4, 1)

  /** A video this browser cannot play still shows its comments. */
  await fileRow(ownerPage, 'raw.mov').getByTestId('file-watch').click()
  await expect(ownerPage.getByTestId('comment')).toContainText('1:02:03')

  if (browserName !== 'webkit') {
    await expect(ownerPage.getByTestId('video-problem')).toBeVisible()
    await expect(ownerPage.getByTestId('comment-jump')).toHaveCount(0)
    await expect(ownerPage.getByTestId('comment-form')).toHaveCount(0)
  }

  await owner.deleteFolder(folder.id)
})
