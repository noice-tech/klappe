/**
 * Incomplete uploads are kept apart from ready files: never listed in the file tree, never
 * downloadable, never in ZIPs; any browser with the link sees "N files didn't finish … select X
 * again" and may cancel them, which releases the reserved quota.
 */
import { errorCodeOf } from './helpers/api'
import { uniqueName } from './helpers/env'
import { recordEvidence } from './helpers/evidence'
import { holdParts, UploadTraffic } from './helpers/net'
import { seedFile } from './helpers/seed'
import { expect, test } from './helpers/test'
import {
  chooseFiles,
  chooseFolder,
  expectFileTree,
  fileRow,
  openShare
} from './helpers/ui'
import { pollUntil } from './helpers/util'

test.describe('incomplete uploads', () => {
  test('an interrupted upload is not listed, shows in the attention banner elsewhere, and can be cancelled', async ({
    newContext,
    owner,
    guestApi,
    base,
    fx
  }, testInfo) => {
    test.setTimeout(240_000)
    const f = fx.one('resume')
    const ready = fx.one('dup1')

    const folder = await owner.createFolder({
      name: uniqueName('E2E incomplete'),
      expiry: { kind: 'days', days: 7 }
    })

    await seedFile(guestApi, folder.code, fx, ready)
    const url = new URL(folder.sharePath, base).toString()

    // Guest A starts the upload, only part 1 gets through, then A leaves.
    const ctxA = await newContext()
    const traffic = UploadTraffic.attach(ctxA)
    await holdParts(ctxA, (n) => n === 1)
    const pa = await ctxA.newPage()
    await openShare(pa, url)
    await chooseFiles(pa, [fx.abs(f)])
    await pollUntil(
      async () => {
        await traffic.settle()

        return traffic.storedParts().includes(1) ? true : undefined
      },
      { timeout: 120_000, message: 'part 1 stored' }
    )
    await ctxA.close()

    // Server: not a file, but an incomplete upload with its full size reserved.
    const view = await guestApi.share(folder.code)
    expect(view.files.map((x) => x.path)).toEqual([ready.uploadPath])
    expect(view.incompleteUploads).toHaveLength(1)
    const inc = view.incompleteUploads[0]!
    expect(inc).toMatchObject({
      clientPath: f.uploadPath,
      size: f.size,
      doneParts: 1
    })
    expect(view.folder.reservedBytes).toBe(f.size)
    // Not reachable as a file, not in the ZIP.
    const manifest = await guestApi.zipManifest(folder.code, '')
    expect(manifest.fileCount).toBe(1)
    expect(manifest.totalFileBytes).toBe(ready.size)

    const byUploadId = await guestApi.json(
      'GET',
      `/api/s/${folder.code}/files/${inc.id}`
    )

    expect(byUploadId.status).toBe(404)
    expect(errorCodeOf(byUploadId.body)).toBe('FILE_NOT_FOUND')

    // Guest B (fresh browser): banner, no file row for it.
    const pb = await (await newContext()).newPage()
    await openShare(pb, url)
    const banner = pb.getByTestId('attention-banner')
    await expect(banner).toBeVisible()

    const item = banner.locator(
      `[data-testid="attention-item"][data-client-path="${f.uploadPath}"]`
    )

    await expect(item).toBeVisible()
    await expectFileTree(pb, [ready.uploadPath])
    await expect(fileRow(pb, f.uploadPath)).toHaveCount(0)

    // Guests may cancel unfinished uploads; the reservation is released.
    await item.getByTestId('attention-cancel').click()
    await expect(banner).toHaveCount(0)
    await expect
      .poll(
        async () => (await guestApi.share(folder.code)).incompleteUploads.length
      )
      .toBe(0)
    const after = await guestApi.share(folder.code)
    expect(after.folder.reservedBytes).toBe(0)
    expect(after.files.map((x) => x.path)).toEqual([ready.uploadPath])

    const zipArchive = await guestApi.json(
      'GET',
      `/api/s/${folder.code}/zip/1?v=x`
    )

    await recordEvidence(testInfo, 'scenario4-incomplete-uploads', {
      fixtures: `small: ${f.uploadPath} ${f.size} B (5 parts), only part 1 let through, context A closed`,
      whileIncomplete: {
        listedFiles: view.files.map((x) => x.path),
        incompleteUploads: view.incompleteUploads.map((u) => ({
          id: u.id,
          clientPath: u.clientPath,
          doneParts: u.doneParts,
          size: u.size
        })),
        reservedBytes: view.folder.reservedBytes,
        zipManifest: {
          fileCount: manifest.fileCount,
          totalFileBytes: manifest.totalFileBytes
        },
        fileRouteWithUploadId: {
          status: byUploadId.status,
          code: errorCodeOf(byUploadId.body)
        },
        freshContextBanner: 'attention-item visible; no file row'
      },
      afterCancel: {
        incompleteUploads: after.incompleteUploads.length,
        reservedBytes: after.folder.reservedBytes,
        staleZipLinkStatus: zipArchive.status
      },
      result: 'all assertions passed'
    })
  })

  test('files inside a folder still uploading are not listed until complete', async ({
    newContext,
    owner,
    guestApi,
    base,
    fx
  }) => {
    test.setTimeout(240_000)
    const camera = fx.files('camera')
    const big = fx.byUploadPath('camera', 'Shoot_Day1/Camera-A/C0003.mov') // the only multipart file

    const folder = await owner.createFolder({
      name: uniqueName('E2E partial folder'),
      expiry: { kind: 'days', days: 7 }
    })

    const url = new URL(folder.sharePath, base).toString()

    const ctx = await newContext()
    const traffic = UploadTraffic.attach(ctx)
    await holdParts(ctx, (n) => n === 1) // single-part files pass (part 1); the big file stalls after part 1
    const page = await ctx.newPage()
    await openShare(page, url)
    await chooseFolder(page, fx.setDir('camera'))
    const others = camera.filter((x) => x.uploadPath !== big.uploadPath)
    await pollUntil(
      async () => {
        const v = await guestApi.share(folder.code)

        return v.files.length === others.length &&
          v.incompleteUploads.length === 1
          ? v
          : undefined
      },
      {
        timeout: 180_000,
        message: 'all small files complete while the big one is held'
      }
    )
    await traffic.settle()
    const v = await guestApi.share(folder.code)
    expect(v.files.map((x) => x.path).sort()).toEqual(
      others.map((x) => x.uploadPath).sort()
    )
    expect(v.incompleteUploads[0]!.clientPath).toBe(big.uploadPath)
    await ctx.close()

    const viewer = await (await newContext()).newPage()
    await openShare(viewer, url)
    await expectFileTree(
      viewer,
      others.map((x) => x.uploadPath)
    )
    await expect(viewer.getByTestId('attention-banner')).toBeVisible()
  })
})
