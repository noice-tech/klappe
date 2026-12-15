/**
 * ZIP fallback ("Download all" in Safari/Firefox; forced in Chromium by removing
 * showDirectoryPicker). The archive the browser downloads is validated by extracting it with Node
 * (strict structural parse + CRC-32 + SHA-256 of every entry) and, when available, with the system
 * `unzip`. The HTTP layer is checked too: manifest size/ETag, ranges stitched together == full body,
 * stale `v` → 412 ZIP_CHANGED, subfolder archives contain the subfolder itself.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { assignDiskPaths, compareUtf8 } from '../../src/shared/paths'
import type { FileDto } from '../../src/shared/api'
import { errorCodeOf } from './helpers/api'
import { uniqueName } from './helpers/env'
import { recordEvidence } from './helpers/evidence'
import { sha256File, sha256Hex } from './helpers/hash'
import { removeDirectoryPicker } from './helpers/opfs'
import { seedSet } from './helpers/seed'
import { expect, test } from './helpers/test'
import { collectZipDownloads, openShare } from './helpers/ui'
import { readZip } from './helpers/zip'

function systemUnzip(): boolean {
  try {
    execFileSync('unzip', ['-v'], { stdio: 'ignore' })

    return true
  } catch {
    return false
  }
}

/** Expected entry name → sha256 for a selection (the ZIP's entry naming rules). */
function expectedEntries(
  files: readonly FileDto[],
  prefix: string
): Map<string, string> {
  const selected = files
    .filter((f) => prefix === '' || f.path.startsWith(prefix + '/'))
    .sort((a, b) => compareUtf8(a.path, b.path))

  const lastSeg = prefix.split('/').pop() ?? ''

  const rel = selected.map((f) => ({
    id: f.id,
    path:
      prefix === '' ? f.path : `${lastSeg}/${f.path.slice(prefix.length + 1)}`,
    sha: f.sha256
  }))

  const names = assignDiskPaths(rel)

  return new Map(rel.map((r) => [names.get(r.id)!, r.sha]))
}

test.describe('ZIP download', () => {
  test('Download all as ZIP: extract and compare every file', async ({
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
    const view = await guestApi.share(folder.code)

    const ctx = await newContext()

    if (browserName === 'chromium') {
      await removeDirectoryPicker(ctx)
    }

    const page = await ctx.newPage()
    await openShare(page, new URL(folder.sharePath, base).toString())
    expect(await page.evaluate(() => 'showDirectoryPicker' in window)).toBe(
      false
    )

    const downloads = await collectZipDownloads(
      page,
      page.getByTestId('download-all')
    )

    expect(downloads).toHaveLength(1)
    const dir = testInfo.outputPath('zip')
    mkdirSync(dir, { recursive: true })
    const zipFile = path.join(dir, 'all.zip')
    await downloads[0]!.saveAs(zipFile)
    expect(await downloads[0]!.failure()).toBeNull()

    // Manifest agrees with what the browser got. (WebKit's download layer turns spaces into "_".)
    const manifest = await guestApi.zipManifest(folder.code, '')
    expect(manifest.archives).toHaveLength(1)
    expect(manifest.archives[0]!.filename).toBe(`${folder.name}.zip`)
    expect(downloads[0]!.suggestedFilename().replace(/_/g, ' ')).toBe(
      `${folder.name}.zip`
    )
    const buf = readFileSync(zipFile)
    expect(buf.length).toBe(manifest.archives[0]!.size)
    expect(manifest.fileCount).toBe(view.files.length)

    // Extract with Node and compare.
    const zip = readZip(buf)
    const expected = expectedEntries(view.files, '')
    expect(zip.entries.map((e) => e.name)).toEqual([...expected.keys()]) // UTF-8 path order (all < 4 GiB)

    for (const e of zip.entries) {
      expect(sha256Hex(e.data), e.name).toBe(expected.get(e.name))
    }

    // Duplicate basenames in different folders stay distinct; the NFD fixture arrives as NFC.
    expect(zip.entries.map((e) => e.name)).toEqual(
      expect.arrayContaining([
        'Shoot_Day1/Camera-A/C0001.mov',
        'Shoot_Day1/Camera-B/C0001.mov'
      ])
    )
    expect(
      zip.entries.some((e) => e.name === 'Shoot_Day1/Audio/Szene_Ü_Straße.wav')
    ).toBe(true)

    // Extract with the system unzip as an independent implementation.
    let unzipEvidence: Record<string, unknown> = { available: false }

    if (systemUnzip()) {
      const out = testInfo.outputPath('unzipped')
      mkdirSync(out, { recursive: true })
      execFileSync('unzip', ['-qq', '-o', zipFile, '-d', out])
      execFileSync('unzip', ['-tqq', zipFile])

      for (const [name, sha] of expected) {
        expect(
          await sha256File(path.join(out, ...name.split('/'))),
          `unzip: ${name}`
        ).toBe(sha)
      }

      unzipEvidence = {
        available: true,
        version: execFileSync('unzip', ['-v']).toString().split('\n')[0],
        testOutput: execFileSync('unzip', ['-t', zipFile])
          .toString()
          .split('\n')
          .slice(-3)
          .join('\n')
          .trim(),
        listing: execFileSync('unzip', ['-Z1', zipFile])
          .toString()
          .trim()
          .split('\n')
      }
    } else {
      testInfo.annotations.push({
        type: 'skipped-check',
        description:
          'system unzip not installed; validated with the Node reader only'
      })
    }

    await recordEvidence(testInfo, 'scenario6-zip-fallback', {
      fixtures: `small: camera set, ${view.files.length} files`,
      how:
        browserName === 'chromium'
          ? 'Chromium with showDirectoryPicker removed (forces the ZIP path)'
          : `${browserName}: ZIP is the native path (no File System Access)`,
      browserDownload: {
        suggestedFilename: downloads[0]!.suggestedFilename(),
        bytes: buf.length,
        manifestSize: manifest.archives[0]!.size,
        sha256: sha256Hex(buf)
      },
      nodeReader: zip.entries.map((e) => ({
        name: e.name,
        size: e.data.length,
        sha256: sha256Hex(e.data),
        expected: expected.get(e.name)
      })),
      systemUnzip: unzipEvidence,
      result: 'all assertions passed: every path preserved, every sha256 equal'
    })
  })

  test('per-subfolder ZIP contains the subfolder itself', async ({
    newContext,
    owner,
    guestApi,
    base,
    fx,
    browserName
  }, testInfo) => {
    const folder = await owner.createFolder({
      name: uniqueName('E2E zip sub'),
      expiry: { kind: 'days', days: 7 }
    })

    await seedSet(guestApi, folder.code, fx, 'camera')
    const view = await guestApi.share(folder.code)
    const prefix = 'Shoot_Day1/Camera-B'

    const ctx = await newContext()

    if (browserName === 'chromium') {
      await removeDirectoryPicker(ctx)
    }

    const page = await ctx.newPage()
    await openShare(page, new URL(folder.sharePath, base).toString())

    const trigger = page.locator(
      `[data-testid="folder-download"][data-prefix="${prefix}"]`
    )

    const downloads = await collectZipDownloads(page, trigger)
    expect(downloads).toHaveLength(1)
    const zipFile = testInfo.outputPath('camera-b.zip')
    await downloads[0]!.saveAs(zipFile)
    expect(downloads[0]!.suggestedFilename()).toBe('Camera-B.zip')
    const zip = readZip(readFileSync(zipFile))
    const expected = expectedEntries(view.files, prefix)
    expect(zip.entries.map((e) => e.name)).toEqual([...expected.keys()])
    expect([...expected.keys()]).toEqual([
      'Camera-B/C0001.mov',
      'Camera-B/C0002.mov'
    ])

    for (const e of zip.entries) {
      expect(sha256Hex(e.data)).toBe(expected.get(e.name))
    }
  })

  test('HTTP: archive ranges stitch to the full body; stale v → 412', async ({
    owner,
    guestApi,
    fx
  }) => {
    const folder = await owner.createFolder({
      name: uniqueName('E2E zip ranges'),
      expiry: { kind: 'days', days: 7 }
    })

    await seedSet(guestApi, folder.code, fx, 'camera')
    const manifest = await guestApi.zipManifest(folder.code, '')
    const archive = manifest.archives[0]!

    const full = await guestApi.download(archive.url)
    expect(full.status).toBe(200)
    expect(full.headers.get('content-type')).toBe('application/zip')
    expect(full.headers.get('etag')).toBe(archive.etag)
    expect(full.headers.get('accept-ranges')).toBe('bytes')
    expect(full.body.length).toBe(archive.size)
    readZip(full.body)

    // Resume an "interrupted" ZIP download at awkward offsets (inside headers, inside data, in the CD).
    const cuts = [
      0,
      37,
      Math.floor(archive.size / 3),
      Math.floor(archive.size / 2) + 11,
      archive.size - 30,
      archive.size
    ]

    const pieces: Buffer[] = []

    for (let i = 0; i < cuts.length - 1; i++) {
      const start = cuts[i]!
      const end = cuts[i + 1]! - 1

      const r = await guestApi.download(archive.url, {
        range: `bytes=${start}-${end}`,
        'if-range': archive.etag
      })

      expect(r.status).toBe(206)
      expect(r.headers.get('content-range')).toBe(
        `bytes ${start}-${end}/${archive.size}`
      )
      pieces.push(r.body)
    }

    expect(sha256Hex(Buffer.concat(pieces))).toBe(sha256Hex(full.body))

    // A date never validates an archive resume (If-Range accepts only the ETag) → full 200.
    const dated = await guestApi.download(archive.url, {
      range: 'bytes=10-',
      'if-range': new Date().toUTCString()
    })

    expect(dated.status).toBe(200)
    expect(dated.body.length).toBe(archive.size)

    // A stale versioned URL never splices two different archives.
    const stale = archive.url.replace(
      /([?&]v=)[0-9a-f]{32}/,
      `$1${'0'.repeat(32)}`
    )

    expect(stale).not.toBe(archive.url)
    const r412 = await guestApi.json('GET', stale)
    expect(r412.status).toBe(412)
    expect(errorCodeOf(r412.body)).toBe('ZIP_CHANGED')

    // Adding a file changes the archive (new ETag) and invalidates the old versioned URL.
    await guestApi.uploadBytes(
      folder.code,
      'late-addition.txt',
      new TextEncoder().encode('late\n'),
      Date.UTC(2026, 0, 1)
    )
    const after = await guestApi.zipManifest(folder.code, '')
    expect(after.archives[0]!.etag).not.toBe(archive.etag)
    const old = await guestApi.json('GET', archive.url)
    expect(old.status).toBe(412)
  })
})
