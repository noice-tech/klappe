/**
 * Concurrency: many small files through the bounded upload queue; two guests uploading different
 * trees into one folder at the same time; two guests uploading the SAME multipart file at the same
 * time (one session is shared via resume, exactly one file results, no "(2)").
 */
import { partCountFor } from '../../src/shared/constants'
import { uniqueName } from './helpers/env'
import { recordEvidence } from './helpers/evidence'
import { UploadTraffic } from './helpers/net'
import { expect, test } from './helpers/test'
import {
  chooseFiles,
  chooseFolder,
  expectFileTree,
  openShare,
  waitForUploads
} from './helpers/ui'

test.describe('concurrency', () => {
  test('48 small files in nested folders all arrive intact', async ({
    guestPage,
    owner,
    guestApi,
    base,
    fx
  }) => {
    test.setTimeout(240_000)
    const files = fx.files('many')
    expect(files.length).toBe(48)

    const folder = await owner.createFolder({
      name: uniqueName('E2E many'),
      expiry: { kind: 'days', days: 7 }
    })

    await openShare(guestPage, new URL(folder.sharePath, base).toString())
    await chooseFolder(guestPage, fx.setDir('many'))

    const rows = await waitForUploads(
      guestPage,
      files.map((f) => f.uploadPath)
    )

    expect([...rows.values()].every((r) => r.status === 'done')).toBe(true)

    const view = await guestApi.share(folder.code)
    expect(view.files).toHaveLength(files.length)

    for (const f of files) {
      expect(
        view.files.find((x) => x.path === f.uploadPath)?.sha256,
        f.uploadPath
      ).toBe(f.sha256)
    }

    expect(view.folder.fileCount).toBe(files.length)
    expect(view.folder.usedBytes).toBe(files.reduce((s, f) => s + f.size, 0))
    expect(view.folder.reservedBytes).toBe(0)
    await expectFileTree(
      guestPage,
      files.map((f) => f.uploadPath)
    )
  })

  test('two guests upload different folders at the same time', async ({
    newContext,
    owner,
    guestApi,
    base,
    fx
  }, testInfo) => {
    test.setTimeout(240_000)
    const a = fx.files('concA')
    const b = fx.files('concB')

    const folder = await owner.createFolder({
      name: uniqueName('E2E two guests'),
      expiry: { kind: 'days', days: 7 }
    })

    const url = new URL(folder.sharePath, base).toString()
    const pa = await (await newContext()).newPage()
    const pb = await (await newContext()).newPage()
    await Promise.all([openShare(pa, url), openShare(pb, url)])
    const t0 = Date.now()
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

    const view = await guestApi.share(folder.code)
    expect(view.files.map((f) => f.path).sort()).toEqual(
      [...a, ...b].map((f) => f.uploadPath).sort()
    )

    for (const f of [...a, ...b]) {
      expect(view.files.find((x) => x.path === f.uploadPath)!.sha256).toBe(
        f.sha256
      )
    }

    expect(view.incompleteUploads).toEqual([])
    await recordEvidence(testInfo, 'scenario4-concurrency-two-contexts', {
      fixtures: `small: concurrent-a (${a.length} files) + concurrent-b (${b.length} files)`,
      contexts: 'two separate clean browser contexts, uploads started together',
      elapsedMs: Date.now() - t0,
      serverFiles: view.files.map((f) => ({ path: f.path, sha256: f.sha256 })),
      result: 'all assertions passed'
    })
  })

  test('two guests upload the same multipart file at once → exactly one file', async ({
    newContext,
    owner,
    guestApi,
    base,
    fx
  }, testInfo) => {
    test.setTimeout(300_000)
    const f = fx.one('resume')
    expect(partCountFor(f.size)).toBeGreaterThan(1)

    const folder = await owner.createFolder({
      name: uniqueName('E2E same file twice'),
      expiry: { kind: 'days', days: 7 }
    })

    const url = new URL(folder.sharePath, base).toString()
    const ca = await newContext()
    const cb = await newContext()
    const ta = UploadTraffic.attach(ca)
    const tb = UploadTraffic.attach(cb)
    const pa = await ca.newPage()
    const pb = await cb.newPage()
    await Promise.all([openShare(pa, url), openShare(pb, url)])
    await Promise.all([
      chooseFiles(pa, [fx.abs(f)]),
      chooseFiles(pb, [fx.abs(f)])
    ])

    const [ra, rb] = await Promise.all([
      waitForUploads(pa, [f.uploadPath], 240_000),
      waitForUploads(pb, [f.uploadPath], 240_000)
    ])

    const statuses = [
      ra.get(f.uploadPath)!.status,
      rb.get(f.uploadPath)!.status
    ]

    expect(statuses).toContain('done')

    for (const s of statuses) {
      expect(['done', 'skipped']).toContain(s)
    }

    const view = await guestApi.share(folder.code)
    expect(view.files.map((x) => x.path)).toEqual([f.uploadPath])
    expect(view.files[0]!.sha256).toBe(f.sha256)
    expect(view.incompleteUploads).toEqual([])
    expect(view.folder.reservedBytes).toBe(0)

    // Every part was stored exactly once across both browsers (done parts are never overwritten).
    await Promise.all([ta.settle(), tb.settle()])

    const stored = [...ta.partResponses, ...tb.partResponses].filter(
      (r) => r.httpStatus === 200 && r.result === 'stored'
    )

    expect(
      new Set(stored.map((r) => r.uploadId)).size,
      'both browsers share one upload session'
    ).toBe(1)
    const perPart = new Map<number, number>()

    for (const r of stored) {
      perPart.set(r.partNumber, (perPart.get(r.partNumber) ?? 0) + 1)
    }

    expect([...perPart.keys()].sort((x, y) => x - y)).toEqual(
      Array.from({ length: partCountFor(f.size) }, (_, i) => i + 1)
    )

    for (const [n, count] of perPart) {
      expect(count, `part ${n} stored once`).toBe(1)
    }

    await recordEvidence(testInfo, 'scenario4-concurrency-same-file', {
      fixtures: `small: ${f.uploadPath} ${f.size} B, ${partCountFor(f.size)} parts`,
      uiStatuses: statuses,
      partResponsesA: ta.partResponses.map((r) => ({
        part: r.partNumber,
        http: r.httpStatus,
        result: r.result
      })),
      partResponsesB: tb.partResponses.map((r) => ({
        part: r.partNumber,
        http: r.httpStatus,
        result: r.result
      })),
      storedCountPerPart: Object.fromEntries(perPart),
      serverFiles: view.files.map((x) => ({ path: x.path, sha256: x.sha256 })),
      result: 'all assertions passed'
    })
  })
})
