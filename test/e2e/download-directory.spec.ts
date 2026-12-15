/**
 * Chromium only: "Download all" in directory mode (File System Access). showDirectoryPicker is
 * mocked to hand out a directory in the Origin Private File System; the real engine writes through
 * FileSystemDirectoryHandle/createWritable, and the test reads the result back.
 *
 * Checks: relative paths and bytes (SHA-256) of every file, 0-byte files exist, a foreign file that
 * is already on disk is never overwritten (Klappe writes "name (1).ext"), a second run skips complete
 * files, resumes a truncated file with `Range: bytes=<size on disk>-` and re-creates a deleted one;
 * per-subfolder ↓ writes into a directory named after the subfolder.
 */
import {
  assignDiskPaths,
  compareUtf8,
  diskSafeSegment
} from '../../src/shared/paths'
import type { FileDto } from '../../src/shared/api'
import { uniqueName } from './helpers/env'
import { recordEvidence } from './helpers/evidence'
import { DownloadTraffic } from './helpers/net'
import {
  installOpfsDirectoryPicker,
  listOpfs,
  pickerCalls,
  removeOpfsEntry,
  sha256Opfs,
  truncateOpfsFile,
  writeOpfsFile,
  type OpfsFile
} from './helpers/opfs'
import { seedSet } from './helpers/seed'
import { expect, test } from './helpers/test'
import { openShare } from './helpers/ui'
import { pollUntil } from './helpers/util'

test.skip(
  ({ browserName }) => browserName !== 'chromium',
  'directory download needs the File System Access API (Chromium)'
)

/** Disk path (relative to the picked dir) of every file. */
function expectedLayout(
  rootName: string,
  files: readonly FileDto[],
  prefix: string
): Map<string, FileDto> {
  const sel = files
    .filter((f) => prefix === '' || f.path.startsWith(prefix + '/'))
    .map((f) => ({
      id: f.id,
      path: prefix === '' ? f.path : f.path.slice(prefix.length + 1),
      file: f
    }))
    .sort((a, b) => compareUtf8(a.path, b.path))

  const names = assignDiskPaths(sel)
  const root = diskSafeSegment(rootName)

  return new Map(sel.map((s) => [`${root}/${names.get(s.id)!}`, s.file]))
}

async function waitForOpfs(
  page: Parameters<typeof listOpfs>[0],
  expected: ReadonlyMap<string, number>,
  timeout = 120_000
): Promise<OpfsFile[]> {
  return pollUntil(
    async () => {
      const listing = await listOpfs(page)
      const sizes = new Map(listing.map((f) => [f.path, f.size]))

      for (const [p, size] of expected) {
        if (sizes.get(p) !== size) {
          return undefined
        }
      }

      return listing
    },
    { timeout, interval: 500, message: 'directory download to finish' }
  )
}

test.describe('directory download (Chromium)', () => {
  test('Download all writes the tree, never overwrites foreign files, and resumes', async ({
    newContext,
    owner,
    guestApi,
    base,
    fx
  }, testInfo) => {
    test.setTimeout(300_000)

    const folder = await owner.createFolder({
      name: uniqueName('E2E dir download'),
      expiry: { kind: 'days', days: 7 }
    })

    await seedSet(guestApi, folder.code, fx, 'camera')
    const view = await guestApi.share(folder.code)
    const layout = expectedLayout(folder.name, view.files, '')
    const root = diskSafeSegment(folder.name)

    const ctx = await newContext()
    await installOpfsDirectoryPicker(ctx)
    const traffic = DownloadTraffic.attach(ctx)
    const page = await ctx.newPage()
    await openShare(page, new URL(folder.sharePath, base).toString())

    // A foreign file already sits where Klappe would write C0002.mov.
    const foreignPath = `${root}/Shoot_Day1/Camera-A/C0002.mov`
    const foreignText = 'not from klappe — must survive\n'
    await writeOpfsFile(page, foreignPath, foreignText)
    const foreignSha = await sha256Opfs(page, foreignPath)

    await page.getByTestId('download-all').click()
    await expect(page.getByTestId('download-panel')).toBeVisible()
    expect(await pickerCalls(page)).toBe(1)

    // Klappe's C0002.mov goes to "C0002 (1).mov"; everything else to its own path.
    const c0002 = layout.get(foreignPath)!
    const expectedSizes = new Map<string, number>()

    for (const [p, f] of layout) {
      expectedSizes.set(
        p === foreignPath ? `${root}/Shoot_Day1/Camera-A/C0002 (1).mov` : p,
        f.size
      )
    }

    expectedSizes.set(foreignPath, Buffer.byteLength(foreignText))
    const listing = await waitForOpfs(page, expectedSizes)
    expect(listing.map((f) => f.path).sort()).toEqual(
      [...expectedSizes.keys()].sort()
    )
    expect(await sha256Opfs(page, foreignPath)).toBe(foreignSha)
    expect(
      await sha256Opfs(page, `${root}/Shoot_Day1/Camera-A/C0002 (1).mov`)
    ).toBe(c0002.sha256)

    for (const [p, f] of layout) {
      if (p === foreignPath) {
        continue
      }

      expect(await sha256Opfs(page, p), p).toBe(f.sha256)
    }

    // 0-byte files are created too.
    expect(
      listing.find(
        (f) => f.path === `${root}/Shoot_Day1/A001/GENERAL/INDEX.BIN`
      )?.size
    ).toBe(0)

    // Interrupt: truncate the 40 MiB clip mid-way and delete another file, then run again.
    const bigPath = `${root}/Shoot_Day1/Camera-A/C0003.mov`
    const big = layout.get(bigPath)!
    const keep = 10 * 1024 * 1024 + 7
    await truncateOpfsFile(page, bigPath, keep)
    const gonePath = `${root}/Shoot_Day1/Camera-B/C0001.mov`
    const gone = layout.get(gonePath)!
    await removeOpfsEntry(page, gonePath)
    await traffic.settle()
    const firstRunRequests = traffic.requests.length

    await page.reload()
    await expect(page.getByTestId('folder-title')).toBeVisible()
    await page.getByTestId('download-all').click()
    await waitForOpfs(page, expectedSizes)
    await traffic.settle()
    const secondRun = traffic.requests.slice(firstRunRequests)

    // The truncated file resumed from the bytes already on disk, validated by the ETag.
    const bigReqs = secondRun.filter(
      (r) => r.fileId === big.id && r.method === 'GET'
    )

    expect(bigReqs.length).toBeGreaterThanOrEqual(1)
    expect(bigReqs[0]!.range).toBe(`bytes=${keep}-`)
    expect(bigReqs[0]!.ifRange).toBe(`"${big.sha256}"`)
    expect(bigReqs[0]!.httpStatus).toBe(206)
    expect(await sha256Opfs(page, bigPath)).toBe(big.sha256)
    // The deleted file came back.
    expect(secondRun.some((r) => r.fileId === gone.id)).toBe(true)
    expect(await sha256Opfs(page, gonePath)).toBe(gone.sha256)

    // Complete files were skipped (no request at all).
    const untouched = [...layout.entries()]
      .filter(([p]) => p !== bigPath && p !== gonePath && p !== foreignPath)
      .map(([, f]) => f.id)

    for (const id of untouched) {
      expect(
        secondRun.filter((r) => r.fileId === id),
        `file ${id} must be skipped`
      ).toEqual([])
    }

    // The foreign file is still untouched.
    expect(await sha256Opfs(page, foreignPath)).toBe(foreignSha)
    await recordEvidence(testInfo, 'scenario5-directory-download-skip-resume', {
      picker:
        'MOCKED: window.showDirectoryPicker replaced by an init script that returns a directory in the Origin Private File System (real FileSystemDirectoryHandle / createWritable, real OPFS writes). The native picker dialog is not exercised.',
      fixtures: `small: camera set, ${layout.size} files`,
      firstRunRequests: traffic.requests
        .slice(0, firstRunRequests)
        .map((r) => ({
          fileId: r.fileId,
          method: r.method,
          range: r.range,
          status: r.httpStatus
        })),
      interruptionSimulated: {
        truncated: { path: bigPath, toBytes: keep, fullSize: big.size },
        deleted: gonePath,
        note: 'partial file produced by truncating the committed file (state equivalent to a committed checkpoint); the engine only commits every ≥2 GiB, so a mid-stream kill of a small file leaves no partial bytes'
      },
      secondRunRequests: secondRun.map((r) => ({
        fileId: r.fileId,
        method: r.method,
        range: r.range,
        ifRange: r.ifRange,
        status: r.httpStatus
      })),
      skippedFileIds: untouched,
      resumedFile: {
        id: big.id,
        sha256OnDisk: await sha256Opfs(page, bigPath),
        expected: big.sha256
      },
      foreignFile: {
        path: foreignPath,
        sha256Before: foreignSha,
        sha256After: await sha256Opfs(page, foreignPath),
        klappeCopyWrittenTo: `${root}/Shoot_Day1/Camera-A/C0002 (1).mov`
      },
      result: 'all assertions passed'
    })
  })

  test('a real interruption (tab closed mid-download) is picked up by the next run', async ({
    newContext,
    owner,
    guestApi,
    base,
    fx
  }, testInfo) => {
    test.setTimeout(300_000)

    const folder = await owner.createFolder({
      name: uniqueName('E2E dir interrupt'),
      expiry: { kind: 'days', days: 7 }
    })

    await seedSet(guestApi, folder.code, fx, 'camera')
    const view = await guestApi.share(folder.code)
    const layout = expectedLayout(folder.name, view.files, '')
    const root = diskSafeSegment(folder.name)
    const bigPath = `${root}/Shoot_Day1/Camera-A/C0003.mov`
    const big = layout.get(bigPath)!

    const ctx = await newContext()
    await installOpfsDirectoryPicker(ctx)
    const traffic = DownloadTraffic.attach(ctx)
    // Run 1: the 40 MiB file's response never arrives (held), everything else downloads; then the tab is closed.
    const bigUrl = new RegExp(`/api/s/${folder.code}/files/${big.id}(\\?|$)`)
    const held: import('@playwright/test').Route[] = []
    await ctx.route(bigUrl, (route) => {
      held.push(route)
    })
    const page1 = await ctx.newPage()
    await openShare(page1, new URL(folder.sharePath, base).toString())
    await page1.getByTestId('download-all').click()

    const others = new Map(
      [...layout].filter(([p]) => p !== bigPath).map(([p, f]) => [p, f.size])
    )

    await waitForOpfs(page1, others)
    await pollUntil(async () => (held.length > 0 ? true : undefined), {
      timeout: 30_000,
      message: 'big file request issued'
    })
    await page1.close() // tab closed mid-download
    await ctx.unroute(bigUrl)
    await traffic.settle()
    const run1Count = traffic.requests.length

    // Run 2 in a new tab of the same profile (same OPFS + IndexedDB ownership records).
    const page2 = await ctx.newPage()
    await openShare(page2, new URL(folder.sharePath, base).toString())

    const afterKill =
      (await listOpfs(page2)).find((f) => f.path === bigPath) ?? null

    await page2.getByTestId('download-all').click()
    await waitForOpfs(page2, new Map([...layout].map(([p, f]) => [p, f.size])))
    await traffic.settle()
    const run2 = traffic.requests.slice(run1Count)
    expect(await sha256Opfs(page2, bigPath)).toBe(big.sha256)

    for (const [p, f] of layout) {
      expect(await sha256Opfs(page2, p), p).toBe(f.sha256)
    }

    // Only the interrupted file is fetched again; every completed file is skipped.
    expect([...new Set(run2.map((r) => r.fileId))]).toEqual([big.id])
    await recordEvidence(
      testInfo,
      'scenario5b-directory-download-real-interruption',
      {
        picker: 'MOCKED to OPFS (see scenario5)',
        interruption:
          'run 1: the GET for the 40 MiB file was held by context.route (no response bytes), all other files completed, then the tab was closed',
        bigFileOnDiskAfterKill: afterKill,
        run1Requests: traffic.requests.slice(0, run1Count).map((r) => ({
          fileId: r.fileId,
          range: r.range,
          status: r.httpStatus
        })),
        run2Requests: run2.map((r) => ({
          fileId: r.fileId,
          range: r.range,
          ifRange: r.ifRange,
          status: r.httpStatus
        })),
        finalSha256: {
          [bigPath]: await sha256Opfs(page2, bigPath),
          expected: big.sha256
        },
        result:
          'all assertions passed: completed files skipped (no requests), interrupted file re-fetched and checksum equal'
      }
    )
  })

  test('per-subfolder ↓ writes into a directory named after the subfolder', async ({
    newContext,
    owner,
    guestApi,
    base,
    fx
  }) => {
    const folder = await owner.createFolder({
      name: uniqueName('E2E dir sub'),
      expiry: { kind: 'days', days: 7 }
    })

    await seedSet(guestApi, folder.code, fx, 'camera')
    const view = await guestApi.share(folder.code)
    const prefix = 'Shoot_Day1/Camera-B'
    const layout = expectedLayout('Camera-B', view.files, prefix)
    expect([...layout.keys()]).toEqual([
      'Camera-B/C0001.mov',
      'Camera-B/C0002.mov'
    ])

    const ctx = await newContext()
    await installOpfsDirectoryPicker(ctx)
    const page = await ctx.newPage()
    await openShare(page, new URL(folder.sharePath, base).toString())
    await page
      .locator(`[data-testid="folder-download"][data-prefix="${prefix}"]`)
      .click()

    const listing = await waitForOpfs(
      page,
      new Map([...layout].map(([p, f]) => [p, f.size]))
    )

    expect(listing.map((f) => f.path)).toEqual([...layout.keys()])

    for (const [p, f] of layout) {
      expect(await sha256Opfs(page, p)).toBe(f.sha256)
    }
  })
})
