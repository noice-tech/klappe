/**
 * Downloading a whole delivery, as two stories:
 *  1. ZIP (every browser; Chromium with showDirectoryPicker removed, like Safari/Firefox): "Download
 *     all" and a subfolder's ↓ download archives that are extracted (strict reader, and the system
 *     `unzip` when installed) and compared byte for byte.
 *  2. Directory mode (Chromium only; the picker is mocked to a directory in the Origin Private File
 *     System, the real engine writes through FileSystemDirectoryHandle): a run cut off by closing the
 *     tab is finished by the next run, a foreign file already on disk is never overwritten, a truncated
 *     file is resumed with `Range` + `If-Range`, a deleted one is fetched again, complete files are not
 *     requested, and a subfolder's ↓ writes into a directory named after it.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import type { Page, Route } from '@playwright/test'
import type { FileDto } from '../../src/shared/api'
import {
  assignDiskPaths,
  compareUtf8,
  diskSafeSegment
} from '../../src/shared/paths'
import { uniqueName } from './helpers/env'
import type { Fixtures } from './helpers/fixtures'
import { sha256File, sha256Hex } from './helpers/hash'
import { DownloadTraffic } from './helpers/net'
import {
  installOpfsDirectoryPicker,
  listOpfs,
  pickerCalls,
  removeDirectoryPicker,
  removeOpfsEntry,
  sha256Opfs,
  truncateOpfsFile,
  writeOpfsFile
} from './helpers/opfs'
import { seedSet } from './helpers/seed'
import { expect, test } from './helpers/test'
import { collectZipDownloads, openShare } from './helpers/ui'
import { pollUntil } from './helpers/util'
import { readZip } from './helpers/zip'

/** SHA-256 of every uploaded camera file, by its path in the folder. */
function shaByPath(fx: Fixtures): Map<string, string> {
  return new Map(fx.files('camera').map((f) => [f.uploadPath, f.sha256]))
}

/**
 * Disk paths of a selection: relative to `prefix`, under `root` (the folder or subfolder name), with
 * the engine's naming rules (src/shared/paths.ts).
 */
function layout(
  files: readonly FileDto[],
  prefix: string,
  root: string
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

  return new Map(
    sel.map((s) => [
      root ? `${root}/${names.get(s.id)!}` : names.get(s.id)!,
      s.file
    ])
  )
}

function hasSystemUnzip(): boolean {
  try {
    execFileSync('unzip', ['-v'], { stdio: 'ignore' })

    return true
  } catch {
    return false
  }
}

async function waitForOpfs(
  page: Page,
  expected: ReadonlyMap<string, number>
): Promise<void> {
  await pollUntil(
    async () => {
      const sizes = new Map((await listOpfs(page)).map((f) => [f.path, f.size]))

      return [...expected].every(([p, size]) => sizes.get(p) === size)
        ? true
        : undefined
    },
    { timeout: 120_000, interval: 500, message: 'directory download to finish' }
  )
}

test.describe('download', () => {
  test('ZIP: whole folder and a subfolder, extracted and compared', async ({
    newContext,
    owner,
    guestApi,
    base,
    fx,
    browserName
  }, testInfo) => {
    test.setTimeout(240_000)

    const folder = await owner.createFolder({
      name: uniqueName('E2E zip'),
      expiry: { kind: 'days', days: 7 }
    })

    await seedSet(guestApi, folder.code, fx, 'camera')
    const files = (await guestApi.share(folder.code)).files
    const sha = shaByPath(fx)

    const ctx = await newContext()

    if (browserName === 'chromium') {
      await removeDirectoryPicker(ctx)
    }

    const page = await ctx.newPage()
    await openShare(page, new URL(folder.sharePath, base).toString())
    expect(await page.evaluate(() => 'showDirectoryPicker' in window)).toBe(
      false
    )
    await expect(page.getByTestId('download-all-zip')).toHaveCount(0)

    const all = await collectZipDownloads(
      page,
      page.getByTestId('download-all')
    )

    expect(all).toHaveLength(1)
    const dir = testInfo.outputPath('zip')
    mkdirSync(dir, { recursive: true })
    const zipFile = path.join(dir, 'all.zip')
    await all[0]!.saveAs(zipFile)
    expect(await all[0]!.failure()).toBeNull()
    // EXTERNAL: WebKit's download layer turns spaces in the suggested filename into "_".
    expect(all[0]!.suggestedFilename().replace(/_/g, ' ')).toBe(
      `${folder.name}.zip`
    )

    const manifest = await guestApi.zipManifest(folder.code, '')
    const buf = readFileSync(zipFile)
    expect(buf.length).toBe(manifest.archives[0]!.size)
    const expected = layout(files, '', '')
    const zip = readZip(buf)
    expect(zip.entries.map((e) => e.name)).toEqual([...expected.keys()])

    for (const e of zip.entries) {
      expect(sha256Hex(e.data), e.name).toBe(
        sha.get(expected.get(e.name)!.path)
      )
    }

    expect(zip.entries.map((e) => e.name)).toEqual(
      expect.arrayContaining([
        'Shoot_Day1/Camera-A/C0001.mov',
        'Shoot_Day1/Camera-B/C0001.mov',
        'Shoot_Day1/Audio/Szene_Ü_Straße.wav',
        'Shoot_Day1/A001/GENERAL/INDEX.BIN'
      ])
    )

    if (hasSystemUnzip()) {
      const out = testInfo.outputPath('unzipped')
      mkdirSync(out, { recursive: true })
      execFileSync('unzip', ['-tqq', zipFile])
      execFileSync('unzip', ['-qq', '-o', zipFile, '-d', out])

      for (const [name, f] of expected) {
        expect(
          await sha256File(path.join(out, ...name.split('/'))),
          `unzip: ${name}`
        ).toBe(sha.get(f.path))
      }
    } else {
      testInfo.annotations.push({
        type: 'skipped-check',
        description: 'system unzip not installed'
      })
    }

    const prefix = 'Shoot_Day1/Camera-B'

    const sub = await collectZipDownloads(
      page,
      page.locator(`[data-testid="folder-download"][data-prefix="${prefix}"]`)
    )

    expect(sub).toHaveLength(1)
    expect(sub[0]!.suggestedFilename()).toBe('Camera-B.zip')
    const subFile = path.join(dir, 'camera-b.zip')
    await sub[0]!.saveAs(subFile)
    const subZip = readZip(readFileSync(subFile))
    expect(subZip.entries.map((e) => e.name)).toEqual([
      'Camera-B/C0001.mov',
      'Camera-B/C0002.mov'
    ])

    for (const e of subZip.entries) {
      expect(sha256Hex(e.data), e.name).toBe(sha.get(`Shoot_Day1/${e.name}`))
    }
  })

  test('directory (Chromium): interrupted run finished, foreign file kept, truncated file resumed, subfolder', async ({
    newContext,
    owner,
    guestApi,
    base,
    fx,
    browserName
  }) => {
    test.skip(
      browserName !== 'chromium',
      'directory download needs the File System Access API'
    )
    test.setTimeout(300_000)

    const folder = await owner.createFolder({
      name: uniqueName('E2E dir download'),
      expiry: { kind: 'days', days: 7 }
    })

    await seedSet(guestApi, folder.code, fx, 'camera')
    const files = (await guestApi.share(folder.code)).files
    const sha = shaByPath(fx)
    const root = diskSafeSegment(folder.name)
    const tree = layout(files, '', root)
    const url = new URL(folder.sharePath, base).toString()

    const ctx = await newContext()
    await installOpfsDirectoryPicker(ctx)
    const traffic = DownloadTraffic.attach(ctx)

    const foreignPath = `${root}/Shoot_Day1/Camera-A/C0002.mov`
    const foreignCopy = `${root}/Shoot_Day1/Camera-A/C0002 (1).mov`
    const foreignText = 'not from klappe — must survive\n'
    const bigPath = `${root}/Shoot_Day1/Camera-A/C0003.mov`
    const big = tree.get(bigPath)!

    const finalSizes = new Map<string, number>()

    for (const [p, f] of tree) {
      finalSizes.set(p === foreignPath ? foreignCopy : p, f.size)
    }

    finalSizes.set(foreignPath, Buffer.byteLength(foreignText))

    const bigUrl = new RegExp(`/api/s/${folder.code}/files/${big.id}(\\?|$)`)
    const held: Route[] = []
    await ctx.route(bigUrl, (route) => {
      held.push(route)
    })
    const page1 = await ctx.newPage()
    await openShare(page1, url)
    await writeOpfsFile(page1, foreignPath, foreignText)
    const foreignSha = await sha256Opfs(page1, foreignPath)
    await page1.getByTestId('download-all').click()
    await expect(page1.getByTestId('download-panel')).toBeVisible()
    expect(await pickerCalls(page1)).toBe(1)
    await waitForOpfs(
      page1,
      new Map([...finalSizes].filter(([p]) => p !== bigPath))
    )
    await pollUntil(async () => (held.length > 0 ? true : undefined), {
      timeout: 30_000,
      message: 'the big file request'
    })
    await page1.close()
    await ctx.unroute(bigUrl)
    await traffic.settle()
    const run1 = traffic.requests.length

    const page = await ctx.newPage()
    await openShare(page, url)
    await page.getByTestId('download-all').click()
    await waitForOpfs(page, finalSizes)
    await traffic.settle()
    expect([
      ...new Set(traffic.requests.slice(run1).map((r) => r.fileId))
    ]).toEqual([big.id])
    expect((await listOpfs(page)).map((f) => f.path).sort()).toEqual(
      [...finalSizes.keys()].sort()
    )

    for (const [p, f] of tree) {
      expect(
        await sha256Opfs(page, p === foreignPath ? foreignCopy : p),
        p
      ).toBe(sha.get(f.path))
    }

    expect(await sha256Opfs(page, foreignPath)).toBe(foreignSha)
    expect(
      (await listOpfs(page)).find(
        (f) => f.path === `${root}/Shoot_Day1/A001/GENERAL/INDEX.BIN`
      )?.size
    ).toBe(0)

    const keep = 10 * 1024 * 1024 + 7
    await truncateOpfsFile(page, bigPath, keep)
    const gonePath = `${root}/Shoot_Day1/Camera-B/C0001.mov`
    const gone = tree.get(gonePath)!
    await removeOpfsEntry(page, gonePath)
    const run2 = traffic.requests.length
    await page.reload()
    await expect(page.getByTestId('folder-title')).toBeVisible()
    await page.getByTestId('download-all').click()
    await waitForOpfs(page, finalSizes)
    await traffic.settle()
    const run3 = traffic.requests.slice(run2)

    const bigReqs = run3.filter(
      (r) => r.fileId === big.id && r.method === 'GET'
    )

    expect(bigReqs.length).toBeGreaterThanOrEqual(1)
    expect(bigReqs[0]).toMatchObject({
      range: `bytes=${keep}-`,
      ifRange: `"${big.id}"`,
      httpStatus: 206
    })
    expect(await sha256Opfs(page, bigPath)).toBe(sha.get(big.path))
    expect(await sha256Opfs(page, gonePath)).toBe(sha.get(gone.path))
    expect([...new Set(run3.map((r) => r.fileId))].sort()).toEqual(
      [big.id, gone.id].sort()
    )
    expect(await sha256Opfs(page, foreignPath)).toBe(foreignSha)

    const prefix = 'Shoot_Day1/Camera-B'
    const subTree = layout(files, prefix, 'Camera-B')
    expect([...subTree.keys()]).toEqual([
      'Camera-B/C0001.mov',
      'Camera-B/C0002.mov'
    ])
    await page
      .locator(`[data-testid="folder-download"][data-prefix="${prefix}"]`)
      .click()
    await waitForOpfs(page, new Map([...subTree].map(([p, f]) => [p, f.size])))

    for (const [p, f] of subTree) {
      expect(await sha256Opfs(page, p), p).toBe(sha.get(f.path))
    }
  })
})
