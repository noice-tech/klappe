/**
 * The main round trip, entirely through the real UI and URLs:
 * owner creates a folder → a guest in a clean browser context uploads a nested camera folder →
 * the owner adds a finished export → the guest downloads it from the ORIGINAL link and verifies
 * the checksum; every uploaded file is listed with the right size and SHA-256.
 */
import { recordEvidence } from './helpers/evidence'
import { ownerPassword, uniqueName } from './helpers/env'
import { sha256File } from './helpers/hash'
import { expect, test } from './helpers/test'
import {
  chooseFiles,
  chooseFolder,
  createFolderViaUi,
  expectFileTree,
  fileRow,
  loginViaUi,
  openShare,
  saveDownload,
  waitForUploads
} from './helpers/ui'

test.describe('transfer round trip', () => {
  test('owner folder → guest uploads camera folder → owner adds export → guest downloads', async ({
    newContext,
    guestApi,
    fx
  }, testInfo) => {
    test.setTimeout(300_000)
    const camera = fx.files('camera')

    const ignored = fx
      .files('camera', { includeIgnored: true })
      .filter((f) => f.ignored)

    const exportFile = fx.one('export')
    const t0 = Date.now()
    const timings: Record<string, number> = {}

    // 1. Owner logs in through the UI and creates the folder.
    const ownerCtx = await newContext()
    const ownerPage = await ownerCtx.newPage()
    await loginViaUi(ownerPage, ownerPassword())

    const folder = await createFolderViaUi(
      ownerPage,
      uniqueName('E2E Nordlicht Shoot'),
      '30'
    )

    // 2. Guest (clean context: no cookies, empty storage) opens the link and uploads the camera folder.
    const guestCtx = await newContext()
    const guest = await guestCtx.newPage()
    await openShare(guest, folder.shareUrl)
    await expect(guest.getByTestId('owner-bar')).toHaveCount(0)
    await expect(guest.getByTestId('folder-title')).toHaveText(folder.name)
    await chooseFolder(guest, fx.setDir('camera'))
    await expect(guest.getByTestId('progress-panel')).toBeVisible()

    const rows = await waitForUploads(
      guest,
      camera.map((f) => f.uploadPath)
    )

    for (const f of camera) {
      expect(rows.get(f.uploadPath)!.status, f.uploadPath).toBe('done')
    }

    // OS junk is never uploaded.
    const allRows = await guest
      .getByTestId('upload-row')
      .evaluateAll((els) => els.map((e) => e.getAttribute('data-client-path')))

    for (const junk of ignored) {
      expect(allRows).not.toContain(junk.uploadPath)
    }

    // Server truth: every file complete, checksums equal, duplicate basenames kept apart (no rename).
    const afterGuest = await guestApi.share(folder.code)
    expect(afterGuest.incompleteUploads).toEqual([])
    expect(afterGuest.files.map((f) => f.path).sort()).toEqual(
      camera.map((f) => f.uploadPath).sort()
    )

    for (const f of camera) {
      const dto = afterGuest.files.find((x) => x.path === f.uploadPath)!
      expect(dto.size, f.uploadPath).toBe(f.size)
      expect(dto.sha256, f.uploadPath).toBe(f.sha256)
      expect(dto.crc32, f.uploadPath).toBe(f.crc32)
      expect(dto.renamedFrom, f.uploadPath).toBeNull()
      expect(dto.uploadedByOwner).toBe(false)
      expect(dto.lastModified, `${f.uploadPath} keeps its mtime`).toBe(
        f.mtimeMs
      )
    }

    await expectFileTree(
      guest,
      camera.map((f) => f.uploadPath)
    )
    timings.guestFolderUploadDoneMs = Date.now() - t0

    // 3. Owner opens the same link and adds the export.
    await openShare(ownerPage, folder.shareUrl)
    await expect(ownerPage.getByTestId('owner-bar')).toBeVisible()
    await chooseFiles(ownerPage, [fx.abs(exportFile)])
    await waitForUploads(ownerPage, [exportFile.uploadPath])
    const studio = ownerPage.getByTestId('studio-files')
    await expect(fileRow(studio, exportFile.uploadPath)).toBeVisible()
    timings.ownerExportUploadDoneMs = Date.now() - t0

    // 4. Guest reloads the ORIGINAL link and downloads the export.
    await guest.goto(folder.shareUrl)
    const guestStudio = guest.getByTestId('studio-files')
    const exportRow = fileRow(guestStudio, exportFile.uploadPath)
    await expect(exportRow).toBeVisible()
    const link = exportRow.getByTestId('file-download')
    const href = await link.getAttribute('href')
    expect(href).toMatch(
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
    expect(await sha256File(saved.file)).toBe(exportFile.sha256)

    const final = await guestApi.share(folder.code)
    const exportDto = final.files.find((f) => f.path === exportFile.uploadPath)!
    expect(exportDto.uploadedByOwner).toBe(true)
    expect(exportDto.sha256).toBe(exportFile.sha256)

    // A guest file downloads too (one of the duplicate basenames), straight from the tree.
    const dup = fx.byUploadPath('camera', 'Shoot_Day1/Camera-B/C0001.mov')

    const dupSaved = await saveDownload(
      guest,
      fileRow(guest.getByTestId('file-tree'), dup.uploadPath).getByTestId(
        'file-download'
      ),
      testInfo.outputPath('downloads-2')
    )

    expect(dupSaved.download.suggestedFilename()).toBe('C0001.mov')
    expect(dupSaved.sha256).toBe(dup.sha256)
    timings.guestDownloadsDoneMs = Date.now() - t0

    await recordEvidence(testInfo, 'scenario1-roundtrip', {
      fixtures:
        'small (test/fixtures/generated/camera + export; largest file 40 MiB)',
      uploadMethod:
        'guest: setInputFiles(<dir>) on the webkitdirectory input (input-folder); owner: input-files. Real OS drag-and-drop of a folder is NOT simulated.',
      folder: {
        name: folder.name,
        shareUrl: folder.shareUrl,
        createdVia: 'owner UI (New folder dialog)'
      },
      guestContext: 'fresh browser context, no cookies/storage',
      guestUploads: camera.map((f) => {
        const dto = afterGuest.files.find((x) => x.path === f.uploadPath)!

        return {
          path: f.uploadPath,
          size: f.size,
          fixtureSha256: f.sha256,
          serverSha256: dto.sha256,
          renamedFrom: dto.renamedFrom
        }
      }),
      duplicateBasenames: camera
        .filter((f) => /C000[12]\.mov$/.test(f.uploadPath))
        .map((f) => f.uploadPath),
      osJunkNotUploaded: ignored.map((f) => f.uploadPath),
      export: {
        path: exportFile.uploadPath,
        size: exportFile.size,
        fixtureSha256: exportFile.sha256,
        serverSha256: exportDto.sha256,
        uploadedByOwner: exportDto.uploadedByOwner,
        downloadHref: href,
        downloadedViaOriginalLink: folder.shareUrl,
        downloadedSha256: saved.sha256,
        downloadedFileSha256: await sha256File(saved.file),
        suggestedFilename: saved.download.suggestedFilename()
      },
      guestFileDownload: {
        path: dup.uploadPath,
        fixtureSha256: dup.sha256,
        downloadedSha256: dupSaved.sha256
      },
      timings,
      result:
        'all assertions passed (evidence is written only after the last assertion)'
    })
  })
})
