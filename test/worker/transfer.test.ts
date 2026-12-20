/**
 * A guest sends files into a folder and the owner downloads them: upload, skip, rename, resume,
 * integrity checks, quota, single-file and ZIP downloads, deletes.
 */
import { env } from 'cloudflare:test'
import { expect, it } from 'vitest'
import type {
  FileDto,
  FolderSummaryDto,
  ShareViewDto,
  ZipManifestDto
} from '../../src/shared/api'
import { MiB } from '../../src/shared/constants'
import {
  bytes,
  bytesOf,
  call,
  combinedCrc,
  crc32,
  expectError,
  init,
  login,
  putPart,
  upload
} from './client'

const view = async (code: string) =>
  (await call(`/api/s/${code}`)).body as ShareViewDto

/** Names and sizes of a stored ZIP's entries, read from its central directory. */
function zipEntries(
  zip: Uint8Array
): { name: string; size: number; crc: number }[] {
  const dv = new DataView(zip.buffer, zip.byteOffset, zip.byteLength)
  let eocd = zip.length - 22

  while (dv.getUint32(eocd, true) !== 0x06054b50) {
    eocd--
  }

  let count = dv.getUint16(eocd + 10, true)
  let pos = dv.getUint32(eocd + 16, true)

  if (pos === 0xffffffff || count === 0xffff) {
    const z64 = Number(dv.getBigUint64(eocd - 20 + 8, true))
    count = Number(dv.getBigUint64(z64 + 32, true))
    pos = Number(dv.getBigUint64(z64 + 48, true))
  }

  const out = []

  for (let i = 0; i < count; i++) {
    expect(dv.getUint32(pos, true)).toBe(0x02014b50)
    const nameLen = dv.getUint16(pos + 28, true)
    const extraLen = dv.getUint16(pos + 30, true)
    const commentLen = dv.getUint16(pos + 32, true)
    out.push({
      name: new TextDecoder().decode(
        zip.subarray(pos + 46, pos + 46 + nameLen)
      ),
      size: dv.getUint32(pos + 24, true),
      crc: dv.getUint32(pos + 16, true)
    })
    pos += 46 + nameLen + extraLen + commentLen
  }

  return out
}

it('transfer: a guest uploads a camera card, the owner downloads it', async () => {
  const cookie = await login()

  const folder = (
    await call('/api/admin/folders', {
      method: 'POST',
      cookie,
      json: { name: 'Shoot', quotaBytes: 64 * MiB, anyoneWithLink: true }
    })
  ).body as FolderSummaryDto

  const { code } = folder

  const clip = bytes(300_000, 7)
  const a = await upload(code, 'Day 1/A001.mov', clip)
  expect(a.skipped).toBe(false)
  expect(a.file).toMatchObject({
    path: 'Day 1/A001.mov',
    size: clip.length,
    crc32: crc32(clip),
    uploader: { kind: 'link', name: null, you: false }
  })

  const full = await bytesOf(a.file.downloadUrl)
  expect(full.status).toBe(200)
  expect(full.bytes).toEqual(clip)
  expect(full.headers.get('content-disposition')).toContain('A001.mov')

  const range = await bytesOf(a.file.downloadUrl, {
    headers: { range: 'bytes=1000-1999' }
  })

  expect(range.status).toBe(206)
  expect(range.headers.get('content-range')).toBe(
    `bytes 1000-1999/${clip.length}`
  )
  expect(range.bytes).toEqual(clip.subarray(1000, 2000))

  const preview = await bytesOf(`${a.file.downloadUrl}?preview=1`, {
    headers: { range: 'bytes=1000-1999' }
  })

  expect(preview.status).toBe(206)
  expect(preview.bytes).toEqual(range.bytes)
  expect(full.headers.get('content-type')).toBe('application/octet-stream')
  expect(preview.headers.get('content-type')).toBe('video/quicktime')
  expect(preview.headers.get('cache-control')).toContain('no-store')

  const page = (
    await upload(code, 'page.html', new TextEncoder().encode('<h1>hi</h1>'))
  ).file

  const pagePreview = await bytesOf(`${page.downloadUrl}?preview=1`)
  expect(pagePreview.headers.get('content-type')).toBe(
    'application/octet-stream'
  )

  await call(`/api/s/${code}/files/delete`, {
    method: 'POST',
    cookie,
    json: { ids: [page.id] }
  })

  for (const { headers } of [preview, pagePreview]) {
    expect(headers.get('content-disposition')).toMatch(/^attachment;/)
    expect(headers.get('content-security-policy')).toContain('sandbox')
    expect(headers.get('x-content-type-options')).toBe('nosniff')
  }

  const etag = full.headers.get('etag')!
  expect(
    (await bytesOf(a.file.downloadUrl, { headers: { 'if-none-match': etag } }))
      .status
  ).toBe(304)
  expect(
    (
      await bytesOf(a.file.downloadUrl, {
        headers: { range: 'bytes=999999999-' }
      })
    ).status
  ).toBe(416)

  expect((await upload(code, 'Day 1/A001.mov', clip)).skipped).toBe(true)

  const retake = bytes(1000, 8)
  const b = await upload(code, 'Day 1/A001.mov', retake, 1_700_000_999_000)
  expect(b.file).toMatchObject({
    path: 'Day 1/A001 (2).mov',
    renamedFrom: 'Day 1/A001.mov'
  })
  expect(
    (await upload(code, 'Day 1/A001.mov', retake, 1_700_000_999_000)).skipped
  ).toBe(true)

  expect(
    (await upload(code, 'Day 1/notes/empty.txt', new Uint8Array(0))).file
  ).toMatchObject({ size: 0, crc32: 0 })

  const big = bytes(17 * MiB + 4321, 9)
  const first = (await init(code, 'Day 2/B001.mov', big.length)).body
  expect(first.action).toBe('upload')
  const s = first.upload
  expect(s).toMatchObject({ path: 'Day 2/B001.mov', partCount: 2, parts: [] })
  expect((await putPart(code, s, big, 2)).status).toBe(200)

  let v = await view(code)
  expect(v.incompleteUploads).toMatchObject([
    { id: s.id, clientPath: 'Day 2/B001.mov', size: big.length }
  ])
  expect(v.folder.reservedBytes).toBe(big.length)

  const again = (await init(code, 'Day 2/B001.mov', big.length)).body
  expect(again.upload.id).toBe(s.id)
  expect(again.upload.parts).toEqual([
    { partNumber: 2, crc32: crc32(big.subarray(s.partSize)) }
  ])

  expectError(
    await call(`/api/s/${code}/uploads/${s.id}/complete`, {
      method: 'POST',
      json: { crc32: 1 }
    }),
    409,
    'PARTS_MISSING'
  )
  expectError(
    await putPart(code, s, big.subarray(0, 10), 1),
    400,
    'PART_SIZE_MISMATCH'
  )
  expectError(
    await call(`/api/s/${code}/uploads/${s.id}/parts/3`, {
      method: 'PUT',
      headers: { 'x-part-md5': '0'.repeat(32), 'x-part-crc32': '0' },
      body: 'x'
    }),
    400,
    'PART_OUT_OF_RANGE'
  )
  expectError(
    await putPart(code, s, big, 1, { md5: 'nope' }),
    400,
    'BAD_REQUEST'
  )

  expect((await putPart(code, s, big, 1)).status).toBe(200)

  const crcs = new Map([
    [1, crc32(big.subarray(0, s.partSize))],
    [2, crc32(big.subarray(s.partSize))]
  ])

  expect(combinedCrc(s, crcs)).toBe(crc32(big))

  const done = await call(`/api/s/${code}/uploads/${s.id}/complete`, {
    method: 'POST',
    json: { crc32: combinedCrc(s, crcs) }
  })

  expect(done.status).toBe(200)
  const bigFile = done.body.file as FileDto
  expect(bigFile).toMatchObject({
    path: 'Day 2/B001.mov',
    size: big.length,
    crc32: crc32(big)
  })
  expect((await bytesOf(bigFile.downloadUrl)).bytes).toEqual(big)
  expect(
    (
      await call(`/api/s/${code}/uploads/${s.id}/complete`, {
        method: 'POST',
        json: { crc32: 1 }
      })
    ).body.file.id
  ).toBe(bigFile.id)

  const bad = (await init(code, 'Day 2/corrupt.wav', 5000)).body.upload
  expectError(
    await putPart(code, bad, bytes(5000, 3), 1, { md5: 'f'.repeat(32) }),
    422,
    'PART_HASH_MISMATCH'
  )

  expect(
    (await call(`/api/s/${code}/uploads/${bad.id}`, { method: 'DELETE' }))
      .status
  ).toBe(204)
  v = await view(code)
  expect(v.incompleteUploads).toEqual([])
  expect(v.folder.reservedBytes).toBe(0)

  expectError(await init(code, '../etc/passwd', 10), 400, 'INVALID_PATH')
  expectError(await init(code, 'x.bin', 2e13), 400, 'FILE_TOO_LARGE')
  expectError(await init(code, 'huge.bin', 60 * MiB), 507, 'QUOTA_FOLDER')
  expectError(await init('zzzzzzzzzzzz', 'a.bin', 1), 404, 'LINK_INVALID')

  v = await view(code)
  expect(v.files.map((f) => f.path)).toEqual([
    'Day 1/A001 (2).mov',
    'Day 1/A001.mov',
    'Day 1/notes/empty.txt',
    'Day 2/B001.mov'
  ])
  expect(v.folder.usedBytes).toBe(clip.length + retake.length + big.length)

  const manifest = (await call(`/api/s/${code}/zip`)).body as ZipManifestDto
  expect(manifest).toMatchObject({
    prefix: '',
    fileCount: 4,
    totalFileBytes: v.folder.usedBytes
  })
  expect(manifest.archives).toHaveLength(1)

  const zip = await bytesOf(manifest.archives[0]!.url)
  expect(zip.status).toBe(200)
  expect(zip.bytes.length).toBe(manifest.archives[0]!.size)
  expect(zip.headers.get('etag')).toBe(manifest.archives[0]!.etag)
  expect(zipEntries(zip.bytes)).toEqual(
    expect.arrayContaining([
      { name: 'Day 1/A001.mov', size: clip.length, crc: crc32(clip) },
      { name: 'Day 2/B001.mov', size: big.length, crc: crc32(big) }
    ])
  )

  const tail = await bytesOf(manifest.archives[0]!.url, {
    headers: { range: `bytes=${zip.bytes.length - 100}-` }
  })

  expect(tail.status).toBe(206)
  expect(tail.bytes).toEqual(zip.bytes.subarray(zip.bytes.length - 100))

  const day1 = (await call(`/api/s/${code}/zip?prefix=Day%201`))
    .body as ZipManifestDto

  expect(day1.fileCount).toBe(3)
  const day1Zip = await bytesOf(day1.archives[0]!.url)
  expect(
    zipEntries(day1Zip.bytes)
      .map((e) => e.name)
      .sort()
  ).toEqual(['Day 1/A001 (2).mov', 'Day 1/A001.mov', 'Day 1/notes/empty.txt'])

  const mine = (await init(code, 'From owner/brief.pdf', 10, undefined, cookie))
    .body.upload

  const own = await putPart(code, mine, bytes(10, 4), 1, { cookie })
  expect((own.body.file as FileDto).uploader).toEqual({
    kind: 'team',
    name: 'Owner',
    you: true
  })

  const del = await call(
    `/api/admin/folders/${folder.id}/files/${bigFile.id}`,
    { method: 'DELETE', cookie }
  )

  expect(del.status).toBe(204)
  expectError(await call(bigFile.downloadUrl), 404, 'FILE_NOT_FOUND')
  expect((await view(code)).folder.usedBytes).toBe(
    clip.length + retake.length + 10
  )

  expect(
    (
      await call(`/api/admin/folders/${folder.id}`, {
        method: 'DELETE',
        cookie
      })
    ).status
  ).toBe(204)
  expectError(await call(a.file.downloadUrl), 404, 'LINK_INVALID')
  expect(
    await env.DB.prepare('SELECT count(*) AS n FROM files').first('n')
  ).toBe(0)
})

it('delete: a guest deletes only their own uploads, the owner any file', async () => {
  const owner = await login()

  const { id, code } = (
    await call('/api/admin/folders', {
      method: 'POST',
      cookie: owner,
      json: { name: 'Corrections', anyoneWithLink: true }
    })
  ).body as FolderSummaryDto

  const visit = async () => {
    const header = (await call(`/api/s/${code}`)).headers.get('set-cookie')!
    expect(header).toMatch(/HttpOnly/i)

    return header.split(';')[0]!
  }

  const remove = (ids: string[], cookie?: string) =>
    call(`/api/s/${code}/files/delete`, {
      method: 'POST',
      cookie,
      json: { ids }
    })

  const [anna, ben] = [await visit(), await visit()]
  expect(anna).not.toBe(ben)

  const clip = bytes(1000, 1)
  const a = (await upload(code, 'a.mov', clip, undefined, anna)).file
  const b = (await upload(code, 'b.mov', bytes(900, 2), undefined, ben)).file
  const big = bytes(17 * MiB, 3)
  const c = (await upload(code, 'c.mov', big, undefined, anna)).file

  const o = (
    await upload(code, 'o.mov', bytes(800, 4), undefined, `${owner}; ${anna}`)
  ).file

  expect([a, b, c, o].map((f) => f.canDelete)).toEqual([true, true, true, true])

  const deletable = async (cookie?: string) =>
    (
      (await call(`/api/s/${code}`, { cookie })).body as ShareViewDto
    ).files.flatMap((f) => (f.canDelete ? [f.path] : []))

  expect(await deletable(anna)).toEqual(['a.mov', 'c.mov'])
  expect(await deletable(ben)).toEqual(['b.mov'])
  expect(await deletable()).toEqual([])
  expect(await deletable(owner)).toEqual(['a.mov', 'b.mov', 'c.mov', 'o.mov'])

  expect(
    (await upload(code, 'a.mov', clip, undefined, ben)).file
  ).toMatchObject({ id: a.id, canDelete: false })

  for (const [ids, cookie] of [
    [[a.id], ben],
    [[a.id], undefined],
    [[o.id], anna],
    [[a.id, b.id], anna]
  ] as const) {
    expectError(await remove([...ids], cookie), 403, 'FILE_NOT_YOURS')
  }

  expectError(await remove([], owner), 400, 'BAD_REQUEST')
  expect((await view(code)).files).toHaveLength(4)

  const other = (
    await call('/api/admin/folders', {
      method: 'POST',
      cookie: owner,
      json: { name: 'Other', anyoneWithLink: true }
    })
  ).body as FolderSummaryDto

  const elsewhere = (await upload(other.code, 'x.mov', bytes(10, 5))).file
  expect((await remove([elsewhere.id], owner)).status).toBe(204)
  expect((await view(other.code)).files).toHaveLength(1)

  expect((await remove([a.id, c.id], anna)).status).toBe(204)
  expect((await remove([a.id], anna)).status).toBe(204)
  expectError(await call(a.downloadUrl), 404, 'FILE_NOT_FOUND')
  expect((await view(code)).folder.usedBytes).toBe(b.size + o.size)

  const again = await upload(code, 'a.mov', clip, undefined, anna)
  expect(again).toMatchObject({ skipped: false, file: { path: 'a.mov' } })

  expect((await remove([b.id, o.id], owner)).status).toBe(204)
  expect((await view(code)).files.map((f) => f.path)).toEqual(['a.mov'])

  await env.DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500)
     INSERT INTO files (id, folder_id, path, path_fold, size, crc32, last_modified, r2_key, created_at)
     SELECT 'aaaaaaaaaaaaaaaaa' || replace(replace(printf('%03d', i), '0', 'x'), '1', 'y'),
       ?, 'bulk/' || i, 'bulk/' || i, 1, 0, 0, 'bulk/' || i, 0 FROM n`
  )
    .bind(id)
    .run()
  const bulk = (await view(code)).files.filter((f) => f.path !== 'a.mov')
  expect(bulk).toHaveLength(500)
  const ids = bulk.map((f) => f.id)
  expectError(await remove(ids, anna), 403, 'FILE_NOT_YOURS')
  expectError(await remove([...ids, a.id], owner), 400, 'BAD_REQUEST')
  expect((await remove(ids, owner)).status).toBe(204)
  expect((await view(code)).files.map((f) => f.path)).toEqual(['a.mov'])
})
