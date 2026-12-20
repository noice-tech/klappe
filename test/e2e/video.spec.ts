/**
 * Watching videos, as one story: a guest plays a clip from the folder view and seeks, files the
 * browser cannot play offer the download, and playback ends when the file or the folder goes away.
 *
 * Fixtures (test patterns made with FFmpeg's testsrc2 and sine sources, no third-party footage):
 *   ffmpeg -f lavfi -i testsrc2=s=320x180:r=25:d=6 -f lavfi -i sine=f=440:d=6 -c:v libx264
 *     -profile:v main -pix_fmt yuv420p -crf 32 -g 25 -c:a aac -b:a 32k -map_metadata -1 h264.mp4
 *   ffmpeg -f lavfi -i testsrc2=s=320x180:r=25 -f lavfi -i sine=f=440:d=0.12 -frames:v 3
 *     -c:v prores_ks -profile:v 0 -c:a pcm_s16le -map_metadata -1 prores.mov
 */
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { REPO_ROOT, uniqueName } from './helpers/env'
import { expect, test } from './helpers/test'
import { fileRow, openShare } from './helpers/ui'

const fixture = async (name: string) =>
  new Uint8Array(
    await readFile(path.join(REPO_ROOT, 'test', 'fixtures', 'video', name))
  )

const currentTime = (page: Page) =>
  page.locator('video').evaluate((v: HTMLVideoElement) => v.currentTime)

async function watch(page: Page, file: string): Promise<void> {
  await fileRow(page, file).getByTestId('file-watch').click()
  await expect(page.getByTestId('video-dialog')).toBeVisible()
}

test('watch a video, seek, see what cannot play, lose access', async ({
  owner,
  guestApi,
  guestPage: page,
  browserName
}) => {
  const folder = await owner.createFolder({
    name: uniqueName('E2E Video'),
    expiry: { kind: 'days', days: 7 }
  })

  const mtime = Date.UTC(2026, 10, 20)
  const h264 = await fixture('h264.mp4')
  const prores = await fixture('prores.mov')

  const seed = (api: typeof owner, name: string, data: Uint8Array) =>
    api.uploadBytes(folder.code, name, data, mtime)

  await seed(owner, 'cut.mp4', h264)
  await seed(guestApi, 'cut.mov', h264)
  await seed(guestApi, 'card.mxf', prores)
  await seed(guestApi, 'prores.mov', prores)

  const requests: string[] = []
  page.on('request', (r) => {
    if (/\/files\/(?!.*\/comments$)/.test(r.url())) {
      requests.push(r.url())
    }
  })

  await openShare(page, folder.sharePath)

  for (const name of ['cut.mp4', 'cut.mov']) {
    await watch(page, name)
    await expect.poll(() => currentTime(page)).toBeGreaterThan(0.2)
    await expect(page.getByTestId('video-time')).toContainText('0:06')
    await expect(page.getByTestId('video-toggle')).toBeFocused()
    await page.keyboard.press('Space')
    await expect(page.getByTestId('video-toggle')).toHaveAccessibleName('Play')

    const bar = (await page.getByTestId('video-timeline').boundingBox())!
    await page.mouse.click(bar.x + bar.width / 2, bar.y + bar.height / 2)
    await expect.poll(() => currentTime(page)).toBeCloseTo(3, 1)
    await page.keyboard.press('ArrowLeft')
    await expect.poll(() => currentTime(page)).toBe(0)
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('video-dialog')).toHaveCount(0)
    await expect(fileRow(page, name).getByTestId('file-watch')).toBeFocused()
  }

  expect(requests.length).toBeGreaterThan(0)
  expect(requests.every((url) => url.endsWith('?preview=1'))).toBe(true)

  const problem = page.getByTestId('video-problem')
  const cut = '**/files/*?preview=1'
  let failures = 0

  const fail = (times: number) =>
    page.route(cut, (route) =>
      route.request().method() === 'GET' && failures++ < times
        ? route.fulfill({ status: 503 })
        : route.continue()
    )

  await fail(Infinity)
  await watch(page, 'cut.mp4')
  await expect(problem).toHaveAttribute('data-problem', 'failed')
  expect(failures).toBeGreaterThan(0)
  await page.unroute(cut)
  await page.getByTestId('video-retry').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('video-toggle')).toBeFocused()
  await expect.poll(() => currentTime(page)).toBeGreaterThan(0.2)
  await page.keyboard.press('Escape')

  await watch(page, 'card.mxf')
  await expect(problem).toHaveAttribute('data-problem', 'unsupported')
  const download = page.waitForEvent('download')
  await page.getByTestId('video-download').click()
  expect((await download).suggestedFilename()).toBe('card.mxf')
  await page.getByTestId('video-close').click()

  await watch(page, 'prores.mov')

  if (browserName === 'webkit') {
    await expect(page.getByTestId('video-time')).toContainText('of 0:00')
    await expect(problem).toHaveCount(0)
  } else {
    await expect(problem).toHaveText(
      'This file can’t be previewed. Download it instead.'
    )
    await expect(page.locator('video')).toHaveCount(0)
    await expect(page.getByTestId('video-download')).toBeVisible()
  }

  await page.getByTestId('video-close').click()

  const files = (await owner.share(folder.code)).files
  const idOf = (name: string) => files.find((f) => f.path === name)!.id

  await watch(page, 'cut.mov')
  await expect.poll(() => currentTime(page)).toBeGreaterThan(0.2)
  await page.getByTestId('video-toggle').click()
  await owner.ok('POST', `/api/s/${folder.code}/files/delete`, {
    ids: [idOf('cut.mov')]
  })
  await page.getByTestId('video-toggle').click()
  await expect(problem).toHaveAttribute('data-problem', 'gone')
  await expect(page.locator('video')).toHaveCount(0)
  await expect(page.getByTestId('video-close')).toBeFocused()
  await page.getByTestId('video-close').click()
  await expect(fileRow(page, 'cut.mov')).toHaveCount(0)

  /** The folder's own polling also notices the end of access, and may close the player before the test does. */
  await page.route('**/progress', (route) => route.abort())
  await page.clock.install()
  await watch(page, 'cut.mp4')
  await page.locator('video').evaluate((v: HTMLVideoElement) => (v.loop = true))
  await expect.poll(() => currentTime(page)).toBeGreaterThan(0.2)
  await owner.updateFolder(folder.id, {
    expiry: { kind: 'date', at: Date.now() + 1_000 }
  })
  await expect
    .poll(
      async () => (await guestApi.json('GET', `/api/s/${folder.code}`)).status
    )
    .toBe(404)

  const url = `/api/s/${folder.code}/files/${idOf('cut.mp4')}?preview=1`

  const refused = await guestApi.fetch(url, {
    headers: { range: 'bytes=0-99' }
  })

  expect(refused.status).toBe(404)
  await page.clock.runFor(31_000)
  await expect(problem).toHaveAttribute('data-problem', 'gone')
  await page.getByTestId('video-close').click()
  await expect(page.getByTestId('expired-page')).toBeVisible()

  await owner.deleteFolder(folder.id)
})
