import { env } from 'cloudflare:test'
import { Hono } from 'hono'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ZipManifestDto } from '../../src/shared/api'
import type { AppEnv } from '../../src/worker/env'
import { ApiError, errorResponse } from '../../src/worker/lib/errors'
import type { FolderRow, ShareContext } from '../../src/worker/types'
import {
  handleZipDownload,
  handleZipManifest,
  setZipMaxFilesPerArchiveForTesting
} from '../../src/worker/zip'
import {
  buildLayout,
  cdChunks,
  computeLayout,
  type ZipEntryInput,
  type ZipLayoutCore
} from '../../src/worker/zip/layout'
import {
  checkSourceObject,
  streamZipRange,
  type ZipObjectSource
} from '../../src/worker/zip/stream'

// ---- helpers -------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)

  for (let n = 0; n < 256; n++) {
    let c = n

    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }

    t[n] = c >>> 0
  }

  return t
})()

function crc32(b: Uint8Array): number {
  let c = 0xffffffff

  for (let i = 0; i < b.length; i++) {
    c = CRC_TABLE[(c ^ b[i]!) & 0xff]! ^ (c >>> 8)
  }

  return (c ^ 0xffffffff) >>> 0
}

let seed = 12345

function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n)

  for (let i = 0; i < n; i++) {
    seed ^= seed << 13
    seed ^= seed >>> 17
    seed ^= seed << 5
    b[i] = seed & 0xff
  }

  return b
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0))
  let o = 0

  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }

  return out
}

function bodyStream(bytes: Uint8Array, chunk = 7): ReadableStream<Uint8Array> {
  let p = 0

  return new ReadableStream({
    pull(ctrl) {
      if (p >= bytes.length) {
        return ctrl.close()
      }

      ctrl.enqueue(bytes.slice(p, p + chunk))
      p += chunk
    }
  })
}

/** In-memory ZipObjectSource with optional faults and a request log. */
function fakeSource(
  objects: Map<string, Uint8Array>,
  fault?: (key: string) => 'missing' | 'wrong-size' | 'wrong-range' | null
) {
  const log: { key: string; offset: number; length: number }[] = []

  const source: ZipObjectSource = {
    async get(key, { range }) {
      log.push({ key, ...range })
      const f = fault?.(key) ?? null
      const obj = objects.get(key)

      if (!obj || f === 'missing') {
        return null
      }

      const slice = obj.subarray(range.offset, range.offset + range.length)

      return {
        size: f === 'wrong-size' ? obj.length + 1 : obj.length,
        range:
          f === 'wrong-range'
            ? { offset: range.offset, length: range.length - 1 }
            : range,
        body: bodyStream(slice)
      } as unknown as R2ObjectBody
    }
  }

  return { source, log }
}

interface ParsedEntry {
  name: string
  size: number
  crc32: number
  data: Uint8Array
}

/** Minimal full-archive parser (structure is covered in depth by zip-layout.test.ts). */
function parseZip(bytes: Uint8Array): ParsedEntry[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const e = bytes.length - 22
  expect(v.getUint32(e, true)).toBe(0x06054b50)
  const count = v.getUint16(e + 10, true)
  const cdSize = v.getUint32(e + 12, true)
  let p = v.getUint32(e + 16, true)
  expect(p + cdSize).toBe(e)
  const out: ParsedEntry[] = []

  for (let i = 0; i < count; i++) {
    expect(v.getUint32(p, true)).toBe(0x02014b50)
    const crc = v.getUint32(p + 16, true)
    const size = v.getUint32(p + 24, true)
    const nlen = v.getUint16(p + 28, true)
    const xlen = v.getUint16(p + 30, true)
    const lfh = v.getUint32(p + 42, true)
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nlen))
    expect(v.getUint32(lfh, true)).toBe(0x04034b50)

    const dataAt =
      lfh + 30 + v.getUint16(lfh + 26, true) + v.getUint16(lfh + 28, true)

    const data = bytes.subarray(dataAt, dataAt + size)
    expect(crc32(data)).toBe(crc)
    out.push({ name, size, crc32: crc, data })
    p += 46 + nlen + xlen
  }

  return out
}

// ---- streamZipRange ---------------------------------------------------------------------------

describe('streamZipRange', () => {
  const files: [string, number][] = [
    ['a.txt', 100],
    ['empty', 0],
    ['dir/b.bin', 5000],
    ['dir/c.bin', 1],
    ['z.bin', 3333]
  ]

  const objects = new Map<string, Uint8Array>()

  const entries: ZipEntryInput[] = files.map(([name, size]) => {
    const data = randomBytes(size)
    objects.set(`k/${name}`, data)

    return {
      name,
      size,
      crc32: crc32(data),
      lastModified: Date.UTC(2026, 1, 2, 3, 4, 5),
      key: `k/${name}`
    }
  })

  const layout = computeLayout(entries, { timezone: 'Europe/Berlin' })

  async function read(
    l: ZipLayoutCore,
    src: ZipObjectSource,
    a: number,
    b: number
  ): Promise<Uint8Array> {
    const { readable, done } = streamZipRange(l, src, a, b)

    const [buf] = await Promise.all([
      new Response(readable).arrayBuffer(),
      done
    ])

    return new Uint8Array(buf)
  }

  it('full range is a valid archive and opens one ranged get per non-empty file', async () => {
    const { source, log } = fakeSource(objects)
    const full = await read(layout, source, 0, layout.total - 1)
    expect(full.length).toBe(layout.total)
    const parsed = parseZip(full)
    expect(parsed.map((p) => p.name)).toEqual(files.map(([n]) => n))
    parsed.forEach((p, i) =>
      expect(p.data).toEqual(objects.get(`k/${files[i]![0]}`))
    )
    expect(log.map((l) => l.key)).toEqual([
      'k/a.txt',
      'k/dir/b.bin',
      'k/dir/c.bin',
      'k/z.bin'
    ])
    expect(log.every((l) => l.offset === 0)).toBe(true)
  })

  it('arbitrary ranges stitched together equal the full body', async () => {
    const { source } = fakeSource(objects)
    const full = await read(layout, source, 0, layout.total - 1)

    const cuts = [
      0,
      1,
      29,
      30,
      31,
      139,
      140,
      4000,
      5200,
      5201,
      layout.cdOffset - 1,
      layout.cdOffset + 50,
      layout.total - 22,
      layout.total
    ]

    const parts: Uint8Array[] = []

    for (let i = 0; i + 1 < cuts.length; i++) {
      parts.push(await read(layout, source, cuts[i]!, cuts[i + 1]! - 1))
    }

    expect(concat(parts)).toEqual(full)

    for (let n = 0; n < 40; n++) {
      const a = Math.floor(Math.random() * layout.total)
      const b = a + Math.floor(Math.random() * (layout.total - a))
      expect(await read(layout, source, a, b)).toEqual(full.subarray(a, b + 1))
    }
  })

  it('a range inside one data segment requests exactly that slice', async () => {
    const { source, log } = fakeSource(objects)

    const seg = layout.segments.find(
      (s) => s.kind === 'data' && layout.entries[s.entry]!.name === 'dir/b.bin'
    )!

    const out = await read(layout, source, seg.start + 10, seg.start + 19)
    expect(out).toEqual(objects.get('k/dir/b.bin')!.subarray(10, 20))
    expect(log).toEqual([{ key: 'k/dir/b.bin', offset: 10, length: 10 }])
  })

  it('a range in the central directory touches no storage', async () => {
    const { source, log } = fakeSource(objects)
    const out = await read(layout, source, layout.cdOffset, layout.total - 1)
    expect(out.length).toBe(layout.total - layout.cdOffset)
    expect(log).toEqual([])
  })

  for (const fault of ['missing', 'wrong-size', 'wrong-range'] as const) {
    it(`errors the stream (never pads) when an object is ${fault}`, async () => {
      const { source } = fakeSource(objects, (k) =>
        k === 'k/dir/c.bin' ? fault : null
      )

      const { readable, done } = streamZipRange(
        layout,
        source,
        0,
        layout.total - 1
      )

      await expect(new Response(readable).arrayBuffer()).rejects.toThrow()
      await expect(done).rejects.toThrow(/dir\/c\.bin|entry 3/)
    })
  }

  it('rejects ranges outside the archive', () => {
    const { source } = fakeSource(objects)
    expect(() => streamZipRange(layout, source, 0, layout.total)).toThrow(
      RangeError
    )
    expect(() => streamZipRange(layout, source, 5, 4)).toThrow(RangeError)
  })

  it('checkSourceObject accepts an unechoed range only for whole-object reads', () => {
    const o = (size: number, range?: unknown) =>
      ({
        size,
        range,
        body: bodyStream(new Uint8Array(0))
      }) as unknown as R2ObjectBody

    expect(checkSourceObject(o(10), 10, 0, 10)).toBeNull()
    expect(checkSourceObject(o(10), 10, 2, 8)).not.toBeNull()
    expect(checkSourceObject(o(10, { offset: 2 }), 10, 2, 8)).toBeNull()
    expect(checkSourceObject(o(10, { suffix: 8 }), 10, 2, 8)).toBeNull()
    expect(
      checkSourceObject(o(10, { offset: 2, length: 7 }), 10, 2, 8)
    ).not.toBeNull()
    expect(checkSourceObject(null, 10, 0, 10)).toBe('object missing')
  })
})

// ---- handlers against local D1 + R2 ------------------------------------------------------------

describe('zip handlers (local D1 + R2)', () => {
  const folder: FolderRow = {
    id: 'zipfolder00000000001',
    code: 'zipcode23456',
    name: 'Nordlicht: Project/X',
    slug: 'jade-project-x',
    show_slug: 1,
    expires_at: null,
    quota_bytes: 1e12,
    used_bytes: 0,
    reserved_bytes: 0,
    file_count: 0,
    created_at: 1,
    last_activity_at: 1
  }

  const share: ShareContext = { code: folder.code, folder, isOwner: false }
  const contents = new Map<string, Uint8Array>() // path → bytes
  const ids = new Map<string, string>() // path → id

  const paths = [
    'A001/CLIP/A001C001.MXF',
    'A001/CLIP/A001C002.MXF',
    'A001/CLIP/a:b.txt',
    'A001/CLIP/a_b.txt',
    'A001/empty.txt',
    'A001X/other.txt',
    'Übersicht.pdf'
  ]

  const app = new Hono<AppEnv>()
  app.use('*', async (c, next) => {
    c.set('now', Date.now())
    await next()
  })
  app.get('/api/s/:code/zip', (c) => handleZipManifest(c, share))
  app.get('/api/s/:code/zip/:index', (c) =>
    handleZipDownload(c, share, Number(c.req.param('index')))
  )
  app.onError((err) =>
    err instanceof ApiError
      ? errorResponse(err)
      : new Response(String(err), { status: 500 })
  )

  const call = (path: string, init?: RequestInit) =>
    app.request(`https://klappe.test${path}`, init, env)

  async function insertFile(
    path: string,
    data: Uint8Array | null,
    size = data?.length ?? 0,
    createdAt = 1_700_000_000_000
  ) {
    const id = `f${String(ids.size).padStart(19, '0')}`
    ids.set(path, id)
    const key = `f/${folder.id}/${id}`

    if (data) {
      await env.FILES.put(key, data)
      contents.set(path, data)
    }

    const h = '0'.repeat(64)
    await env.DB.prepare(
      `INSERT INTO files (id, folder_id, path, path_fold, size, sha256, crc32, last_modified, part_size,
        first_part_sha256, last_part_sha256, r2_key, uploaded_by_owner, renamed_from, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, ?)`
    )
      .bind(
        id,
        folder.id,
        path,
        path.normalize('NFC').toLowerCase(),
        size,
        h,
        data ? crc32(data) : 0,
        1_690_000_000_000 + ids.size * 1000,
        16 * 1024 * 1024,
        h,
        h,
        key,
        createdAt
      )
      .run()
  }

  beforeAll(async () => {
    await env.DB.prepare(
      'INSERT INTO folders (id, code, name, slug, show_slug, expires_at, quota_bytes, created_at, last_activity_at) VALUES (?, ?, ?, ?, 1, NULL, ?, 1, 1)'
    )
      .bind(
        folder.id,
        folder.code,
        folder.name,
        folder.slug,
        folder.quota_bytes
      )
      .run()
    let i = 0

    for (const p of paths) {
      await insertFile(
        p,
        randomBytes(p.endsWith('empty.txt') ? 0 : 1000 + 977 * i++),
        undefined,
        1_700_000_000_000 + i
      )
    }
  })

  afterEach(() => setZipMaxFilesPerArchiveForTesting())

  async function manifest(prefix = ''): Promise<ZipManifestDto> {
    const res = await call(
      `/api/s/${folder.code}/zip?prefix=${encodeURIComponent(prefix)}`
    )

    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')

    return res.json()
  }

  it('manifest + full download of the whole folder', async () => {
    const m = await manifest()
    expect(m.prefix).toBe('')
    expect(m.fileCount).toBe(paths.length)
    expect(m.totalFileBytes).toBe(
      [...contents.values()].reduce((a, b) => a + b.length, 0)
    )
    expect(m.archives).toHaveLength(1)
    const a = m.archives[0]!
    expect(a.filename).toBe('Nordlicht_ Project_X.zip')
    expect(a.url).toBe(
      `/api/s/${folder.code}/zip/1?prefix=&v=${a.etag.slice(4, 36)}`
    )

    const res = await call(a.url)
    expect(res.status).toBe(200)
    expect(res.headers.get('etag')).toBe(a.etag)
    expect(res.headers.get('content-type')).toBe('application/zip')
    expect(res.headers.get('accept-ranges')).toBe('bytes')
    expect(res.headers.get('cache-control')).toBe('private, no-transform')
    expect(res.headers.get('content-disposition')).toContain(
      "filename*=UTF-8''Nordlicht_%20Project_X.zip"
    )
    expect(res.headers.get('last-modified')).toBe(
      new Date(1_700_000_000_000 + 6).toUTCString()
    )
    const body = new Uint8Array(await res.arrayBuffer())
    expect(body.length).toBe(a.size)
    const parsed = parseZip(body)
    const id8 = ids.get('A001/CLIP/a_b.txt')!.slice(0, 8)
    expect(parsed.map((p) => p.name)).toEqual([
      'A001/CLIP/A001C001.MXF',
      'A001/CLIP/A001C002.MXF',
      'A001/CLIP/a_b.txt', // "a:b.txt" sanitised, first in path order
      `A001/CLIP/a_b (${id8}).txt`, // the real "a_b.txt" collides with it
      'A001/empty.txt',
      'A001X/other.txt',
      'Übersicht.pdf'
    ])
    parsed.forEach((p, i) => expect(p.data).toEqual(contents.get(paths[i]!)))
  })

  it('subfolder prefix: the archive contains the subfolder itself', async () => {
    const m = await manifest('A001/CLIP')
    expect(m.prefix).toBe('A001/CLIP')
    expect(m.fileCount).toBe(4)
    expect(m.archives[0]!.filename).toBe('CLIP.zip')

    const body = new Uint8Array(
      await (await call(m.archives[0]!.url)).arrayBuffer()
    )

    expect(parseZip(body).map((p) => p.name.split('/')[0])).toEqual([
      'CLIP',
      'CLIP',
      'CLIP',
      'CLIP'
    ])
    // "A001" must not match "A001X"
    expect((await manifest('A001')).fileCount).toBe(5)
    // leading/trailing slashes are canonicalised
    expect((await manifest('/A001/')).prefix).toBe('A001')
  })

  it('prefix errors', async () => {
    let res = await call(`/api/s/${folder.code}/zip?prefix=nope`)
    expect(res.status).toBe(404)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'FILE_NOT_FOUND'
    )
    res = await call(`/api/s/${folder.code}/zip/1?prefix=nope`)
    expect(res.status).toBe(404)
    res = await call(
      `/api/s/${folder.code}/zip?prefix=${encodeURIComponent('A001/../x')}`
    )
    expect(res.status).toBe(400)
    expect(
      (
        (await res.json()) as {
          error: { code: string; details: { reason: string } }
        }
      ).error
    ).toMatchObject({
      code: 'INVALID_PATH',
      details: { reason: 'dot_segment' }
    })
  })

  it('splits into numbered archives that are each complete', async () => {
    setZipMaxFilesPerArchiveForTesting(3)
    const m = await manifest()
    expect(m.archives.map((a) => [a.index, a.fileCount, a.filename])).toEqual([
      [1, 3, 'Nordlicht_ Project_X (part 1 of 3).zip'],
      [2, 3, 'Nordlicht_ Project_X (part 2 of 3).zip'],
      [3, 1, 'Nordlicht_ Project_X (part 3 of 3).zip']
    ])
    expect(new Set(m.archives.map((a) => a.etag)).size).toBe(3)
    const names: string[] = []

    for (const a of m.archives) {
      const body = new Uint8Array(await (await call(a.url)).arrayBuffer())
      expect(body.length).toBe(a.size)
      names.push(...parseZip(body).map((p) => p.name))
    }

    expect(names).toHaveLength(paths.length)
    const res = await call(`/api/s/${folder.code}/zip/4?prefix=`)
    expect(res.status).toBe(404)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'ZIP_ARCHIVE_NOT_FOUND'
    )
    expect((await call(`/api/s/${folder.code}/zip/0?prefix=`)).status).toBe(404)
  })

  it('Range, If-Range, 416, HEAD and stale v', async () => {
    const a = (await manifest()).archives[0]!
    const full = new Uint8Array(await (await call(a.url)).arrayBuffer())

    // ranges stitched together == full body
    const cuts = [0, 17, 1500, 1501, 4000, a.size - 100, a.size]
    const parts: Uint8Array[] = []

    for (let i = 0; i + 1 < cuts.length; i++) {
      const res = await call(a.url, {
        headers: {
          range: `bytes=${cuts[i]}-${cuts[i + 1]! - 1}`,
          'if-range': a.etag
        }
      })

      expect(res.status).toBe(206)
      expect(res.headers.get('content-range')).toBe(
        `bytes ${cuts[i]}-${cuts[i + 1]! - 1}/${a.size}`
      )
      parts.push(new Uint8Array(await res.arrayBuffer()))
    }

    expect(concat(parts)).toEqual(full)

    // open-ended resume
    let res = await call(a.url, { headers: { range: 'bytes=1234-' } })
    expect(res.status).toBe(206)
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(full.subarray(1234))

    // If-Range: a date never validates, a foreign ETag neither → 200 full
    res = await call(a.url, {
      headers: {
        range: 'bytes=10-20',
        'if-range': new Date(Date.now() + 1e9).toUTCString()
      }
    })
    expect(res.status).toBe(200)
    expect((await res.arrayBuffer()).byteLength).toBe(a.size)
    res = await call(a.url, {
      headers: {
        range: 'bytes=10-20',
        'if-range': '"z1-00000000000000000000000000000000"'
      }
    })
    expect(res.status).toBe(200)
    await res.arrayBuffer()

    // 416
    res = await call(a.url, { headers: { range: `bytes=${a.size}-` } })
    expect(res.status).toBe(416)
    expect(res.headers.get('content-range')).toBe(`bytes */${a.size}`)

    // HEAD: headers only
    res = await call(a.url, { method: 'HEAD' })
    expect(res.status).toBe(200)
    expect(res.headers.get('etag')).toBe(a.etag)
    expect(res.headers.get('content-length')).toBe(String(a.size))
    res = await call(a.url, { method: 'HEAD', headers: { range: 'bytes=0-9' } })
    expect(res.status).toBe(206)
    expect(res.headers.get('content-range')).toBe(`bytes 0-9/${a.size}`)

    // hand-made URL without v is allowed; a stale v → 412 before any byte
    res = await call(`/api/s/${folder.code}/zip/1`)
    expect(res.status).toBe(200)
    await res.arrayBuffer()
    res = await call(
      `/api/s/${folder.code}/zip/1?prefix=&v=0123456789abcdef0123456789abcdef`
    )
    expect(res.status).toBe(412)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'ZIP_CHANGED'
    )
  })

  it('adding a file changes the ETag (old v → 412)', async () => {
    const before = (await manifest('A001X')).archives[0]!
    await insertFile('A001X/later.txt', randomBytes(10))
    const after = (await manifest('A001X')).archives[0]!
    expect(after.etag).not.toBe(before.etag)
    expect((await call(before.url)).status).toBe(412)
  })

  it('a missing object truncates the download instead of padding it', async () => {
    await insertFile('broken/x.bin', randomBytes(50))
    await env.FILES.delete(`f/${folder.id}/${ids.get('broken/x.bin')}`)
    const a = (await manifest('broken')).archives[0]!
    const res = await call(a.url)
    expect(res.status).toBe(200)
    await expect(res.arrayBuffer()).rejects.toThrow()
  })

  it('>4 GiB rows: ordered last, ZIP64 layout, CD served without touching their data', async () => {
    // Rows only (no 5 GiB objects): the manifest and CD/tail ranges never read file data.
    await insertFile('big/a-huge.mov', null, 5 * 1024 ** 3)
    await insertFile('big/b-small.txt', randomBytes(20))
    await insertFile('big/c-huge.mov', null, 4 * 1024 ** 3 + 1)
    const m = await manifest('big')
    const a = m.archives[0]!

    const expected = await buildLayout(
      [
        {
          name: 'big/b-small.txt',
          size: 20,
          crc32: crc32(contents.get('big/b-small.txt')!),
          lastModified: 0,
          key: ''
        },
        {
          name: 'big/a-huge.mov',
          size: 5 * 1024 ** 3,
          crc32: 0,
          lastModified: 0,
          key: ''
        },
        {
          name: 'big/c-huge.mov',
          size: 4 * 1024 ** 3 + 1,
          crc32: 0,
          lastModified: 0,
          key: ''
        }
      ],
      { timezone: 'Europe/Berlin' }
    )

    expect(a.size).toBe(expected.total)
    expect(m.totalFileBytes).toBe(9 * 1024 ** 3 + 21)

    const res = await call(a.url, {
      headers: { range: `bytes=${expected.cdOffset}-` }
    })

    expect(res.status).toBe(206)
    const tail = new Uint8Array(await res.arrayBuffer())
    expect(tail.length).toBe(expected.total - expected.cdOffset)
    // names in CD order: the small (non-ZIP64) entry comes first
    const cd = concat([...cdChunks(expected, 0, expected.cdSize)])
    const dec = new TextDecoder()

    const nameAt = (b: Uint8Array, p: number) =>
      dec.decode(
        b.subarray(
          p + 46,
          p + 46 + new DataView(b.buffer, b.byteOffset).getUint16(p + 28, true)
        )
      )

    expect(nameAt(tail, 0)).toBe('big/b-small.txt')
    expect(nameAt(cd, 0)).toBe('big/b-small.txt')
    // ZIP64 EOCD present
    expect(new DataView(tail.buffer).getUint32(tail.length - 98, true)).toBe(
      0x06064b50
    )
  })
})
