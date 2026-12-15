import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'
import type { FileDto } from '../../src/shared/api'
import {
  api,
  bytes,
  createFolder,
  login,
  sha256Hex,
  uploadFile
} from './api-support'

let code: string
let folderId: string
let file: FileDto
let data: Uint8Array

beforeAll(async () => {
  const cookie = await login()
  const f = await createFolder(cookie, 'Downloads')
  code = f.code
  folderId = f.id
  data = bytes(10_000, 99)
  file = await uploadFile(code, 'Exports/Grüße «final».mov', data)
})

function get(headers: Record<string, string> = {}, method = 'GET') {
  return api(file.downloadUrl, { method, headers })
}

describe('file download', () => {
  it('serves the whole file with stable validators and safe headers', async () => {
    const res = await get()
    expect(res.status).toBe(200)
    expect(res.headers.get('etag')).toBe(`"${file.sha256}"`)
    expect(res.headers.get('last-modified')).toBe(
      new Date(file.createdAt).toUTCString()
    )
    expect(res.headers.get('accept-ranges')).toBe('bytes')
    expect(res.headers.get('content-type')).toBe('application/octet-stream')
    expect(res.headers.get('content-length')).toBe(String(data.length))
    expect(res.headers.get('cache-control')).toBe('private, no-transform')
    expect(res.headers.get('content-security-policy')).toContain('sandbox')
    const cd = res.headers.get('content-disposition')!
    expect(cd).toContain(
      `filename*=UTF-8''${encodeURIComponent('Grüße «final».mov')}`
    )
    expect(cd).toMatch(/^attachment; filename="[\x20-\x7e]+";/)
    expect(await sha256Hex(new Uint8Array(await res.arrayBuffer()))).toBe(
      file.sha256
    )
  })

  it('answers ranges with 206 and stitches back to the original', async () => {
    const a = await get({ range: 'bytes=0-999' })
    expect(a.status).toBe(206)
    expect(a.headers.get('content-range')).toBe(`bytes 0-999/${data.length}`)
    expect(a.headers.get('content-length')).toBe('1000')

    const b = await get({
      range: 'bytes=1000-',
      'if-range': `"${file.sha256}"`
    })

    expect(b.status).toBe(206)

    const joined = new Uint8Array([
      ...new Uint8Array(await a.arrayBuffer()),
      ...new Uint8Array(await b.arrayBuffer())
    ])

    expect(await sha256Hex(joined)).toBe(file.sha256)
    const suffix = await get({ range: 'bytes=-10' })
    expect(suffix.status).toBe(206)
    expect(new Uint8Array(await suffix.arrayBuffer())).toEqual(
      data.subarray(data.length - 10)
    )
  })

  it('416 for unsatisfiable ranges, 200 when If-Range does not match', async () => {
    const bad = await get({ range: `bytes=${data.length}-` })
    expect(bad.status).toBe(416)
    expect(bad.headers.get('content-range')).toBe(`bytes */${data.length}`)
    await bad.arrayBuffer()
    const stale = await get({ range: 'bytes=10-', 'if-range': '"deadbeef"' })
    expect(stale.status).toBe(200)
    expect(stale.headers.get('content-length')).toBe(String(data.length))
    await stale.arrayBuffer()

    const byDate = await get({
      range: 'bytes=10-',
      'if-range': new Date(file.createdAt).toUTCString()
    })

    expect(byDate.status).toBe(206)
    await byDate.arrayBuffer()
  })

  it('304 for If-None-Match (exact, list, weak, *)', async () => {
    for (const inm of [
      `"${file.sha256}"`,
      `"x", "${file.sha256}"`,
      `W/"${file.sha256}"`,
      '*'
    ]) {
      const res = await get({ 'if-none-match': inm })
      expect(res.status).toBe(304)
      expect(res.headers.get('etag')).toBe(`"${file.sha256}"`)
    }

    const miss = await get({ 'if-none-match': '"other"' })
    expect(miss.status).toBe(200)
    await miss.arrayBuffer()
  })

  it('HEAD returns headers without a body', async () => {
    const res = await get({}, 'HEAD')
    expect(res.status).toBe(200)
    expect(res.headers.get('etag')).toBe(`"${file.sha256}"`)
    expect(res.headers.get('content-length')).toBe(String(data.length))
    expect((await res.arrayBuffer()).byteLength).toBe(0)
    const part = await get({ range: 'bytes=5-9' }, 'HEAD')
    expect(part.status).toBe(206)
    expect(part.headers.get('content-range')).toBe(`bytes 5-9/${data.length}`)
  })

  it('404 for unknown ids and after the code was regenerated', async () => {
    const unknown = await api(`/api/s/${code}/files/aaaaaaaaaaaaaaaaaaaa`)
    expect(unknown.status).toBe(404)
    expect(
      ((await unknown.json()) as { error: { code: string } }).error.code
    ).toBe('FILE_NOT_FOUND')
    const empty = await uploadFile(code, 'empty.txt', new Uint8Array(0))
    const e = await api(empty.downloadUrl)
    expect(e.status).toBe(200)
    expect((await e.arrayBuffer()).byteLength).toBe(0)
    await env.DB.prepare(
      "UPDATE folders SET code = 'zzzzzzzzzzzz' WHERE id = ?"
    )
      .bind(folderId)
      .run()

    const old = await api(file.downloadUrl, {
      headers: { 'cf-connecting-ip': '192.0.2.150' }
    })

    expect(old.status).toBe(404)
    expect(((await old.json()) as { error: { code: string } }).error.code).toBe(
      'LINK_INVALID'
    )
  })
})
