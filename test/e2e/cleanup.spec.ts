/**
 * Cleanup through the Worker's real scheduled() handler, fired via the Vite plugin's
 * `/cdn-cgi/handler/scheduled?time=<ms>` endpoint (time = the cron's scheduledTime = runCleanup's now):
 *  - an expired folder is deleted by the next cron run (its files and link are gone; a later run past
 *    the R2 grace period processes the queued object purge),
 *  - an unfinished upload idle for > 7 days is aborted and its reserved quota released, while
 *    completed files stay.
 * Effects are checked through the public API and UI; deleted R2 objects are checked through the Vite
 * plugin's Local Explorer API when it is available (budgets and multipart aborts: Vitest cleanup suite).
 *
 * NOTE: the second test runs the cron with a clock 7 days ahead. Every test creates its own folders
 * and no test depends on another test's unfinished uploads, so this is safe with workers = 1.
 */
import { readFile } from 'node:fs/promises'
import {
  PART_CLAIM_TTL_MS,
  R2_DELETION_GRACE_MS,
  UPLOAD_IDLE_TTL_MS
} from '../../src/shared/constants'
import { errorCodeOf, type KlappeApi } from './helpers/api'
import { uniqueName } from './helpers/env'
import { recordEvidence } from './helpers/evidence'
import {
  localD1Upload,
  localR2Multipart,
  localR2Objects
} from './helpers/local-state'
import { seedFile } from './helpers/seed'
import { expect, test } from './helpers/test'
import { openShare } from './helpers/ui'
import { pollUntil, sleep } from './helpers/util'

/**
 * Runs the cron (at `timeMs()`) until `done()` holds. Each run does a bounded slice of work
 * (≤ 5 expired folders, ≤ 50 stale uploads), and the local state may hold a backlog from
 * earlier runs, so one run is not always enough.
 */
async function runCronUntil(
  owner: KlappeApi,
  timeMs: () => number,
  done: () => Promise<boolean>,
  what: string
): Promise<void> {
  await pollUntil(
    async () => {
      await owner.triggerScheduled(timeMs())

      return (await done()) ? true : undefined
    },
    { timeout: 60_000, interval: 200, message: what }
  )
}

test.describe('scheduled cleanup', () => {
  test('the cron deletes an expired folder', async ({
    owner,
    guestApi,
    fx
  }, testInfo) => {
    const folder = await owner.createFolder({
      name: uniqueName('E2E cleanup expired'),
      expiry: { kind: 'days', days: 7 }
    })

    const file = await seedFile(guestApi, folder.code, fx, fx.one('dup1'))
    const expiresAt = Date.now() + 2_000
    await owner.updateFolder(folder.id, {
      expiry: { kind: 'date', at: expiresAt }
    })
    await sleep(Math.max(0, expiresAt - Date.now()) + 300)

    // The file's bytes are in local R2 under the folder prefix (null = explorer unavailable).
    const objectsBefore = await owner.localR2Keys(`f/${folder.id}/`)

    if (objectsBefore !== null) {
      expect(objectsBefore.length).toBeGreaterThanOrEqual(1)
    }

    // Independent check straight from Miniflare's R2 database.
    const sqliteBefore = localR2Objects(`f/${folder.id}/`)

    if (sqliteBefore !== null) {
      expect(sqliteBefore.length).toBeGreaterThanOrEqual(1)
    }

    // Expired but not yet cleaned: still in the owner's list, flagged.
    expect(
      (await owner.listFolders()).find((f) => f.id === folder.id)?.expired
    ).toBe(true)

    await runCronUntil(
      owner,
      () => Date.now(),
      async () =>
        (await owner.json('GET', `/api/admin/folders/${folder.id}`)).status ===
        404,
      'the expired folder to be deleted'
    )
    expect((await owner.listFolders()).some((f) => f.id === folder.id)).toBe(
      false
    )
    const dl = await guestApi.json('GET', file.downloadUrl)
    expect(dl.status).toBe(404)
    expect(errorCodeOf(dl.body)).toBe('LINK_INVALID')

    // A run after the grace period processes the queued prefix purge of the folder's R2 objects.
    if (objectsBefore === null) {
      test.info().annotations.push({
        type: 'skipped-check',
        description:
          'Local Explorer R2 API unavailable; R2 purge covered by the Vitest cleanup suite'
      })
      await owner.triggerScheduled(Date.now() + R2_DELETION_GRACE_MS + 60_000)
    } else {
      await runCronUntil(
        owner,
        () => Date.now() + R2_DELETION_GRACE_MS + 60_000,
        async () => (await owner.localR2Keys(`f/${folder.id}/`))?.length === 0,
        "the folder's R2 objects to be purged"
      )
    }

    const sqliteAfter = localR2Objects(`f/${folder.id}/`)

    if (sqliteAfter !== null) {
      expect(sqliteAfter).toEqual([])
    }

    await recordEvidence(testInfo, 'scenario4-cleanup-expired-folder', {
      trigger:
        'real scheduled() handler via GET /cdn-cgi/handler/scheduled?time=<ms> (Vite plugin dev endpoint)',
      folderId: folder.id,
      expiresAt: new Date(expiresAt).toISOString(),
      r2ObjectsBefore: {
        explorerApi: objectsBefore,
        miniflareSqlite: sqliteBefore
      },
      afterCron: {
        adminGetFolder: 404,
        fileDownload: { status: dl.status, code: errorCodeOf(dl.body) },
        r2ObjectsExplorerApi:
          objectsBefore === null
            ? 'explorer unavailable'
            : await owner.localR2Keys(`f/${folder.id}/`),
        r2ObjectsMiniflareSqlite: sqliteAfter
      },
      result: 'all assertions passed'
    })
  })

  test('the cron aborts uploads idle for more than 7 days and keeps completed files', async ({
    owner,
    guestApi,
    base,
    fx,
    newContext
  }, testInfo) => {
    test.setTimeout(180_000)

    const folder = await owner.createFolder({
      name: uniqueName('E2E cleanup stale'),
      expiry: { kind: 'never' }
    })

    const ready = await seedFile(guestApi, folder.code, fx, fx.one('dup1'))
    const big = fx.one('resume')

    const partial = await guestApi.uploadBytesPartially(
      folder.code,
      big.uploadPath,
      new Uint8Array(await readFile(fx.abs(big))),
      big.mtimeMs,
      1
    )

    expect(partial.kind).toBe('partial')

    const d1Before =
      partial.kind === 'partial' ? localD1Upload(partial.upload.id) : null

    const r2UploadId = d1Before?.r2_upload_id ?? null
    const mpBefore = r2UploadId ? localR2Multipart(r2UploadId) : null

    if (mpBefore) {
      expect(mpBefore).toMatchObject({ state: 0, parts: 1 })
    }

    let view = await guestApi.share(folder.code)
    expect(view.incompleteUploads).toHaveLength(1)
    expect(view.folder.reservedBytes).toBe(big.size)

    // Not yet stale one claim-TTL later: nothing happens.
    await owner.triggerScheduled(Date.now() + PART_CLAIM_TTL_MS + 60_000)
    view = await guestApi.share(folder.code)
    expect(view.incompleteUploads).toHaveLength(1)

    // 7 days + 1 h later the session is aborted.
    await runCronUntil(
      owner,
      () => Date.now() + UPLOAD_IDLE_TTL_MS + 60 * 60_000,
      async () =>
        (await guestApi.share(folder.code)).incompleteUploads.length === 0,
      'the stale upload to be aborted'
    )
    view = await guestApi.share(folder.code)
    expect(view.folder.reservedBytes).toBe(0)
    expect(view.files.map((f) => f.id)).toEqual([ready.id])
    const dl = await guestApi.download(ready.downloadUrl)
    expect(dl.status).toBe(200)

    if (partial.kind === 'partial') {
      const status = await guestApi.uploadStatus(folder.code, partial.upload.id)
      expect(status.status).toBe(404)
      expect(errorCodeOf(status.body)).toBe('UPLOAD_NOT_FOUND')
    }

    // The UI no longer asks anyone to finish it.
    const page = await (await newContext()).newPage()
    await openShare(page, new URL(folder.sharePath, base).toString())
    await expect(page.getByTestId('attention-banner')).toHaveCount(0)

    // R2: the multipart upload is aborted and its stored part is gone (Miniflare state; 2 = aborted).
    const mpAfter = r2UploadId ? localR2Multipart(r2UploadId) : null

    if (mpBefore) {
      expect(
        mpAfter === undefined ||
          (mpAfter !== null && mpAfter.state === 2 && mpAfter.parts === 0),
        JSON.stringify(mpAfter)
      ).toBe(true)
    } else {
      testInfo.annotations.push({
        type: 'skipped-check',
        description:
          'local Miniflare state unavailable; R2 multipart abort covered by the Vitest cleanup suite'
      })
    }

    const d1After =
      partial.kind === 'partial' ? localD1Upload(partial.upload.id) : null

    await recordEvidence(testInfo, 'scenario4-cleanup-abandoned-upload', {
      trigger: 'real scheduled() handler with scheduledTime = now + 7 d + 1 h',
      fixtures: `small: ${big.uploadPath} ${big.size} B, 1 of ${partial.kind === 'partial' ? partial.upload.partCount : '?'} parts stored`,
      before: {
        d1Upload: d1Before,
        r2Multipart: mpBefore,
        reservedBytes: big.size
      },
      after: {
        d1Upload: d1After ?? 'row deleted',
        r2Multipart: mpAfter ?? 'no row',
        r2MultipartStateLegend:
          '0 in progress, 1 completed, 2 aborted (Miniflare)',
        reservedBytes: view.folder.reservedBytes,
        completedFileStillDownloads: dl.status
      },
      result: 'all assertions passed'
    })
  })
})
