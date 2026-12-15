/**
 * Helpers for the API integration suites (test/worker/api-*.test.ts).
 * Implements the upload protocol with WebCrypto (reference client).
 */
import { SELF } from 'cloudflare:test'
import { expect } from 'vitest'
import type {
  FileDto,
  FolderSummaryDto,
  InitUploadRequest,
  InitUploadResponse,
  PartUploadResponse
} from '../../src/shared/api'
import {
  partCountFor,
  partRange,
  partSizeFor
} from '../../src/shared/constants'
import type { Env } from '../../src/worker/env'

export const BASE = 'https://klappe.test'
export const PASSWORD = 'test-owner-password'

export function api(path: string, init?: RequestInit): Promise<Response> {
  return SELF.fetch(BASE + path, init)
}

export async function jsonOf<T>(res: Response): Promise<T> {
  return (await res.json()) as T
}

export async function errorCode(res: Response): Promise<string> {
  const body = (await res.json()) as { error: { code: string } }

  return body.error.code
}

export async function login(ip = '198.51.100.1'): Promise<string> {
  const res = await api('/api/owner/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
    body: JSON.stringify({ password: PASSWORD })
  })

  expect(res.status).toBe(204)
  const setCookie = res.headers.get('set-cookie')!

  return setCookie.split(';')[0]!
}

export async function createFolder(
  cookie: string,
  name: string,
  extra: Record<string, unknown> = {}
): Promise<FolderSummaryDto> {
  const res = await api('/api/admin/folders', {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ name, ...extra })
  })

  expect(res.status).toBe(201)

  return jsonOf<FolderSummaryDto>(res)
}

export async function sha256Hex(data: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', data)

  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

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

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff

  for (let i = 0; i < data.length; i++) {
    c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8)
  }

  return (c ^ 0xffffffff) >>> 0
}

/** Deterministic pseudo-random bytes (xorshift32). */
export function bytes(n: number, seed = 1): Uint8Array {
  const out = new Uint8Array(n)
  let x = seed >>> 0 || 1

  for (let i = 0; i < n; i++) {
    x ^= x << 13
    x ^= x >>> 17
    x ^= x << 5
    out[i] = x & 0xff
  }

  return out
}

export interface Prepared {
  data: Uint8Array
  partSize: number
  partCount: number
  partHashes: string[]
  sha256: string
  crc32: number
}

export async function prepare(data: Uint8Array): Promise<Prepared> {
  const partSize = partSizeFor(data.length)
  const partCount = partCountFor(data.length, partSize)
  const partHashes: string[] = []

  for (let n = 1; n <= partCount; n++) {
    const { start, end } = partRange(data.length, n, partSize)
    partHashes.push(await sha256Hex(data.subarray(start, end)))
  }

  return {
    data,
    partSize,
    partCount,
    partHashes,
    sha256: await sha256Hex(data),
    crc32: crc32(data)
  }
}

export function initBody(
  p: Prepared,
  clientPath: string,
  lastModified: number,
  withHash = p.partCount === 1
): InitUploadRequest {
  const body: InitUploadRequest = {
    clientPath,
    size: p.data.length,
    lastModified,
    firstPartSha256: p.partHashes[0]!,
    lastPartSha256: p.partHashes[p.partCount - 1]!,
    partSize: p.partSize
  }

  if (withHash) {
    body.sha256 = p.sha256
    body.crc32 = p.crc32
  }

  return body
}

export async function init(
  code: string,
  body: InitUploadRequest,
  headers: Record<string, string> = {}
): Promise<Response> {
  return api(`/api/s/${code}/uploads`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body)
  })
}

export async function md5Hex(data: Uint8Array): Promise<string> {
  const buf = await crypto.subtle.digest('MD5', data)

  return [...new Uint8Array(buf)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

/** PUT one part. Multipart parts carry X-Part-Md5 of `body` unless `md5` is given (null = omit). */
export async function putPart(
  code: string,
  uploadId: string,
  n: number,
  body: Uint8Array,
  sha: string,
  opts: {
    client?: string
    crc?: number
    md5?: string | null
    headers?: Record<string, string>
  } = {}
): Promise<Response> {
  const headers: Record<string, string> = {
    'x-part-sha256': sha,
    'x-upload-client': opts.client ?? 'test-client'
  }

  if (opts.crc !== undefined) {
    headers['x-file-crc32'] = String(opts.crc)
  } else if (opts.md5 !== null) {
    headers['x-part-md5'] = opts.md5 ?? (await md5Hex(body))
  }

  Object.assign(headers, opts.headers)

  return api(`/api/s/${code}/uploads/${uploadId}/parts/${n}`, {
    method: 'PUT',
    headers,
    body
  })
}

export function partBytes(p: Prepared, n: number): Uint8Array {
  const { start, end } = partRange(p.data.length, n, p.partSize)

  return p.data.subarray(start, end)
}

/** Full protocol: init → parts → complete (or single-part PUT). Returns the FileDto. */
export async function uploadFile(
  code: string,
  clientPath: string,
  data: Uint8Array,
  lastModified = 1_700_000_000_000,
  headers: Record<string, string> = {}
): Promise<FileDto> {
  const p = await prepare(data)

  const res = await init(
    code,
    initBody(p, clientPath, lastModified, true),
    headers
  )

  expect([200, 201]).toContain(res.status)
  const r = await jsonOf<InitUploadResponse>(res)

  if (r.action === 'skip') {
    return r.file
  }

  if (r.action !== 'upload') {
    throw new Error(`unexpected init action ${r.action}`)
  }

  const up = r.upload

  if (p.partCount === 1) {
    const put = await putPart(code, up.id, 1, p.data, p.partHashes[0]!, {
      crc: p.crc32
    })

    expect(put.status).toBe(200)

    return (await jsonOf<PartUploadResponse>(put)).file!
  }

  for (let n = 1; n <= p.partCount; n++) {
    if (up.doneParts.includes(n)) {
      continue
    }

    const put = await putPart(
      code,
      up.id,
      n,
      partBytes(p, n),
      p.partHashes[n - 1]!
    )

    expect(put.status).toBe(200)
    await put.arrayBuffer()
  }

  const done = await api(`/api/s/${code}/uploads/${up.id}/complete`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ sha256: p.sha256, crc32: p.crc32 })
  })

  expect(done.status).toBe(200)

  return (await jsonOf<{ file: FileDto }>(done)).file
}

// ------------------------------------------------------------------------------------------------
// Direct worker calls with an instrumented D1 binding (D1 call count + meta.rows_written)
// ------------------------------------------------------------------------------------------------

export interface Meter {
  calls: number
  rowsWritten: number
}

/**
 * Wraps a D1Database so every call (a batch counts as one) and its rows_written are recorded.
 * `first()` and `raw()` are re-implemented on top of `all()` because only `all()`/`run()` expose meta.
 */
export function meteredDb(db: D1Database, meter: Meter): D1Database {
  const targets = new WeakMap<object, D1PreparedStatement>()

  const wrap = (stmt: D1PreparedStatement): D1PreparedStatement => {
    const proxy = new Proxy(stmt, {
      get(t, prop) {
        if (prop === 'bind') {
          return (...args: unknown[]) => wrap(t.bind(...args))
        }

        if (prop === 'run' || prop === 'all') {
          return async () => {
            meter.calls++
            const r = await t.all()
            meter.rowsWritten += r.meta.rows_written

            return r
          }
        }

        if (prop === 'first') {
          return async (col?: string) => {
            meter.calls++
            const r = await t.all<Record<string, unknown>>()
            meter.rowsWritten += r.meta.rows_written
            const row = r.results[0] ?? null

            return col === undefined ? row : row ? row[col] : null
          }
        }

        if (prop === 'raw') {
          return async () => {
            meter.calls++
            const r = await t.all<Record<string, unknown>>()
            meter.rowsWritten += r.meta.rows_written

            return r.results.map((o) => Object.values(o))
          }
        }

        const v = Reflect.get(t, prop) as unknown

        return typeof v === 'function'
          ? (v as (...a: unknown[]) => unknown).bind(t)
          : v
      }
    })

    targets.set(proxy, stmt)

    return proxy
  }

  return new Proxy(db, {
    get(t, prop) {
      if (prop === 'prepare') {
        return (sql: string) => wrap(t.prepare(sql))
      }

      if (prop === 'batch') {
        return async (stmts: D1PreparedStatement[]) => {
          meter.calls++
          const res = await t.batch(stmts.map((s) => targets.get(s) ?? s))

          for (const r of res) {
            meter.rowsWritten += r.meta.rows_written
          }

          return res
        }
      }

      const v = Reflect.get(t, prop) as unknown

      return typeof v === 'function'
        ? (v as (...a: unknown[]) => unknown).bind(t)
        : v
    }
  })
}

/** Call the worker module directly (custom env), waiting for its waitUntil work afterwards. */
export async function direct(
  path: string,
  init: RequestInit,
  overrides: Partial<Env> = {}
): Promise<Response> {
  const { env } = await import('cloudflare:test')
  const { default: worker } = await import('../../src/worker/index')
  const pending: Promise<unknown>[] = []

  const ctx = {
    waitUntil: (p: Promise<unknown>) => pending.push(p),
    passThroughOnException() {},
    props: {}
  } as unknown as ExecutionContext

  // In-process Requests with a buffer body carry no Content-Length header; real clients always send it.
  const headers = new Headers(init.headers)

  if (init.body instanceof Uint8Array && !headers.has('content-length')) {
    headers.set('content-length', String(init.body.byteLength))
  }

  const res = await worker.fetch(
    new Request(BASE + path, { ...init, headers }),
    { ...env, ...overrides },
    ctx
  )

  await Promise.allSettled(pending)

  return res
}
