import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'
import type {
  FileDto,
  InitUploadResponse,
  PartUploadResponse,
  ShareViewDto,
  UploadSessionDto
} from '../../src/shared/api'
import { MiB, SHA256_EMPTY } from '../../src/shared/constants'
import {
  api,
  bytes,
  createFolder,
  direct,
  errorCode,
  init,
  initBody,
  jsonOf,
  login,
  meteredDb,
  partBytes,
  prepare,
  putPart,
  md5Hex,
  sha256Hex,
  uploadFile,
  type Meter,
  type Prepared
} from './api-support'

const LM = 1_700_000_000_000

let cookie: string

/** 32 MiB + 5 bytes → 3 parts of 16 MiB, 16 MiB, 5 B. */
let big: Prepared

beforeAll(async () => {
  cookie = await login()
  big = await prepare(bytes(32 * MiB + 5, 42))
  expect(big.partCount).toBe(3)
  expect(big.partSize).toBe(16 * MiB)
})

async function initJson(
  code: string,
  body: Parameters<typeof init>[1]
): Promise<{ status: number; body: InitUploadResponse }> {
  const res = await init(code, body)

  return { status: res.status, body: await jsonOf<InitUploadResponse>(res) }
}

function complete(code: string, id: string, sha256: string, crc32: number) {
  return api(`/api/s/${code}/uploads/${id}/complete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sha256, crc32 })
  })
}

describe('single-part uploads', () => {
  it('uploads and completes in one PUT, including a 0-byte file', async () => {
    const f = await createFolder(cookie, 'Single')
    const p = await prepare(bytes(1000, 7))
    const r = await initJson(f.code, initBody(p, 'Card/clip.xml', LM))
    expect(r.status).toBe(201)

    if (r.body.action !== 'upload') {
      throw new Error('expected upload')
    }

    expect(r.body.upload).toMatchObject({
      partCount: 1,
      partSize: 16 * MiB,
      renamed: false,
      doneParts: []
    })

    const put = await putPart(f.code, r.body.upload.id, 1, p.data, p.sha256, {
      crc: p.crc32
    })

    expect(put.status).toBe(200)
    const body = await jsonOf<PartUploadResponse>(put)
    expect(body).toMatchObject({
      partNumber: 1,
      status: 'stored',
      doneParts: 1,
      doneBytes: 1000
    })
    expect(body.file).toMatchObject({
      path: 'Card/clip.xml',
      size: 1000,
      sha256: p.sha256,
      crc32: p.crc32,
      lastModified: LM,
      renamedFrom: null
    })

    const empty = await prepare(new Uint8Array(0))
    expect(empty.sha256).toBe(SHA256_EMPTY)
    const e = await initJson(f.code, initBody(empty, 'Card/empty.txt', LM))

    if (e.body.action !== 'upload') {
      throw new Error('expected upload')
    }

    const put0 = await putPart(
      f.code,
      e.body.upload.id,
      1,
      new Uint8Array(0),
      SHA256_EMPTY,
      { crc: 0 }
    )

    expect(put0.status).toBe(200)
    expect((await jsonOf<PartUploadResponse>(put0)).file).toMatchObject({
      size: 0,
      sha256: SHA256_EMPTY
    })

    const view = await jsonOf<ShareViewDto>(await api(`/api/s/${f.code}`))
    expect(view.files.map((x) => x.path)).toEqual([
      'Card/clip.xml',
      'Card/empty.txt'
    ])
    expect(view.incompleteUploads).toEqual([])
    expect(view.folder).toMatchObject({
      usedBytes: 1000,
      reservedBytes: 0,
      fileCount: 2
    })
  })

  it('validates headers, hashes and fingerprints', async () => {
    const f = await createFolder(cookie, 'Single Errors')
    const p = await prepare(bytes(500, 8))
    const noHash = await init(f.code, initBody(p, 'x.bin', LM, false))
    expect(noHash.status).toBe(400)
    expect(await errorCode(noHash)).toBe('HASH_REQUIRED')
    const r = await initJson(f.code, initBody(p, 'x.bin', LM))

    if (r.body.action !== 'upload') {
      throw new Error('expected upload')
    }

    const id = r.body.upload.id

    const cases: [Response, number, string][] = [
      [await putPart(f.code, id, 1, p.data, p.sha256), 400, 'HASH_REQUIRED'],
      [
        await putPart(f.code, id, 2, p.data, p.sha256, { crc: p.crc32 }),
        400,
        'PART_OUT_OF_RANGE'
      ],
      [
        await putPart(f.code, id, 1, p.data.subarray(1), p.sha256, {
          crc: p.crc32
        }),
        400,
        'PART_SIZE_MISMATCH'
      ],
      [
        await putPart(f.code, id, 1, p.data, 'xyz', { crc: p.crc32 }),
        400,
        'PART_HASH_MISSING'
      ],
      [
        await putPart(f.code, id, 1, p.data, 'a'.repeat(64), { crc: p.crc32 }),
        409,
        'FINGERPRINT_MISMATCH'
      ],
      [
        await putPart(f.code, 'nonexistentuploadid0', 1, p.data, p.sha256, {
          crc: p.crc32
        }),
        404,
        'UPLOAD_NOT_FOUND'
      ]
    ]

    for (const [res, status, code] of cases) {
      expect(res.status).toBe(status)
      expect(await errorCode(res)).toBe(code)
    }

    // Wrong bytes with the session's hash: R2 rejects the checksum → 422 and nothing is stored.
    const wrong = bytes(500, 9)

    const mismatch = await putPart(f.code, id, 1, wrong, p.sha256, {
      crc: p.crc32
    })

    expect(mismatch.status).toBe(422)
    expect(await errorCode(mismatch)).toBe('PART_HASH_MISMATCH')
    expect(
      (await jsonOf<ShareViewDto>(await api(`/api/s/${f.code}`))).files
    ).toEqual([])
  })

  it('stays within the D1 write budget (init + PUT ≤ 12 rows, ≤ 10 D1 calls each)', async () => {
    const f = await createFolder(cookie, 'Budget Single')
    const p = await prepare(bytes(2000, 10))
    const m1: Meter = { calls: 0, rowsWritten: 0 }

    const res = await direct(
      `/api/s/${f.code}/uploads`,
      { method: 'POST', body: JSON.stringify(initBody(p, 'budget.bin', LM)) },
      { DB: meteredDb(env.DB, m1) }
    )

    const up = (await jsonOf<InitUploadResponse>(res)) as Extract<
      InitUploadResponse,
      { action: 'upload' }
    >

    const m2: Meter = { calls: 0, rowsWritten: 0 }

    const put = await direct(
      `/api/s/${f.code}/uploads/${up.upload.id}/parts/1`,
      {
        method: 'PUT',
        body: p.data,
        headers: {
          'x-part-sha256': p.sha256,
          'x-file-crc32': String(p.crc32),
          'x-upload-client': 'c1'
        }
      },
      { DB: meteredDb(env.DB, m2) }
    )

    expect(put.status).toBe(200)
    expect(m1.rowsWritten).toBeGreaterThan(0)
    expect(m1.rowsWritten + m2.rowsWritten).toBeLessThanOrEqual(12)
    expect(m1.calls).toBeLessThanOrEqual(10)
    expect(m2.calls).toBeLessThanOrEqual(10)
  })
})

describe('multipart uploads', () => {
  it('uploads 3 parts, resumes, is idempotent, and completes once', async () => {
    const f = await createFolder(cookie, 'Multi')
    const r = await initJson(f.code, initBody(big, 'A001/clip.mov', LM, false))
    expect(r.status).toBe(201)

    if (r.body.action !== 'upload') {
      throw new Error('expected upload')
    }

    const id = r.body.upload.id

    const p1 = await putPart(
      f.code,
      id,
      1,
      partBytes(big, 1),
      big.partHashes[0]!
    )

    expect(await jsonOf<PartUploadResponse>(p1)).toEqual({
      partNumber: 1,
      status: 'stored',
      doneParts: 1,
      doneBytes: 16 * MiB
    })

    // Resume from scratch: init again matches the session.
    const again = await initJson(
      f.code,
      initBody(big, 'A001/clip.mov', LM, false)
    )

    expect(again.status).toBe(200)

    if (again.body.action !== 'upload') {
      throw new Error('expected upload')
    }

    expect(again.body.resumed).toBe(true)
    expect(again.body.upload).toMatchObject({
      id,
      doneParts: [1],
      donePartSha256: [big.partHashes[0]],
      partSize: 16 * MiB,
      doneBytes: 16 * MiB
    })

    // Sending a done part again: already_done without reading the body.
    const dup = await putPart(
      f.code,
      id,
      1,
      partBytes(big, 1),
      big.partHashes[0]!
    )

    expect((await jsonOf<PartUploadResponse>(dup)).status).toBe('already_done')

    // Complete too early.
    const early = await complete(f.code, id, big.sha256, big.crc32)
    expect(early.status).toBe(409)

    const earlyBody = (await early.json()) as {
      error: { code: string; details: { missing: number[] } }
    }

    expect(earlyBody.error).toMatchObject({
      code: 'PARTS_MISSING',
      details: { missing: [2, 3] }
    })

    for (const n of [2, 3]) {
      const res = await putPart(
        f.code,
        id,
        n,
        partBytes(big, n),
        big.partHashes[n - 1]!
      )

      expect(res.status).toBe(200)
      await res.arrayBuffer()
    }

    const status = await jsonOf<UploadSessionDto>(
      await api(`/api/s/${f.code}/uploads/${id}`)
    )

    expect(status.doneParts).toEqual([1, 2, 3])

    const missingHash = await api(`/api/s/${f.code}/uploads/${id}/complete`, {
      method: 'POST',
      body: '{}'
    })

    expect(missingHash.status).toBe(400)
    expect(await errorCode(missingHash)).toBe('HASH_REQUIRED')

    const done = await complete(f.code, id, big.sha256, big.crc32)
    expect(done.status).toBe(200)
    const file = (await jsonOf<{ file: FileDto }>(done)).file
    expect(file).toMatchObject({
      path: 'A001/clip.mov',
      size: big.data.length,
      sha256: big.sha256,
      crc32: big.crc32
    })
    const again2 = await complete(f.code, id, big.sha256, big.crc32)
    expect(again2.status).toBe(200)
    expect((await jsonOf<{ file: FileDto }>(again2)).file.id).toBe(file.id)

    const obj = await env.FILES.get(`f/${f.id}/${id}`)
    expect(await sha256Hex(new Uint8Array(await obj!.arrayBuffer()))).toBe(
      big.sha256
    )

    // Reselection of the completed file resolves to skip without a whole-file hash.
    const resel = await initJson(
      f.code,
      initBody(big, 'A001/clip.mov', LM, false)
    )

    expect(resel.body).toMatchObject({ action: 'skip', file: { id: file.id } })

    // Other mtime, same size, no sha256 → hash_required; with the sha256 → skip.
    const other = await initJson(
      f.code,
      initBody(big, 'A001/clip.mov', LM + 1, false)
    )

    expect(other.body).toEqual({
      action: 'hash_required',
      existingFileId: file.id
    })

    const hashed = await initJson(
      f.code,
      initBody(big, 'a001/CLIP.mov', LM + 1, true)
    )

    expect(hashed.body).toMatchObject({ action: 'skip', file: { id: file.id } })
  })

  it('requires the part MD5, and never overwrites a done part', async () => {
    // The MD5 itself is checked against R2's part ETag, which only real R2 sets to the MD5 (the local
    // emulator returns random ETags): see part-etag.test.ts and the live check in docs/TESTING.md.
    const f = await createFolder(cookie, 'Multi Errors')
    const r = await initJson(f.code, initBody(big, 'm.mov', LM, false))

    if (r.body.action !== 'upload') {
      throw new Error('expected upload')
    }

    const id = r.body.upload.id
    const corrupt = new Uint8Array(partBytes(big, 2))
    corrupt[100] = corrupt[100]! ^ 0xff

    for (const md5 of [null, 'xyz']) {
      const bad = await putPart(
        f.code,
        id,
        2,
        partBytes(big, 2),
        big.partHashes[1]!,
        { md5 }
      )

      expect(bad.status).toBe(400)
      expect(await errorCode(bad)).toBe('PART_HASH_MISSING')
    }

    const status = await jsonOf<UploadSessionDto>(
      await api(`/api/s/${f.code}/uploads/${id}`)
    )

    expect(status.doneParts).toEqual([])

    const claims = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM upload_parts WHERE upload_id = ?'
    )
      .bind(id)
      .first<{ n: number }>()

    expect(claims!.n).toBe(0)

    const ok = await putPart(
      f.code,
      id,
      2,
      partBytes(big, 2),
      big.partHashes[1]!
    )

    expect(ok.status).toBe(200)

    const conflict = await putPart(
      f.code,
      id,
      2,
      corrupt,
      await sha256Hex(corrupt)
    )

    expect(conflict.status).toBe(409)
    expect(await errorCode(conflict)).toBe('PART_CONFLICT')

    const fp = await putPart(
      f.code,
      id,
      1,
      partBytes(big, 2),
      big.partHashes[1]!
    )

    expect(fp.status).toBe(409)
    expect(await errorCode(fp)).toBe('FINGERPRINT_MISMATCH')
  })

  it('refuses a foreign live claim and lets the same client take its own claim over', async () => {
    const f = await createFolder(cookie, 'Claims')
    const r = await initJson(f.code, initBody(big, 'c.mov', LM, false))

    if (r.body.action !== 'upload') {
      throw new Error('expected upload')
    }

    const id = r.body.upload.id
    await env.DB.prepare(
      "INSERT INTO upload_parts (upload_id, part_number, state, claim, claim_client, claimed_at, sha256, size) VALUES (?, 2, 'pending', 'tok', 'tab-a', ?, ?, ?)"
    )
      .bind(id, Date.now(), big.partHashes[1], 16 * MiB)
      .run()

    const foreign = await putPart(
      f.code,
      id,
      2,
      partBytes(big, 2),
      big.partHashes[1]!,
      { client: 'tab-b' }
    )

    expect(foreign.status).toBe(409)
    expect(await errorCode(foreign)).toBe('PART_IN_PROGRESS')

    const own = await putPart(
      f.code,
      id,
      2,
      partBytes(big, 2),
      big.partHashes[1]!,
      { client: 'tab-a' }
    )

    expect(own.status).toBe(200)
    expect((await jsonOf<PartUploadResponse>(own)).status).toBe('stored')
  })

  it('answers 404 when the session disappears while a part streams', async () => {
    const f = await createFolder(cookie, 'Gone Mid Part')
    const r = await initJson(f.code, initBody(big, 'g.mov', LM, false))

    if (r.body.action !== 'upload') {
      throw new Error('expected upload')
    }

    const id = r.body.upload.id
    const data = partBytes(big, 2)
    let sent = false

    const source = new ReadableStream<Uint8Array>({
      async pull(ctl) {
        if (!sent) {
          sent = true
          ctl.enqueue(data.subarray(0, MiB))

          return
        }

        await env.DB.prepare('DELETE FROM uploads WHERE id = ?').bind(id).run()
        ctl.enqueue(data.subarray(MiB))
        ctl.close()
      }
    })

    // A real request body has a known length (Content-Length); give the test stream one too.
    const fixed = new FixedLengthStream(data.length)
    void source.pipeTo(fixed.writable)
    const body = fixed.readable

    const res = await api(`/api/s/${f.code}/uploads/${id}/parts/2`, {
      method: 'PUT',
      headers: {
        'x-part-sha256': big.partHashes[1]!,
        'x-part-md5': await md5Hex(partBytes(big, 2)),
        'x-upload-client': 'c',
        'content-length': String(data.length)
      },
      body,
      duplex: 'half'
    } as RequestInit)

    expect(res.status).toBe(404)
    expect(await errorCode(res)).toBe('UPLOAD_NOT_FOUND')
  })

  it('a multipart part PUT writes at most 3 rows', async () => {
    const f = await createFolder(cookie, 'Budget Multi')
    const r = await initJson(f.code, initBody(big, 'b.mov', LM, false))

    if (r.body.action !== 'upload') {
      throw new Error('expected upload')
    }

    const m: Meter = { calls: 0, rowsWritten: 0 }

    const res = await direct(
      `/api/s/${f.code}/uploads/${r.body.upload.id}/parts/2`,
      {
        method: 'PUT',
        body: partBytes(big, 2),
        headers: {
          'x-part-sha256': big.partHashes[1]!,
          'x-part-md5': await md5Hex(partBytes(big, 2)),
          'x-upload-client': 'c'
        }
      },
      { DB: meteredDb(env.DB, m) }
    )

    expect(res.status).toBe(200)
    expect(m.rowsWritten).toBeGreaterThanOrEqual(3)
    expect(m.rowsWritten).toBeLessThanOrEqual(3)
    expect(m.calls).toBeLessThanOrEqual(10)
  })

  it('R2 dropping the multipart upload → 410 and the session is removed', async () => {
    const f = await createFolder(cookie, 'Storage Expired')
    const r = await initJson(f.code, initBody(big, 'e.mov', LM, false))

    if (r.body.action !== 'upload') {
      throw new Error('expected upload')
    }

    const row = await env.DB.prepare(
      'SELECT r2_key, r2_upload_id FROM uploads WHERE id = ?'
    )
      .bind(r.body.upload.id)
      .first<{ r2_key: string; r2_upload_id: string }>()

    await env.FILES.resumeMultipartUpload(
      row!.r2_key,
      row!.r2_upload_id
    ).abort()

    const res = await putPart(
      f.code,
      r.body.upload.id,
      2,
      partBytes(big, 2),
      big.partHashes[1]!
    )

    expect(res.status).toBe(410)
    expect(await errorCode(res)).toBe('UPLOAD_STORAGE_EXPIRED')
    expect(
      (await api(`/api/s/${f.code}/uploads/${r.body.upload.id}`)).status
    ).toBe(404)
  })

  it('a retried complete after R2 already completed returns the file', async () => {
    const f = await createFolder(cookie, 'Retried Complete')
    const r = await initJson(f.code, initBody(big, 'r.mov', LM, false))

    if (r.body.action !== 'upload') {
      throw new Error('expected upload')
    }

    const id = r.body.upload.id

    for (let n = 1; n <= 3; n++) {
      await (
        await putPart(f.code, id, n, partBytes(big, n), big.partHashes[n - 1]!)
      ).arrayBuffer()
    }

    const row = await env.DB.prepare(
      'SELECT r2_key, r2_upload_id FROM uploads WHERE id = ?'
    )
      .bind(id)
      .first<{ r2_key: string; r2_upload_id: string }>()

    const parts = await env.DB.prepare(
      'SELECT part_number AS partNumber, etag FROM upload_parts WHERE upload_id = ? ORDER BY part_number'
    )
      .bind(id)
      .all<R2UploadedPart>()

    await env.FILES.resumeMultipartUpload(
      row!.r2_key,
      row!.r2_upload_id
    ).complete(parts.results)
    const res = await complete(f.code, id, big.sha256, big.crc32)
    expect(res.status).toBe(200)
    expect((await jsonOf<{ file: FileDto }>(res)).file.size).toBe(
      big.data.length
    )
  })

  it('complete after abort → 404 without a file row, and the R2 work is queued', async () => {
    const f = await createFolder(cookie, 'Abort Race')
    const r = await initJson(f.code, initBody(big, 'a.mov', LM, false))

    if (r.body.action !== 'upload') {
      throw new Error('expected upload')
    }

    const id = r.body.upload.id

    for (let n = 1; n <= 3; n++) {
      await (
        await putPart(f.code, id, n, partBytes(big, n), big.partHashes[n - 1]!)
      ).arrayBuffer()
    }

    expect(
      (await api(`/api/s/${f.code}/uploads/${id}`, { method: 'DELETE' })).status
    ).toBe(204)
    expect(
      (await api(`/api/s/${f.code}/uploads/${id}`, { method: 'DELETE' })).status
    ).toBe(204)
    const res = await complete(f.code, id, big.sha256, big.crc32)
    expect(res.status).toBe(404)
    expect(await errorCode(res)).toBe('UPLOAD_NOT_FOUND')

    const files = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM files WHERE folder_id = ?'
    )
      .bind(f.id)
      .first<{ n: number }>()

    expect(files!.n).toBe(0)

    const queued = await env.DB.prepare(
      'SELECT r2_upload_id FROM r2_deletions WHERE r2_key = ?'
    )
      .bind(`f/${f.id}/${id}`)
      .first<{ r2_upload_id: string | null }>()

    expect(queued!.r2_upload_id).not.toBeNull()
  })

  it('returns the stored part size on resume and refuses a non-standard size for new sessions', async () => {
    const f = await createFolder(cookie, 'Stored Part Size')
    const z = 32 * MiB
    const first = await sha256Hex(big.data.subarray(0, z))
    const last = await sha256Hex(big.data.subarray(z))

    const body = {
      clientPath: 's.mov',
      size: big.data.length,
      lastModified: LM,
      firstPartSha256: first,
      lastPartSha256: last,
      partSize: z
    }

    const fresh = await init(f.code, body)
    expect(fresh.status).toBe(400)
    expect(
      ((await fresh.json()) as { error: { details: { field: string } } }).error
        .details.field
    ).toBe('partSize')
    const now = Date.now()
    await env.DB.prepare(
      `INSERT INTO uploads (id, folder_id, path, path_fold, client_path, size, last_modified, part_size, part_count,
        first_part_sha256, last_part_sha256, r2_key, r2_upload_id, created_at, updated_at)
       VALUES ('legacysession0000000', ?, 's.mov', 's.mov', 's.mov', ?, ?, ?, 2, ?, ?, ?, 'mpu', ?, ?)`
    )
      .bind(
        f.id,
        big.data.length,
        LM,
        z,
        first,
        last,
        `f/${f.id}/legacysession0000000`,
        now,
        now
      )
      .run()
    const resumed = await initJson(f.code, body)
    expect(resumed.body).toMatchObject({
      action: 'upload',
      resumed: true,
      upload: { id: 'legacysession0000000', partSize: z, partCount: 2 }
    })
  })

  it('two concurrent inits of the same new file share one session', async () => {
    const f = await createFolder(cookie, 'Concurrent Init')

    const [a, b] = await Promise.all([
      initJson(f.code, initBody(big, 'same.mov', LM, false)),
      initJson(f.code, initBody(big, 'same.mov', LM, false))
    ])

    if (a.body.action !== 'upload' || b.body.action !== 'upload') {
      throw new Error('expected upload')
    }

    expect(a.body.upload.id).toBe(b.body.upload.id)
    expect([a.status, b.status].sort()).toEqual([200, 201])

    const n = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM uploads WHERE folder_id = ?'
    )
      .bind(f.id)
      .first<{ n: number }>()

    expect(n!.n).toBe(1)
  })
})

describe('collisions, quota, scoping', () => {
  it('renames different content to (2), (3) and folds case; rejects a file used as a folder', async () => {
    const f = await createFolder(cookie, 'Collisions')
    await uploadFile(f.code, 'A001/Clip.MOV', bytes(100, 1))
    const second = await uploadFile(f.code, 'A001/Clip.MOV', bytes(100, 2))
    expect(second).toMatchObject({
      path: 'A001/Clip (2).MOV',
      renamedFrom: 'A001/Clip.MOV'
    })
    const third = await uploadFile(f.code, 'A001/Clip.MOV', bytes(101, 3))
    expect(third.path).toBe('A001/Clip (3).MOV')
    const caseOnly = await uploadFile(f.code, 'a001/clip.mov', bytes(102, 4))
    expect(caseOnly.path).toBe('a001/clip (4).mov')
    const dup = await uploadFile(f.code, 'A001/Clip.MOV', bytes(100, 1))
    expect(dup.path).toBe('A001/Clip.MOV')

    const p = await prepare(bytes(10, 5))
    const clash = await init(f.code, initBody(p, 'A001/Clip.MOV/inner.txt', LM))
    expect(clash.status).toBe(400)
    expect(
      (
        (await clash.json()) as {
          error: { code: string; details: { reason: string } }
        }
      ).error
    ).toMatchObject({
      code: 'INVALID_PATH',
      details: { reason: 'dir_file_clash' }
    })
    // A file named like an existing directory gets renamed.
    const asDir = await uploadFile(f.code, 'A001', bytes(10, 6))
    expect(asDir.path).toBe('A001 (2)')
    const invalid = await init(f.code, initBody(p, '../etc/passwd', LM))
    expect(invalid.status).toBe(400)
    expect(await errorCode(invalid)).toBe('INVALID_PATH')
  })

  it('skips a reselected file that was stored under a renamed path (no new copy, no second upload)', async () => {
    const f = await createFolder(cookie, 'Renamed Reselection')
    // The studio's file occupies the path; the guest's different file is renamed to "(2)".
    await uploadFile(f.code, 'Card/clip.mov', bytes(64, 11))
    const guest = await uploadFile(f.code, 'Card/clip.mov', big.data, LM + 1)
    expect(guest).toMatchObject({
      path: 'Card/clip (2).mov',
      renamedFrom: 'Card/clip.mov'
    })

    // Reselection: same fingerprint, no whole-file hash → skip at once, pointing at the renamed copy.
    const again = await initJson(
      f.code,
      initBody(big, 'Card/clip.mov', LM + 1, false)
    )

    expect(again.status).toBe(200)
    expect(again.body).toMatchObject({
      action: 'skip',
      file: { id: guest.id, path: 'Card/clip (2).mov' }
    })

    // Same bytes with another mtime: hash_required, then skip by sha256.
    const touched = await initJson(
      f.code,
      initBody(big, 'Card/clip.mov', LM + 2, false)
    )

    expect(touched.body).toMatchObject({
      action: 'hash_required',
      existingFileId: guest.id
    })

    const hashed = await initJson(
      f.code,
      initBody(big, 'Card/clip.mov', LM + 2, true)
    )

    expect(hashed.body).toMatchObject({
      action: 'skip',
      file: { id: guest.id }
    })

    // Single-part renamed copy: sha256 sent at init → skip.
    await uploadFile(f.code, 'Card/note.txt', bytes(10, 12))
    const small = await uploadFile(f.code, 'Card/note.txt', bytes(20, 13))
    expect(small.path).toBe('Card/note (2).txt')
    const p = await prepare(bytes(20, 13))
    const re = await initJson(f.code, initBody(p, 'Card/note.txt', LM))
    expect(re.body).toMatchObject({ action: 'skip', file: { id: small.id } })

    const n = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM files WHERE folder_id = ?'
    )
      .bind(f.id)
      .first<{ n: number }>()

    expect(n!.n).toBe(4)

    const u = await env.DB.prepare(
      "SELECT COUNT(*) AS n FROM uploads WHERE folder_id = ? AND status = 'active'"
    )
      .bind(f.id)
      .first<{ n: number }>()

    expect(u!.n).toBe(0)
  })

  it('reserves quota at init and releases it on abort', async () => {
    const f = await createFolder(cookie, 'Quota', { quotaBytes: 1000 })
    const a = await prepare(bytes(600, 1))
    const b = await prepare(bytes(600, 2))
    const ra = await initJson(f.code, initBody(a, 'a.bin', LM))

    if (ra.body.action !== 'upload') {
      throw new Error('expected upload')
    }

    const over = await init(f.code, initBody(b, 'b.bin', LM))
    expect(over.status).toBe(507)
    expect(await errorCode(over)).toBe('QUOTA_FOLDER')
    expect(
      (await jsonOf<ShareViewDto>(await api(`/api/s/${f.code}`))).folder
        .reservedBytes
    ).toBe(600)
    expect(
      (
        await api(`/api/s/${f.code}/uploads/${ra.body.upload.id}`, {
          method: 'DELETE'
        })
      ).status
    ).toBe(204)
    expect(
      (await jsonOf<ShareViewDto>(await api(`/api/s/${f.code}`))).folder
        .reservedBytes
    ).toBe(0)
    expect((await init(f.code, initBody(b, 'b.bin', LM))).status).toBe(201)
  })

  it("another folder's code cannot touch upload ids", async () => {
    const a = await createFolder(cookie, 'Up Scope A')
    const b = await createFolder(cookie, 'Up Scope B')
    const p = await prepare(bytes(100, 11))
    const r = await initJson(a.code, initBody(p, 'x.bin', LM))

    if (r.body.action !== 'upload') {
      throw new Error('expected upload')
    }

    const id = r.body.upload.id
    expect((await api(`/api/s/${b.code}/uploads/${id}`)).status).toBe(404)
    expect(
      (await putPart(b.code, id, 1, p.data, p.sha256, { crc: p.crc32 })).status
    ).toBe(404)
    expect((await complete(b.code, id, p.sha256, p.crc32)).status).toBe(404)
    expect(
      (await api(`/api/s/${b.code}/uploads/${id}`, { method: 'DELETE' })).status
    ).toBe(204)
    expect((await api(`/api/s/${a.code}/uploads/${id}`)).status).toBe(200)
  })

  it('marks owner uploads', async () => {
    const f = await createFolder(cookie, 'Owner Upload')

    const file = await uploadFile(f.code, 'export.mov', bytes(50, 12), LM, {
      cookie
    })

    expect(file.uploadedByOwner).toBe(true)
    const guest = await uploadFile(f.code, 'guest.mov', bytes(50, 13))
    expect(guest.uploadedByOwner).toBe(false)
  })
})
