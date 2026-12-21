/**
 * Transfers through the real UI, as three stories:
 *  1. A shoot day: the owner creates a folder, a guest uploads the camera folder (OS junk ignored),
 *     reselecting it skips everything, a duplicate name with other content becomes "(2)", two guests
 *     upload at the same time, the owner adds the export, and the guest downloads it (and a clip)
 *     from the original link with matching checksums.
 *  2. Interrupted uploads: an upload cut off in the browser (and one cut off at the HTTP level) is not
 *     listed, shows (after an hour) in the attention banner for any browser with the link, is resumed by reselecting
 *     the file in a clean context WITHOUT re-sending the stored parts, and the other one is cancelled,
 *     which frees its reservation.
 *  3. A wrong file and a wrong folder: guests delete only their own uploads, the owner anything.
 */
import { readFile } from 'node:fs/promises'
import type { UploadProgressDto } from '../../src/shared/api'
import {
  partCountFor,
  partSizeFor,
  UPLOAD_ACTIVE_MS
} from '../../src/shared/constants'
import { errorCodeOf } from './helpers/api'
import { runSql } from './helpers/dev'
import { uniqueName } from './helpers/env'
import { sha256Hex } from './helpers/hash'
import { holdParts, UploadTraffic } from './helpers/net'
import { seedFile } from './helpers/seed'
import { expect, test } from './helpers/test'
import {
  chooseFiles,
  chooseFolder,
  createFolderViaUi,
  dirMenu,
  dirRow,
  expectFileTree,
  fileRow,
  openShare,
  saveDownload,
  waitForUploads
} from './helpers/ui'
import { pollUntil, range1 } from './helpers/util'

test.describe('transfer', () => {
  test('a shoot day: camera folder, duplicates, two guests at once, owner export, guest download', async ({
    newContext,
    ownerPage,
    guestApi,
    fx
  }, testInfo) => {
    test.setTimeout(420_000)
    const camera = fx.files('camera')

    const junk = fx
      .files('camera', { includeIgnored: true })
      .filter((f) => f.ignored)

    expect(junk.length).toBeGreaterThan(0)

    const folder = await createFolderViaUi(
      ownerPage,
      uniqueName('E2E Nordlicht Shoot'),
      '30'
    )

    const guest = await (await newContext()).newPage()
    await openShare(guest, folder.shareUrl)
    await expect(guest.getByTestId('owner-bar')).toHaveCount(0)
    await chooseFolder(guest, fx.setDir('camera'))
    await expect(guest.getByTestId('progress-panel')).toBeVisible()

    let rows = await waitForUploads(
      guest,
      camera.map((f) => f.uploadPath)
    )

    for (const f of camera) {
      expect(rows.get(f.uploadPath)!.status, f.uploadPath).toBe('done')
    }

    const rowPaths = await guest
      .getByTestId('upload-row')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-client-path')))

    for (const j of junk) {
      expect(rowPaths).not.toContain(j.uploadPath)
    }

    let view = await guestApi.share(folder.code)
    expect(view.incompleteUploads).toEqual([])
    expect(view.files.map((f) => f.path).sort()).toEqual(
      camera.map((f) => f.uploadPath).sort()
    )

    for (const f of camera) {
      const dto = view.files.find((x) => x.path === f.uploadPath)!
      expect(dto.size, f.uploadPath).toBe(f.size)
      expect(dto.crc32, f.uploadPath).toBe(f.crc32)
      expect(dto.lastModified, `${f.uploadPath} keeps its mtime`).toBe(
        f.mtimeMs
      )
      expect(dto.renamedFrom, f.uploadPath).toBeNull()
      expect(dto.uploader.kind).toBe('link')
    }

    await expectFileTree(
      guest,
      camera.map((f) => f.uploadPath)
    )

    const reselect = UploadTraffic.attach(guest.context())
    await openShare(guest, folder.shareUrl)
    await chooseFolder(guest, fx.setDir('camera'))
    rows = await waitForUploads(
      guest,
      camera.map((f) => f.uploadPath)
    )

    for (const f of camera) {
      expect(rows.get(f.uploadPath)!.status, f.uploadPath).toBe('skipped')
    }

    expect(reselect.partRequests).toEqual([])
    expect((await guestApi.share(folder.code)).files).toHaveLength(
      camera.length
    )

    const v1 = fx.one('dup1')
    const v2 = fx.one('dup2')
    expect(v1.size).toBe(v2.size)
    expect(v1.sha256).not.toBe(v2.sha256)

    await openShare(guest, folder.shareUrl)
    await chooseFiles(guest, [fx.abs(v1)])
    rows = await waitForUploads(guest, ['clip.mov'])
    expect(rows.get('clip.mov')).toMatchObject({
      status: 'done',
      renamed: false
    })
    await openShare(guest, folder.shareUrl)
    await chooseFiles(guest, [fx.abs(v1)])
    rows = await waitForUploads(guest, ['clip.mov'])
    expect(rows.get('clip.mov')!.status).toBe('skipped')
    await openShare(guest, folder.shareUrl)
    await chooseFiles(guest, [fx.abs(v2)])
    rows = await waitForUploads(guest, ['clip.mov'])
    expect(rows.get('clip.mov')).toMatchObject({
      status: 'done',
      renamed: true
    })
    await expect(
      guest
        .locator('[data-testid="upload-row"][data-client-path="clip.mov"]')
        .getByTestId('upload-renamed')
    ).toBeVisible()

    view = await guestApi.share(folder.code)
    const clip = view.files.find((f) => f.path === 'clip.mov')!
    const clip2 = view.files.find((f) => f.path === 'clip (2).mov')!
    expect(clip).toMatchObject({ crc32: v1.crc32, renamedFrom: null })
    expect(clip2).toMatchObject({ crc32: v2.crc32, renamedFrom: 'clip.mov' })
    expect(sha256Hex((await guestApi.download(clip.downloadUrl)).body)).toBe(
      v1.sha256
    )
    expect(sha256Hex((await guestApi.download(clip2.downloadUrl)).body)).toBe(
      v2.sha256
    )
    await guest.reload()
    await expect(
      fileRow(guest.getByTestId('file-tree'), 'clip (2).mov')
    ).toBeVisible()

    const a = fx.files('concA')
    const b = fx.files('concB')
    const pa = await (await newContext()).newPage()
    const pb = await (await newContext()).newPage()
    await Promise.all([
      openShare(pa, folder.shareUrl),
      openShare(pb, folder.shareUrl)
    ])
    await Promise.all([
      chooseFolder(pa, fx.setDir('concA')),
      chooseFolder(pb, fx.setDir('concB'))
    ])
    await Promise.all([
      waitForUploads(
        pa,
        a.map((f) => f.uploadPath)
      ),
      waitForUploads(
        pb,
        b.map((f) => f.uploadPath)
      )
    ])

    const exportFile = fx.one('export')
    await openShare(ownerPage, folder.shareUrl)
    await expect(ownerPage.getByTestId('owner-bar')).toBeVisible()
    await chooseFiles(ownerPage, [fx.abs(exportFile)])
    await waitForUploads(ownerPage, [exportFile.uploadPath])
    await expect(
      fileRow(ownerPage.getByTestId('owner-files'), exportFile.uploadPath)
    ).toBeVisible()

    view = await guestApi.share(folder.code)

    const expected = [...camera, ...a, ...b, exportFile].map(
      (f) => f.uploadPath
    )

    expect(view.files.map((f) => f.path).sort()).toEqual(
      [...expected, 'clip.mov', 'clip (2).mov'].sort()
    )

    for (const f of [...a, ...b, exportFile]) {
      expect(
        view.files.find((x) => x.path === f.uploadPath)!.crc32,
        f.uploadPath
      ).toBe(f.crc32)
    }

    expect(
      view.files.find((f) => f.path === exportFile.uploadPath)!.uploader.kind
    ).toBe('team')
    expect(view.incompleteUploads).toEqual([])
    expect(view.folder.reservedBytes).toBe(0)
    expect(view.folder.usedBytes).toBe(
      view.files.reduce((s, f) => s + f.size, 0)
    )

    await guest.goto(folder.shareUrl)

    const exportRow = fileRow(
      guest.getByTestId('owner-files'),
      exportFile.uploadPath
    )

    await expect(exportRow).toBeVisible()
    const link = exportRow.getByTestId('file-download')
    expect(await link.getAttribute('href')).toMatch(
      new RegExp(
        `^(${new URL(folder.shareUrl).origin})?/api/s/${folder.code}/files/[a-z2-9]{20}$`
      )
    )

    const saved = await saveDownload(
      guest,
      link,
      testInfo.outputPath('downloads')
    )

    expect(saved.download.suggestedFilename()).toBe(exportFile.uploadPath)
    expect(saved.sha256).toBe(exportFile.sha256)

    const dup = fx.byUploadPath('camera', 'Shoot_Day1/Camera-B/C0001.mov')
    await expectFileTree(
      guest,
      view.files.filter((x) => x.uploader.kind !== 'team').map((x) => x.path)
    )

    const dupSaved = await saveDownload(
      guest,
      fileRow(guest.getByTestId('file-tree'), dup.uploadPath).getByTestId(
        'file-download'
      ),
      testInfo.outputPath('downloads-2')
    )

    expect(dupSaved.download.suggestedFilename()).toBe('C0001.mov')
    expect(dupSaved.sha256).toBe(dup.sha256)
  })

  test('interrupted uploads: not listed, banner, resumed elsewhere without re-sending, cancelled', async ({
    newContext,
    owner,
    guestApi,
    base,
    fx
  }) => {
    test.setTimeout(360_000)
    const f = fx.one('resume')
    const partSize = partSizeFor(f.size)
    const partCount = partCountFor(f.size, partSize)
    expect(partCount).toBeGreaterThanOrEqual(4)
    const K = 2
    const ready = fx.one('dup1')
    const other = fx.byUploadPath('camera', 'Shoot_Day1/Camera-A/C0003.mov')

    const folder = await owner.createFolder({
      name: uniqueName('E2E interrupted'),
      expiry: { kind: 'days', days: 7 }
    })

    const url = new URL(folder.sharePath, base).toString()
    await seedFile(guestApi, folder.code, fx, ready)

    const ctxA = await newContext()
    const trafficA = UploadTraffic.attach(ctxA)
    await holdParts(ctxA, (n) => n <= K)
    const pa = await ctxA.newPage()
    await openShare(pa, url)
    await chooseFiles(pa, [fx.abs(f)])
    await pollUntil(
      async () => {
        await trafficA.settle()

        return trafficA.storedParts().length >= K ? true : undefined
      },
      { timeout: 120_000, message: `parts 1..${K} stored` }
    )
    await expect(
      pa.locator(
        `[data-testid="upload-row"][data-client-path="${f.uploadPath}"]`
      )
    ).toHaveAttribute('data-status', 'uploading')
    await ctxA.close()
    expect(trafficA.storedParts()).toEqual(range1(K))

    const otherBytes = new Uint8Array(await readFile(fx.abs(other)))

    const cut = await guestApi.uploadBytesPartially(
      folder.code,
      'C0003.mov',
      otherBytes,
      other.mtimeMs,
      (n) => n === 1
    )

    expect(cut.action).toBe('partial')

    const view = await guestApi.share(folder.code)
    expect(view.files.map((x) => x.path)).toEqual([ready.uploadPath])
    expect(
      view.incompleteUploads.map((u) => [u.clientPath, u.size, u.doneBytes])
    ).toEqual(
      [
        ['C0003.mov', other.size, cut.session!.partSize],
        [f.uploadPath, f.size, K * partSize]
      ].sort((x, y) => ((x[0] as string) < (y[0] as string) ? -1 : 1))
    )
    expect(view.folder.reservedBytes).toBe(f.size + other.size)
    const manifest = await guestApi.zipManifest(folder.code, '')
    expect(manifest.fileCount).toBe(1)
    expect(manifest.totalFileBytes).toBe(ready.size)

    for (const u of view.incompleteUploads) {
      const r = await guestApi.json(
        'GET',
        `/api/s/${folder.code}/files/${u.id}`
      )

      expect(r.status).toBe(404)
      expect(errorCodeOf(r.body)).toBe('FILE_NOT_FOUND')
    }

    /** Until then other people see them in the file list (live.spec.ts). */
    await runSql(
      base,
      `UPDATE uploads SET updated_at = updated_at - ${UPLOAD_ACTIVE_MS} WHERE folder_id = '${folder.id}'`
    )

    const ctxB = await newContext()
    const trafficB = UploadTraffic.attach(ctxB)
    const pb = await ctxB.newPage()
    await openShare(pb, url)
    const banner = pb.getByTestId('attention-banner')

    const item = (p: string) =>
      banner.locator(`[data-testid="attention-item"][data-client-path="${p}"]`)

    await expect(item(f.uploadPath)).toBeVisible()
    await expect(item('C0003.mov')).toBeVisible()
    await expectFileTree(pb, [ready.uploadPath])

    /** While this page continues it, it shows only in the progress panel, although somebody else began it. */
    let allowed = K + 1
    const held = await holdParts(ctxB, (n) => n <= allowed)

    const progressed = () =>
      pb.waitForResponse(
        async (r) =>
          r.url().endsWith('/progress') &&
          ((await r.json()) as UploadProgressDto).uploads.some(
            (u) => u.path === f.uploadPath && u.doneBytes === (K + 1) * partSize
          )
      )

    const seen = progressed()
    await chooseFiles(pb, [fx.abs(f)])
    await seen
    await progressed()
    await expect(pb.getByTestId('live-row')).toHaveCount(0)
    allowed = partCount
    await Promise.all(held.splice(0).map((r) => r.continue()))

    const rows = await waitForUploads(pb, [f.uploadPath])
    expect(rows.get(f.uploadPath)!.status).toBe('done')
    await trafficB.settle()
    const init = trafficB.initResponses.find((r) => r.action === 'upload')

    if (init?.action !== 'upload') {
      throw new Error(
        `expected an upload init, got ${JSON.stringify(trafficB.initResponses)}`
      )
    }

    expect(init.upload.id).toBe(
      view.incompleteUploads.find((u) => u.clientPath === f.uploadPath)!.id
    )
    expect(init.upload.parts.map((p) => p.partNumber)).toEqual(range1(K))
    expect(init.upload.partCount).toBe(partCount)
    expect(trafficB.sentParts(), 'stored parts must not be re-sent').toEqual(
      range1(partCount).filter((n) => n > K)
    )
    expect(trafficB.partResponses.every((r) => r.httpStatus === 200)).toBe(true)

    const resumed = (await guestApi.share(folder.code)).files.find(
      (x) => x.path === f.uploadPath
    )

    expect(resumed).toMatchObject({
      size: f.size,
      crc32: f.crc32,
      lastModified: f.mtimeMs
    })
    expect(
      sha256Hex((await guestApi.download(resumed!.downloadUrl)).body)
    ).toBe(f.sha256)
    await expect(item(f.uploadPath)).toHaveCount(0)
    await expect(item('C0003.mov')).toBeVisible()

    await item('C0003.mov').getByTestId('attention-cancel').click()
    await expect(banner).toHaveCount(0)
    await expect
      .poll(
        async () => (await guestApi.share(folder.code)).incompleteUploads.length
      )
      .toBe(0)
    const after = await guestApi.share(folder.code)
    expect(after.folder.reservedBytes).toBe(0)
    expect(after.files.map((x) => x.path).sort()).toEqual(
      [ready.uploadPath, f.uploadPath].sort()
    )
    await pb.reload()
    await expectFileTree(pb, [ready.uploadPath, f.uploadPath])
    await expect(banner).toHaveCount(0)
  })

  test('a wrong file: a guest deletes and resends their own upload, the owner deletes any file', async ({
    newContext,
    ownerPage,
    owner,
    guestApi,
    fx
  }, testInfo) => {
    const folder = await createFolderViaUi(
      ownerPage,
      uniqueName('E2E Wrong File'),
      '7'
    )

    await seedFile(guestApi, folder.code, fx, fx.one('dup2'), 'other.mov')
    const clip = fx.one('dup1')
    const name = clip.uploadPath

    const guest = await (await newContext()).newPage()
    await openShare(guest, folder.shareUrl)
    await chooseFiles(guest, [fx.abs(clip)])
    await waitForUploads(guest, [name])
    await expectFileTree(guest, [name, 'other.mov'])

    const stranger = await (await newContext()).newPage()
    await openShare(stranger, folder.shareUrl)

    for (const [page, path, deletable] of [
      [guest, name, true],
      [guest, 'other.mov', false],
      [stranger, name, false]
    ] as const) {
      const row = fileRow(page, path)
      await row.getByTestId('file-details').click()
      await expect(row.locator('[data-field="path"]')).toBeVisible()
      await expect(row.getByTestId('file-delete')).toHaveCount(
        deletable ? 1 : 0
      )
    }

    await guest.screenshot({
      path: testInfo.outputPath('guest-delete.png'),
      fullPage: true
    })
    await fileRow(guest, name).getByTestId('file-delete').click()
    await guest.getByTestId('confirm-ok').click()
    await expectFileTree(guest, ['other.mov'])
    await expect(guest.getByTestId('upload-row')).toHaveCount(0)

    await chooseFiles(guest, [fx.abs(clip)])
    const rows = await waitForUploads(guest, [name])
    expect(rows.get(name)!.status).toBe('done')
    await guest.reload()
    await expectFileTree(guest, [name, 'other.mov'])

    await openShare(ownerPage, folder.shareUrl)

    for (const path of [name, 'other.mov']) {
      const row = fileRow(ownerPage, path)
      await row.getByTestId('file-details').click()
      await row.getByTestId('file-delete').click()
      await ownerPage.getByTestId('confirm-ok').click()
      await expect(row).toHaveCount(0)
    }

    const guest2 = await (await newContext()).newPage()
    await openShare(guest2, folder.shareUrl)
    await chooseFolder(guest2, fx.setDir('many'))
    const many = fx.files('many').map((f) => f.uploadPath)
    await waitForUploads(guest2, many)
    const root = fx.setRootName('many')
    const extra = `${root}/extra.mov`
    await seedFile(guestApi, folder.code, fx, clip, extra)
    await guest2.reload()
    await expectFileTree(guest2, [...many, extra])

    const bin = (page: typeof guest2) =>
      page.locator(`[data-testid="folder-delete"][data-prefix="${root}"]`)

    await bin(guest2).click()
    await expect(guest2.getByRole('alertdialog')).toContainText(
      `${many.length} files`
    )
    await guest2.screenshot({ path: testInfo.outputPath('folder-delete.png') })
    await guest2.getByTestId('confirm-ok').click()
    await expectFileTree(guest2, [extra])
    await expect(bin(guest2)).toHaveCount(0)

    await ownerPage.reload()
    await dirMenu(ownerPage, root, 'folder-delete')
    await ownerPage.getByTestId('confirm-ok').click()
    await expect(dirRow(ownerPage, root)).toHaveCount(0)

    const { files, manage } = await owner.share(folder.code)
    expect(files).toEqual([])
    await owner.deleteFolder(manage!.folderId)
  })
})
