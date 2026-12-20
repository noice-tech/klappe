/**
 * Uploads in progress, seen by somebody else who has the folder open: progress and speed without
 * reloading, the folder that exists only because of the upload, the change into a file, stalled and
 * abandoned uploads, no polling while the tab is hidden or nothing happens, and losing access. A reload of
 * the folder gets through while others keep uploading, and leaving the page ends its own uploads.
 */
import type { Page } from '@playwright/test'
import type { UploadProgressDto } from '../../src/shared/api'
import {
  MiB,
  UPLOAD_ACTIVE_MS,
  UPLOAD_STALLED_MS
} from '../../src/shared/constants'
import { runSql } from './helpers/dev'
import { uniqueName } from './helpers/env'
import { holdParts } from './helpers/net'
import { expect, test } from './helpers/test'
import {
  dirMenu,
  dirRow,
  fileRow,
  openShare,
  waitForUploads
} from './helpers/ui'

/** Shorter than this, two parts say nothing about the speed (src/web/lib/live-upload.ts). */
const MIN_SPEED_SPAN_MS = 10_000

const liveRow = (page: Page, path: string) =>
  page.locator(`[data-testid="live-row"][data-path="${path}"]`)

/** The next answer about uploads in progress in which `path` has this many bytes. */
const progressOf = (page: Page, path: string, doneBytes: number) =>
  page.waitForResponse(
    async (r) => {
      if (!r.url().endsWith('/progress') || !r.ok()) {
        return false
      }

      const { uploads } = (await r.json()) as UploadProgressDto

      return uploads.some((u) => u.path === path && u.doneBytes === doneBytes)
    },
    { timeout: 30_000 }
  )

async function setHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate((hidden) => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (hidden ? 'hidden' : 'visible')
    })
    document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
  }, hidden)
}

test('uploads in progress: watched by others until they are files, stalled or gone', async ({
  owner,
  guestApi,
  ownerPage,
  guestPage,
  base
}, testInfo) => {
  test.setTimeout(240_000)

  const folder = await owner.createFolder({
    name: uniqueName('E2E live'),
    expiry: { kind: 'days', days: 7 }
  })

  const url = new URL(folder.sharePath, base).toString()

  const sql = (set: string) =>
    runSql(base, `UPDATE uploads SET ${set} WHERE folder_id = '${folder.id}'`)

  const shot = async (name: string) => {
    for (const [size, width] of [
      ['desktop', 1280],
      ['phone', 390]
    ] as const) {
      await guestPage.setViewportSize({ width, height: 900 })
      await guestPage.screenshot({
        path: testInfo.outputPath(`${name}-${size}.png`),
        fullPage: true
      })
    }

    await guestPage.setViewportSize({ width: 1280, height: 900 })
  }

  const watched: number[] = []
  guestPage.on('request', (r) => {
    if (r.url().endsWith('/progress')) {
      watched.push(Date.now())
    }
  })

  /** The owner uploads into a folder that exists only once its first file has arrived. */
  let allowed = 1
  const held = await holdParts(ownerPage.context(), (n) => n <= allowed)
  await openShare(ownerPage, url)
  await ownerPage.evaluate((size) => {
    const file = new File([new Uint8Array(size)], 'Clip.mov')

    Object.defineProperty(file, 'webkitRelativePath', {
      value: 'Rushes/Clip.mov'
    })

    const input = document.querySelector<HTMLInputElement>(
      '[data-testid="input-files"]'
    )!

    Object.defineProperty(input, 'files', { value: [file] })
    input.dispatchEvent(new Event('change', { bubbles: true }))
  }, 40 * MiB)

  await openShare(guestPage, url)
  const clip = liveRow(guestPage, 'Rushes/Clip.mov')
  await expect(clip).toContainText('16.8 MB of 41.9 MB')
  await expect(clip).toContainText('is uploading…')
  await expect(dirRow(guestPage, 'Rushes')).toContainText('1 uploading')
  await expect(guestPage.getByTestId('live-status')).toHaveText(
    'Files are being uploaded to this folder.'
  )
  await expect(guestPage.getByTestId('attention-banner')).toHaveCount(0)
  await expect(ownerPage.getByTestId('live-row')).toHaveCount(0)
  await expect(ownerPage.getByTestId('attention-banner')).toHaveCount(0)
  await shot('running')

  /** A hidden tab asks nothing, and looks at once when it is visible again. Long enough for a speed. */
  await setHidden(guestPage, true)
  const before = watched.length
  await guestPage.waitForTimeout(MIN_SPEED_SPAN_MS)
  expect(watched.length).toBe(before)
  allowed = 2
  const second = held.findIndex((r) => r.request().url().endsWith('/2'))
  await held.splice(second, 1)[0]!.continue()
  await expect
    .poll(async () => (await owner.share(folder.code)).incompleteUploads[0])
    .toMatchObject({ doneBytes: 32 * MiB })
  await setHidden(guestPage, false)
  await expect(clip).toContainText('33.6 MB of 41.9 MB', { timeout: 3_000 })
  await expect(clip).toContainText('MB/s')

  /** The moment it becomes a file, it is never missing and never there twice. */
  await guestPage.evaluate(() => {
    const seen = new Set<number>()
    Object.assign(window, { seen })
    const path = '[data-path="Rushes/Clip.mov"]'

    const look = () => {
      seen.add(
        document.querySelectorAll(
          `[data-testid="live-row"]${path}, [data-testid="file-row"]${path}`
        ).length
      )
      requestAnimationFrame(look)
    }

    look()
  })
  allowed = 3
  await held.pop()!.continue()
  await waitForUploads(ownerPage, ['Rushes/Clip.mov'])
  await expect(fileRow(guestPage, 'Rushes/Clip.mov')).toBeVisible()
  await expect(guestPage.getByTestId('live-row')).toHaveCount(0)
  expect(
    await guestPage.evaluate(() => [
      ...(window as unknown as { seen: Set<number> }).seen
    ])
  ).toEqual([1])

  /** The owner leaves during an upload and comes back: it is theirs to select again, not one that runs elsewhere. */
  await ownerPage.reload()
  await expect(fileRow(ownerPage, 'Rushes/Clip.mov')).toBeVisible()
  allowed = 1
  const firstPart = progressOf(ownerPage, 'Again.mov', 16 * MiB)
  await ownerPage.getByTestId('input-files').setInputFiles({
    name: 'Again.mov',
    mimeType: 'video/quicktime',
    buffer: Buffer.alloc(40 * MiB)
  })
  await firstPart
  const secondPart = progressOf(ownerPage, 'Again.mov', 32 * MiB)
  allowed = 2
  const next = () => held.findIndex((r) => r.request().url().endsWith('/2'))
  await expect.poll(next).toBeGreaterThanOrEqual(0)
  await held.splice(next(), 1)[0]!.continue()
  await secondPart
  ownerPage.once('dialog', (d) => void d.accept())
  await ownerPage.getByRole('banner').getByRole('link').first().click()
  await ownerPage.waitForURL((u) => u.pathname === '/admin')
  await ownerPage.goBack()
  await expect(ownerPage.getByTestId('attention-item')).toHaveCount(1)
  await expect(ownerPage.getByTestId('live-row')).toHaveCount(0)
  await ownerPage.getByTestId('attention-cancel').click()
  await expect(ownerPage.getByTestId('attention-item')).toHaveCount(0)

  /**
   * The owner renames a folder at the moment somebody else's upload finishes. The answer about uploads is
   * there before the slower reload, which still shows the new name and a file that was never seen uploading.
   */
  const take = new Uint8Array(20 * MiB)
  await guestApi.uploadBytesPartially(
    folder.code,
    'Take.mov',
    take,
    1,
    (n) => n === 1
  )
  await expect(liveRow(ownerPage, 'Take.mov')).toBeVisible()
  const view = (u: URL) => u.pathname === `/api/s/${folder.code}`
  await ownerPage.route(view, async (route) => {
    const response = await route.fetch()
    await new Promise((done) => setTimeout(done, 1_000))
    await route.fulfill({ response })
  })
  await ownerPage.route('**/dirs/move', async (route) => {
    await guestApi.uploadBytes(folder.code, 'Take.mov', take, 1)
    await guestApi.uploadBytes(folder.code, 'Note.txt', new Uint8Array(5), 1)
    await route.continue()
  })
  /** Files count as arriving for some seconds after the last one. */
  await runSql(
    base,
    `UPDATE files SET created_at = created_at - 60000 WHERE folder_id = '${folder.id}'`
  )
  await dirMenu(ownerPage, 'Rushes', 'dir-rename')
  await ownerPage.getByTestId('dir-name').fill('Footage')
  await ownerPage.getByTestId('dir-submit').click()
  await expect(dirRow(ownerPage, 'Footage')).toBeVisible({ timeout: 10_000 })
  await expect(fileRow(ownerPage, 'Note.txt')).toBeVisible({ timeout: 10_000 })
  await expect(fileRow(ownerPage, 'Take.mov')).toBeVisible()
  await expect(ownerPage.getByTestId('live-row')).toHaveCount(0)
  await ownerPage.unrouteAll({ behavior: 'wait' })
  await dirMenu(ownerPage, 'Footage', 'dir-rename')
  await ownerPage.getByTestId('dir-name').fill('Rushes')
  await ownerPage.getByTestId('dir-submit').click()
  await expect(dirRow(ownerPage, 'Rushes')).toBeVisible()
  await guestPage.reload()
  await expect(fileRow(guestPage, 'Rushes/Clip.mov')).toBeVisible()

  /** An upload without progress: stalled for everybody, the box for the team only after an hour. */
  await guestApi.uploadBytesPartially(
    folder.code,
    'Sound.wav',
    new Uint8Array(20 * MiB),
    1,
    (n) => n === 1
  )
  const sound = liveRow(guestPage, 'Sound.wav')
  await expect(sound).toHaveAttribute('data-stalled', 'false')
  await sql(`updated_at = updated_at - ${UPLOAD_STALLED_MS}`)
  await expect(sound).toContainText('Stalled, last progress')
  await expect(sound.getByTestId('live-discard')).toBeVisible()
  await shot('stalled')
  await guestPage.getByRole('button', { name: 'Deutsch' }).click()
  await shot('stalled-de')
  await guestPage.getByRole('button', { name: 'English' }).click()

  await ownerPage.reload()
  await expect(liveRow(ownerPage, 'Sound.wav')).toBeVisible()
  await expect(ownerPage.getByTestId('attention-banner')).toHaveCount(0)
  await sql(`updated_at = updated_at - ${UPLOAD_ACTIVE_MS}`)
  await ownerPage.reload()
  await expect(ownerPage.getByTestId('attention-item')).toHaveCount(1)
  await expect(ownerPage.getByTestId('live-row')).toHaveCount(0)

  /** Abandoned: gone once the cleanup removed it. */
  await runSql(base, `DELETE FROM uploads WHERE folder_id = '${folder.id}'`)
  await setHidden(guestPage, true)
  await setHidden(guestPage, false)
  await expect(guestPage.getByTestId('live-row')).toHaveCount(0)

  /** The one that stalls now is discarded on this page. */
  await guestApi.initUpload(folder.code, {
    clientPath: 'Wrong.mov',
    size: 5,
    lastModified: 1
  })
  await sql(`updated_at = updated_at - ${UPLOAD_STALLED_MS}`)
  await setHidden(guestPage, true)
  await setHidden(guestPage, false)
  await liveRow(guestPage, 'Wrong.mov').getByTestId('live-discard').click()
  await shot('discard')
  await guestPage.getByTestId('confirm-ok').click()
  await expect(guestPage.getByTestId('live-row')).toHaveCount(0)
  await expect
    .poll(async () => (await owner.share(folder.code)).incompleteUploads)
    .toEqual([])

  /** Nothing in progress and nothing new for a while: the page stops asking. */
  await runSql(
    base,
    `UPDATE files SET created_at = created_at - ${UPLOAD_STALLED_MS} WHERE folder_id = '${folder.id}'`
  )
  await guestPage.reload()
  await expect(fileRow(guestPage, 'Rushes/Clip.mov')).toBeVisible()
  await expect.poll(() => Date.now() - watched.at(-1)!).toBeGreaterThan(7_000)

  /** Somebody who loses access while watching is sent away, and their page stops asking too. */
  await guestApi.initUpload(folder.code, {
    clientPath: 'Last.mov',
    size: 5,
    lastModified: 1
  })
  await setHidden(guestPage, true)
  await setHidden(guestPage, false)
  await expect(liveRow(guestPage, 'Last.mov')).toBeVisible()
  await owner.updateFolder(folder.id, { anyoneWithLink: false })
  await expect(guestPage).toHaveURL(/\/admin\/login/)
  await expect(guestPage.getByTestId('live-row')).toHaveCount(0)
  await expect.poll(() => Date.now() - watched.at(-1)!).toBeGreaterThan(7_000)
})
