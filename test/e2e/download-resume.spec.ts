/**
 * Download interrupted and resumed from a nonzero offset.
 *
 * A real streaming download is cut off mid-body (the client aborts after N bytes, the bytes so far
 * are on disk), then resumed with `Range: bytes=N-` + `If-Range: <ETag>`: the server must answer 206
 * with the right Content-Range, and the SHA-256 of the file on disk must equal the original. The
 * client streams to disk (bounded memory); the test records peak heap growth and bytes on disk.
 * Also covers the validators (ETag/Last-Modified, If-Range mismatch → 200, If-None-Match → 304, 416).
 */
import { createWriteStream, statSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import { finished } from 'node:stream/promises'
import { uniqueName } from './helpers/env'
import { recordEvidence } from './helpers/evidence'
import { sha256File } from './helpers/hash'
import { seedFile } from './helpers/seed'
import { expect, test } from './helpers/test'
import { fileRow, openShare, saveDownload } from './helpers/ui'

const MiB = 1024 * 1024

test.describe('download resume', () => {
  test('interrupted stream resumes from a nonzero offset with 206 and the checksum matches', async ({
    owner,
    guestApi,
    fx
  }, testInfo) => {
    test.setTimeout(180_000)
    const src = fx.byUploadPath('camera', 'Shoot_Day1/Camera-A/C0003.mov') // 40 MiB, multipart upload

    const folder = await owner.createFolder({
      name: uniqueName('E2E download resume'),
      expiry: { kind: 'days', days: 7 }
    })

    const file = await seedFile(guestApi, folder.code, fx, src, 'C0003.mov')

    await mkdir(testInfo.outputDir, { recursive: true })
    const target = testInfo.outputPath('C0003.mov.part')
    const rssBefore = process.memoryUsage().rss
    let peakRss = rssBefore

    // 1) Start the download and cut it off after ~13 MiB (not on a part boundary).
    const cutAt = 13 * MiB + 4321
    const ac = new AbortController()
    const first = await guestApi.fetch(file.downloadUrl, { signal: ac.signal })
    expect(first.status).toBe(200)
    expect(first.headers.get('accept-ranges')).toBe('bytes')
    expect(first.headers.get('content-length')).toBe(String(src.size))
    const etag = first.headers.get('etag')
    expect(etag).toBe(`"${src.sha256}"`)
    expect(first.headers.get('last-modified')).toBeTruthy()
    expect(first.headers.get('content-disposition') ?? '').toContain(
      'C0003.mov'
    )
    const out1 = createWriteStream(target)
    let received = 0
    const reader = first.body!.getReader()

    try {
      while (received < cutAt) {
        const { done, value } = await reader.read()

        if (done) {
          break
        }

        const take = Math.min(value.byteLength, cutAt - received)
        out1.write(value.subarray(0, take))
        received += take
        peakRss = Math.max(peakRss, process.memoryUsage().rss)
      }
    } finally {
      ac.abort() // the "network drops"
      await reader.cancel().catch(() => undefined)
      out1.end()
      await finished(out1)
    }

    expect(received).toBe(cutAt)
    expect(statSync(target).size).toBe(cutAt)

    // 2) Resume from the nonzero offset.
    const resumed = await guestApi.fetch(file.downloadUrl, {
      headers: { range: `bytes=${received}-`, 'if-range': etag! }
    })

    expect(resumed.status).toBe(206)
    expect(resumed.headers.get('content-range')).toBe(
      `bytes ${received}-${src.size - 1}/${src.size}`
    )
    expect(resumed.headers.get('content-length')).toBe(
      String(src.size - received)
    )
    expect(resumed.headers.get('etag')).toBe(etag)
    const out2 = createWriteStream(target, { flags: 'a' })
    const r2 = resumed.body!.getReader()

    for (;;) {
      const { done, value } = await r2.read()

      if (done) {
        break
      }

      if (!out2.write(value)) {
        await new Promise((r) => out2.once('drain', r))
      }

      peakRss = Math.max(peakRss, process.memoryUsage().rss)
    }

    out2.end()
    await finished(out2)

    expect(statSync(target).size).toBe(src.size)
    const finalSha = await sha256File(target)
    expect(finalSha).toBe(src.sha256)
    await recordEvidence(testInfo, 'scenario3-download-resume-range', {
      fixtures: `small: ${src.uploadPath} ${src.size} B (seeded through the real upload protocol)`,
      client:
        'Node fetch from the Playwright worker (HTTP level), streamed to disk; not the browser download manager',
      firstRequest: {
        status: first.status,
        contentLength: first.headers.get('content-length'),
        etag,
        acceptRanges: first.headers.get('accept-ranges'),
        abortedAfterBytes: received
      },
      resumeRequest: {
        requestHeaders: { range: `bytes=${received}-`, 'if-range': etag },
        status: resumed.status,
        contentRange: resumed.headers.get('content-range'),
        contentLength: resumed.headers.get('content-length'),
        etag: resumed.headers.get('etag')
      },
      onDiskBytes: statSync(target).size,
      finalSha256: finalSha,
      originalSha256: src.sha256,
      clientRssGrowthMiB: Number(((peakRss - rssBefore) / MiB).toFixed(1)),
      result: 'all assertions passed'
    })
    testInfo.annotations.push({
      type: 'measurement',
      description: `resumed at ${received} B; on disk ${statSync(target).size} B (1× file size); client RSS growth ${((peakRss - rssBefore) / MiB).toFixed(1)} MiB`
    })
  })

  test('validators: stale If-Range → 200 full body, If-None-Match → 304, bad range → 416, HEAD', async ({
    owner,
    guestApi,
    fx
  }) => {
    const src = fx.byUploadPath('camera', 'Shoot_Day1/Camera-A/C0001.mov')

    const folder = await owner.createFolder({
      name: uniqueName('E2E validators'),
      expiry: { kind: 'days', days: 7 }
    })

    const file = await seedFile(guestApi, folder.code, fx, src, 'clip.mov')
    const etag = `"${src.sha256}"`

    const stale = await guestApi.download(file.downloadUrl, {
      range: 'bytes=100-',
      'if-range': `"${'0'.repeat(64)}"`
    })

    expect(stale.status).toBe(200)
    expect(stale.body.length).toBe(src.size)

    const notModified = await guestApi.fetch(file.downloadUrl, {
      headers: { 'if-none-match': `W/"x", ${etag}` }
    })

    expect(notModified.status).toBe(304)
    await notModified.arrayBuffer()

    const unsatisfiable = await guestApi.fetch(file.downloadUrl, {
      headers: { range: `bytes=${src.size}-` }
    })

    expect(unsatisfiable.status).toBe(416)
    expect(unsatisfiable.headers.get('content-range')).toBe(
      `bytes */${src.size}`
    )
    await unsatisfiable.arrayBuffer()

    const suffix = await guestApi.download(file.downloadUrl, {
      range: 'bytes=-1000'
    })

    expect(suffix.status).toBe(206)
    expect(suffix.headers.get('content-range')).toBe(
      `bytes ${src.size - 1000}-${src.size - 1}/${src.size}`
    )
    expect(suffix.body.length).toBe(1000)

    const head = await guestApi.fetch(file.downloadUrl, { method: 'HEAD' })
    expect(head.status).toBe(200)
    expect(head.headers.get('content-length')).toBe(String(src.size))
    expect(head.headers.get('etag')).toBe(etag)
    expect(head.headers.get('content-type')).toBe('application/octet-stream')
  })

  test('the file link is a plain browser download that matches the original', async ({
    owner,
    guestApi,
    guestPage,
    fx,
    base
  }, testInfo) => {
    const src = fx.one('export')

    const folder = await owner.createFolder({
      name: uniqueName('E2E browser download'),
      expiry: { kind: 'days', days: 7 }
    })

    await seedFile(guestApi, folder.code, fx, src)
    await openShare(guestPage, new URL(folder.sharePath, base).toString())

    const link = fileRow(
      guestPage.getByTestId('file-tree'),
      src.uploadPath
    ).getByTestId('file-download')

    const saved = await saveDownload(guestPage, link, testInfo.outputPath('dl'))
    expect(saved.sha256).toBe(src.sha256)
  })
})
