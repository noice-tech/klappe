/**
 * Test client for the workflow suites: the real HTTP API through SELF, with the upload protocol
 * implemented the way the browser does it (MD5 + CRC-32 per part, combined CRC on complete).
 */
import { env, SELF } from 'cloudflare:test'
import { expect } from 'vitest'
import type {
  FileDto,
  InitUploadResponse,
  UploadSessionDto
} from '../../src/shared/api'
import {
  partLength,
  partRange,
  UPLOAD_GAP_MS
} from '../../src/shared/constants'
import { crc32Combine } from '../../src/web/upload/crc32'

export const BASE = 'https://klappe.test'
export const PASSWORD = 'test-owner-password'

export interface Call {
  status: number
  headers: Headers
  body: any
}

/** Same-origin request (csrf() needs Origin on form/binary writes, like a browser sends). */
export async function call(
  path: string,
  init: RequestInit & { json?: unknown; cookie?: string; ip?: string } = {}
): Promise<Call> {
  const headers = new Headers(init.headers)

  if (!headers.has('origin')) {
    headers.set('origin', BASE)
  }

  headers.set('cf-connecting-ip', init.ip ?? '198.51.100.1')

  if (init.cookie) {
    headers.set('cookie', init.cookie)
  }

  if (init.json !== undefined) {
    headers.set('content-type', 'application/json')
  }

  const res = await SELF.fetch(BASE + path, {
    ...init,
    headers,
    body: init.json !== undefined ? JSON.stringify(init.json) : init.body
  })

  const text = await res.text()
  let body: unknown = text

  try {
    body = text ? JSON.parse(text) : null
  } catch {}

  return { status: res.status, headers: res.headers, body }
}

export async function bytesOf(path: string, init: RequestInit = {}) {
  const res = await SELF.fetch(BASE + path, init)

  return {
    status: res.status,
    headers: res.headers,
    bytes: new Uint8Array(await res.arrayBuffer())
  }
}

export function expectError(r: Call, status: number, code: string) {
  expect({ status: r.status, code: r.body?.error?.code }).toEqual({
    status,
    code
  })
}

export async function login(): Promise<string> {
  const r = await call('/api/auth/sign-in/owner-password', {
    method: 'POST',
    json: { password: PASSWORD }
  })

  expect(r.status, JSON.stringify(r.body)).toBe(200)

  return r.headers.get('set-cookie')!.split(';')[0]!
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n

  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  }

  return c >>> 0
})

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff

  for (const b of data) {
    c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8)
  }

  return (c ^ 0xffffffff) >>> 0
}

export async function md5(data: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest('MD5', data)

  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/** Deterministic pseudo-random bytes (incompressible, so ZIP and range checks mean something). */
export function bytes(size: number, seed = 1): Uint8Array {
  const out = new Uint8Array(size)
  let x = seed >>> 0 || 1

  for (let i = 0; i < size; i++) {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    out[i] = x & 0xff
  }

  return out
}

export function init(
  code: string,
  clientPath: string,
  size: number,
  lastModified = 1_700_000_000_000,
  cookie?: string,
  uploadId?: string
) {
  return call(`/api/s/${code}/uploads`, {
    method: 'POST',
    cookie,
    json: { clientPath, size, lastModified, uploadId }
  })
}

export async function putPart(
  code: string,
  s: UploadSessionDto,
  data: Uint8Array,
  n: number,
  override: { md5?: string; crc32?: number; cookie?: string } = {}
) {
  const { start, end } = partRange(s.size, n, s.partSize)
  const part = data.subarray(start, end)

  return call(`/api/s/${code}/uploads/${s.id}/parts/${n}`, {
    method: 'PUT',
    cookie: override.cookie,
    headers: {
      'x-part-md5': override.md5 ?? (await md5(part)),
      'x-part-crc32': String(override.crc32 ?? crc32(part))
    },
    body: part
  })
}

/** Makes every file look as if it arrived a while ago, so folders count as no longer uploaded into. */
export const settle = () =>
  env.DB.prepare('UPDATE files SET created_at = created_at - ?')
    .bind(UPLOAD_GAP_MS)
    .run()

/** CRC-32 of the whole file from per-part CRCs, as the browser computes it. */
export function combinedCrc(
  s: UploadSessionDto,
  crcs: Map<number, number>
): number {
  let crc = crcs.get(1)!

  for (let n = 2; n <= s.partCount; n++) {
    crc = crc32Combine(crc, crcs.get(n)!, partLength(s.size, n, s.partSize))
  }

  return crc
}

/** The whole browser flow: init, missing parts, complete. Returns the file and whether it was skipped. */
export async function upload(
  code: string,
  clientPath: string,
  data: Uint8Array,
  lastModified?: number,
  cookie?: string
): Promise<{ file: FileDto; skipped: boolean; session?: UploadSessionDto }> {
  const r = await init(code, clientPath, data.length, lastModified, cookie)
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300)
  const res = r.body as InitUploadResponse

  if (res.action === 'skip') {
    return { file: res.file, skipped: true }
  }

  const s = res.upload
  const crcs = new Map(s.parts.map((p) => [p.partNumber, p.crc32]))
  let file: FileDto | undefined

  for (let n = 1; n <= s.partCount; n++) {
    if (crcs.has(n)) {
      continue
    }

    const p = await putPart(code, s, data, n, { cookie })
    expect(p.status, JSON.stringify(p.body)).toBe(200)
    const { start, end } = partRange(s.size, n, s.partSize)
    crcs.set(n, crc32(data.subarray(start, end)))
    file = p.body.file
  }

  if (!file) {
    const c = await call(`/api/s/${code}/uploads/${s.id}/complete`, {
      method: 'POST',
      cookie,
      json: { crc32: combinedCrc(s, crcs) }
    })

    expect(c.status, JSON.stringify(c.body)).toBe(200)
    file = c.body.file
  }

  return { file: file!, skipped: false, session: s }
}
