/**
 * Folders inside a transfer folder, as one story: the owner creates, renames and moves folders and moves
 * files (menu, dialog, checkboxes, drag and drop); a guest opens a subfolder, uploads into it and downloads
 * it as a ZIP; a rename is refused while files arrive; resuming works after a rename.
 */
import path from 'node:path'
import type { Page } from '@playwright/test'
import { MiB, UPLOAD_ACTIVE_MS } from '../../src/shared/constants'
import { runSql } from './helpers/dev'
import { uniqueName } from './helpers/env'
import {
  installOpfsDirectoryPicker,
  removeDirectoryPicker
} from './helpers/opfs'
import { seedFile } from './helpers/seed'
import { expect, test } from './helpers/test'
import {
  chooseFiles,
  collectZipDownloads,
  dirMenu,
  dirRow,
  expandFileTree,
  expectFileTree,
  fileRow,
  openShare,
  waitForUploads
} from './helpers/ui'
import { readZip } from './helpers/zip'
import { readFileSync } from 'node:fs'

async function submitName(page: Page, name: string): Promise<void> {
  await page.getByTestId('dir-name').fill(name)
  await page.getByTestId('dir-submit').click()
}

async function newDir(page: Page, name: string): Promise<void> {
  await page.getByTestId('dir-new').click()
  await submitName(page, name)
  await expect(page.getByTestId('dir-dialog')).toHaveCount(0)
}

async function dirPaths(page: Page): Promise<string[]> {
  await expandFileTree(page)

  return page
    .getByTestId('tree-folder')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-path')!))
}

test('folders: created, renamed and moved by the owner, filled and downloaded by a guest', async ({
  ownerPage,
  newContext,
  owner,
  guestApi,
  base,
  fx,
  browserName
}, testInfo) => {
  test.setTimeout(240_000)

  const folder = await owner.createFolder({
    name: uniqueName('E2E folders'),
    expiry: { kind: 'days', days: 7 }
  })

  const url = new URL(folder.sharePath, base).toString()
  const [f1, f2] = fx.files('many')
  await seedFile(guestApi, folder.code, fx, f1!, 'one.mov')
  await seedFile(guestApi, folder.code, fx, f2!, 'two.mov')

  await openShare(ownerPage, url)
  await newDir(ownerPage, 'Rushes')
  await newDir(ownerPage, 'Sound')
  await ownerPage.getByTestId('dir-new').click()
  await submitName(ownerPage, 'rushes')
  await expect(ownerPage.getByTestId('dir-dialog')).toContainText(
    'already a file or folder'
  )
  await submitName(ownerPage, 'a/b')
  await expect(ownerPage.getByTestId('dir-dialog')).toContainText(
    'can’t be used'
  )
  await ownerPage.keyboard.press('Escape')

  await dirRow(ownerPage, 'Rushes').getByTestId('dir-open').click()
  await expect(ownerPage).toHaveURL(`${url}?folder=Rushes`)
  await expect(ownerPage.locator('#dir-title')).toBeFocused()
  await newDir(ownerPage, 'Day 1')
  await expect(dirRow(ownerPage, 'Rushes/Day 1')).toBeVisible()
  await ownerPage.goBack()
  await expect(ownerPage.getByTestId('dir-bar')).toHaveCount(0)

  await dirMenu(ownerPage, 'Rushes', 'dir-rename')
  await submitName(ownerPage, 'RUSHES')
  await expect(dirRow(ownerPage, 'RUSHES')).toBeVisible()
  await dirMenu(ownerPage, 'Sound', 'dir-move')
  await ownerPage.getByTestId('dir-target').selectOption('RUSHES')
  await ownerPage.getByTestId('dir-submit').click()
  await expect(dirRow(ownerPage, 'RUSHES/Sound')).toBeVisible()

  const row = fileRow(ownerPage, 'one.mov')
  await row.getByTestId('file-select').check()
  await ownerPage.getByTestId('selection-move').click()
  await ownerPage.getByTestId('dir-target').selectOption('RUSHES/Sound')
  await ownerPage.getByTestId('dir-submit').click()
  await expect(ownerPage.getByTestId('selection-bar')).toHaveCount(0)
  await expectFileTree(ownerPage, ['RUSHES/Sound/one.mov', 'two.mov'])

  await fileRow(ownerPage, 'two.mov').dragTo(
    dirRow(ownerPage, 'RUSHES').getByTestId('dir-open').first()
  )
  await expectFileTree(ownerPage, ['RUSHES/Sound/one.mov', 'RUSHES/two.mov'])

  /** A ticked file that is deleted leaves the selection. */
  const extra = await seedFile(guestApi, folder.code, fx, f1!, 'extra.mov')
  await ownerPage.reload()
  await fileRow(ownerPage, extra.path).getByTestId('file-select').check()
  await expect(ownerPage.getByTestId('selection-bar')).toBeVisible()
  await fileRow(ownerPage, extra.path).getByTestId('file-details').click()
  await ownerPage.getByTestId('file-delete').click()
  await ownerPage.getByTestId('confirm-ok').click()
  await expect(ownerPage.getByTestId('selection-bar')).toHaveCount(0)
  await ownerPage.reload()
  await expectFileTree(ownerPage, ['RUSHES/Sound/one.mov', 'RUSHES/two.mov'])
  expect(await dirPaths(ownerPage)).toEqual([
    'RUSHES',
    'RUSHES/Day 1',
    'RUSHES/Sound'
  ])
  await ownerPage.screenshot({ path: testInfo.outputPath('owner.png') })

  const ctx = await newContext()

  if (browserName === 'chromium') {
    await removeDirectoryPicker(ctx)
  }

  const guest = await ctx.newPage()
  await openShare(guest, `${url}?folder=rushes`)
  await expect(guest.getByTestId('dir-bar')).toHaveAttribute(
    'data-path',
    'RUSHES'
  )
  await expect(guest.getByTestId('dir-menu')).toHaveCount(0)
  await expect(guest.getByTestId('file-select')).toHaveCount(0)
  await newDir(guest, 'Extra')
  const clip = fx.one('export')
  await chooseFiles(guest, [fx.abs(clip)])
  const uploaded = `RUSHES/${path.basename(clip.uploadPath)}`
  await waitForUploads(guest, [uploaded])
  await guest.reload()
  await expectFileTree(guest, [
    'RUSHES/Sound/one.mov',
    'RUSHES/two.mov',
    uploaded
  ])

  const [zip] = await collectZipDownloads(
    guest,
    guest.getByTestId('dir-download')
  )

  expect(zip!.suggestedFilename()).toBe('RUSHES.zip')
  const zipFile = testInfo.outputPath('rushes.zip')
  await zip!.saveAs(zipFile)
  expect(
    readZip(readFileSync(zipFile))
      .entries.map((e) => e.name)
      .sort()
  ).toEqual(
    [
      'RUSHES/Day 1/',
      'RUSHES/Extra/',
      'RUSHES/Sound/one.mov',
      'RUSHES/two.mov',
      uploaded
    ].sort()
  )

  const started = await guestApi.initUpload(folder.code, {
    clientPath: 'RUSHES/big.mov',
    size: 20 * MiB,
    lastModified: 1
  })

  await openShare(ownerPage, `${url}?folder=RUSHES`)
  await ownerPage.getByTestId('dir-bar-menu').click()
  await ownerPage.getByTestId('dir-rename').click()
  await submitName(ownerPage, 'Material')
  await expect(ownerPage.getByTestId('dir-dialog')).toContainText(
    'Files are being uploaded into this folder'
  )
  await guestApi.abortUpload(
    folder.code,
    started.action === 'upload' ? started.upload.id : ''
  )

  /** Files count as arriving for some seconds after the last one. */
  await expect(async () => {
    await ownerPage.getByTestId('dir-submit').click({ timeout: 1000 })
    await expect(ownerPage).toHaveURL(`${url}?folder=Material`, {
      timeout: 2000
    })
  }).toPass({ timeout: 40_000 })
  await expect(ownerPage.getByTestId('dir-gone')).toHaveCount(0)

  /** Files still waiting in this page block it too, before the server has heard of them. */
  let announce = () => {}

  const announced = new Promise<void>((resolve) => {
    announce = resolve
  })

  await ownerPage.route('**/uploads', async (route) => {
    await announced
    await route.continue()
  })
  await chooseFiles(ownerPage, [fx.abs(f1!), fx.abs(f2!)])
  await expect(ownerPage.getByTestId('upload-row')).toHaveCount(2)
  await ownerPage.getByTestId('dir-bar-menu').click()
  await ownerPage.getByTestId('dir-rename').click()
  await submitName(ownerPage, 'Split')
  await expect(ownerPage.getByTestId('dir-dialog')).toContainText(
    'Files are being uploaded into this folder'
  )
  await ownerPage.keyboard.press('Escape')
  await ownerPage.getByTestId('dir-bar-menu').click()
  await ownerPage.getByTestId('folder-delete').click()
  await ownerPage.getByTestId('confirm-ok').click()
  await expect(ownerPage.getByRole('alertdialog')).toContainText(
    'Files are being uploaded into this folder'
  )
  await ownerPage.getByTestId('confirm-cancel').click()
  announce()
  await waitForUploads(
    ownerPage,
    [f1!, f2!].map((f) => `Material/${path.basename(f.uploadPath)}`)
  )

  await guest.reload()
  await expect(guest.getByTestId('dir-gone')).toContainText('rushes')

  await ownerPage.getByTestId('dir-bar-menu').click()
  await ownerPage.getByTestId('folder-delete').click()
  await ownerPage.getByTestId('confirm-ok').click()
  await expect(ownerPage).toHaveURL(url)
  await expectFileTree(ownerPage, [])
  expect(await owner.share(folder.code)).toMatchObject({ files: [], dirs: [] })
})

test('folders: a selection continues where it was left, and empty ones are saved to disk', async ({
  newContext,
  owner,
  guestApi,
  base,
  fx,
  browserName
}) => {
  const folder = await owner.createFolder({
    name: uniqueName('E2E resume'),
    expiry: { kind: 'days', days: 7 }
  })

  const clip = fx.one('export')
  const name = path.basename(clip.uploadPath)
  await owner.ok('POST', `/api/s/${folder.code}/dirs`, { path: 'A/B' })
  await owner.ok('POST', `/api/s/${folder.code}/dirs`, { path: 'A/Empty' })
  await guestApi.initUpload(folder.code, {
    clientPath: `A/B/${name}`,
    size: clip.size,
    lastModified: clip.mtimeMs
  })
  await runSql(
    base,
    `UPDATE uploads SET updated_at = updated_at - ${UPLOAD_ACTIVE_MS} WHERE folder_id = '${folder.id}'`
  )

  const ctx = await newContext()

  if (browserName === 'chromium') {
    await installOpfsDirectoryPicker(ctx)
  }

  const page = await ctx.newPage()
  await openShare(page, new URL(folder.sharePath, base).toString())
  await expect(page.getByTestId('attention-banner')).toContainText(name)
  const [other] = fx.files('many')
  const otherName = path.basename(other!.uploadPath)
  await chooseFiles(page, [fx.abs(clip), fx.abs(other!)])
  await waitForUploads(page, [`A/B/${name}`, otherName])
  await expect(page.getByTestId('attention-banner')).toHaveCount(0)

  if (browserName !== 'chromium') {
    return
  }

  await page.getByTestId('download-all').click()
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const names: string[] = []

        const walk = async (dir: FileSystemDirectoryHandle, at: string) => {
          for await (const h of (
            dir as unknown as { values(): AsyncIterable<FileSystemHandle> }
          ).values()) {
            names.push(`${at}${h.name}`)

            if (h.kind === 'directory') {
              await walk(h as FileSystemDirectoryHandle, `${at}${h.name}/`)
            }
          }
        }

        await walk(await navigator.storage.getDirectory(), '')

        return names
          .filter((n) => /\/A\//.test(n))
          .map((n) => n.split('/A/')[1])
      })
    )
    .toEqual(expect.arrayContaining(['B', `B/${name}`, 'Empty']))
})
