/**
 * HTTP-level client for E2E tests (Node fetch). Used to set up state quickly (owner login, folders,
 * seeding files through the real upload protocol) and to make assertions at the HTTP layer
 * (ranges, cross-transfer access). Every request carries the test's `CF-Connecting-IP`.
 */
import { readFile } from 'node:fs/promises'
import type {
  ApiErrorBody,
  CreateFolderRequest,
  FileDto,
  FolderListDto,
  FolderSummaryDto,
  InitUploadRequest,
  InitUploadResponse,
  PartUploadResponse,
  SessionDto,
  ShareViewDto,
  UpdateFolderRequest,
  UploadSessionDto,
  ZipManifestDto
} from '../../../src/shared/api'
import {
  FILE_CRC32_HEADER,
  PART_MD5_HEADER,
  PART_SHA256_HEADER,
  UPLOAD_CLIENT_HEADER
} from '../../../src/shared/api'
import {
  partCountFor,
  partRange,
  partSizeFor,
  SESSION_COOKIE
} from '../../../src/shared/constants'
import { crc32Of, md5Hex, sha256Hex } from './hash'

export interface OwnerCookie {
  name: string
  value: string
  /** Unix seconds; -1 = session cookie. */
  expires: number
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    readonly body: unknown,
    what: string
  ) {
    super(
      `${what} → HTTP ${status}${code ? ` ${code}` : ''}: ${JSON.stringify(body)}`
    )
  }
}

export interface JsonResult<T> {
  status: number
  headers: Headers
  body: T
}

export type UploadOutcome = {
  action: 'skip' | 'uploaded'
  file: FileDto
  renamed: boolean
}

export class KlappeApi {
  constructor(
    readonly baseURL: string,
    readonly clientIp: string,
    readonly ownerCookie?: OwnerCookie
  ) {}

  /** Logs in through POST /api/owner/login and returns an owner-authenticated client. */
  static async login(
    baseURL: string,
    password: string,
    clientIp: string
  ): Promise<KlappeApi> {
    const guest = new KlappeApi(baseURL, clientIp)

    const res = await guest.fetch('/api/owner/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password })
    })

    if (res.status !== 204) {
      throw new HttpError(
        res.status,
        await errorCode(res),
        await safeBody(res),
        'owner login'
      )
    }

    const cookie = parseOwnerCookie(res.headers.getSetCookie())

    if (!cookie) {
      throw new Error(`owner login: no ${SESSION_COOKIE} cookie in Set-Cookie`)
    }

    return new KlappeApi(baseURL, clientIp, cookie)
  }

  /** Same session, different client key (rate-limit bucket). */
  withClientIp(clientIp: string): KlappeApi {
    return new KlappeApi(this.baseURL, clientIp, this.ownerCookie)
  }

  /** A guest client (no cookie) with the same client key. */
  asGuest(): KlappeApi {
    return new KlappeApi(this.baseURL, this.clientIp)
  }

  url(pathAndQuery: string): string {
    return new URL(pathAndQuery, this.baseURL).toString()
  }

  async fetch(pathAndQuery: string, init: RequestInit = {}): Promise<Response> {
    const headers = new Headers(init.headers)
    headers.set('CF-Connecting-IP', this.clientIp)

    if (this.ownerCookie && !headers.has('cookie')) {
      headers.set(
        'cookie',
        `${this.ownerCookie.name}=${this.ownerCookie.value}`
      )
    }

    return fetch(this.url(pathAndQuery), {
      redirect: 'manual',
      ...init,
      headers
    })
  }

  /** JSON request; never throws on HTTP errors. */
  async json<T>(
    method: string,
    pathAndQuery: string,
    body?: unknown,
    extraHeaders: Record<string, string> = {}
  ): Promise<JsonResult<T>> {
    const headers: Record<string, string> = {
      accept: 'application/json',
      ...extraHeaders
    }

    if (body !== undefined) {
      headers['content-type'] = 'application/json'
    }

    const res = await this.fetch(pathAndQuery, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body)
    })

    const text = await res.text()
    let parsed: unknown = null

    if (text) {
      try {
        parsed = JSON.parse(text)
      } catch {
        parsed = text
      }
    }

    return { status: res.status, headers: res.headers, body: parsed as T }
  }

  /** JSON request that must answer `expected` (default any 2xx). */
  async ok<T>(
    method: string,
    pathAndQuery: string,
    body?: unknown,
    expected?: number
  ): Promise<T> {
    const r = await this.json<T | ApiErrorBody>(method, pathAndQuery, body)

    const good =
      expected === undefined
        ? r.status >= 200 && r.status < 300
        : r.status === expected

    if (!good) {
      throw new HttpError(
        r.status,
        (r.body as ApiErrorBody | null)?.error?.code,
        r.body,
        `${method} ${pathAndQuery}`
      )
    }

    return r.body as T
  }

  // ---- owner -----------------------------------------------------------------------------------

  session(): Promise<SessionDto> {
    return this.ok<SessionDto>('GET', '/api/owner/session')
  }

  createFolder(req: CreateFolderRequest): Promise<FolderSummaryDto> {
    return this.ok<FolderSummaryDto>('POST', '/api/admin/folders', req, 201)
  }

  getFolder(folderId: string): Promise<FolderSummaryDto> {
    return this.ok<FolderSummaryDto>('GET', `/api/admin/folders/${folderId}`)
  }

  updateFolder(
    folderId: string,
    req: UpdateFolderRequest
  ): Promise<FolderSummaryDto> {
    return this.ok<FolderSummaryDto>(
      'PATCH',
      `/api/admin/folders/${folderId}`,
      req
    )
  }

  async deleteFolder(folderId: string): Promise<void> {
    await this.ok<null>(
      'DELETE',
      `/api/admin/folders/${folderId}`,
      undefined,
      204
    )
  }

  async listFolders(): Promise<FolderSummaryDto[]> {
    return (await this.ok<FolderListDto>('GET', '/api/admin/folders')).folders
  }

  async findFolderByName(name: string): Promise<FolderSummaryDto | undefined> {
    return (await this.listFolders()).find((f) => f.name === name)
  }

  /**
   * Fires the Worker's scheduled() handler through the Vite plugin's trigger endpoint
   * (`/cdn-cgi/handler/scheduled` → Miniflare `/cdn-cgi/local/scheduled`). `timeMs` becomes
   * `controller.scheduledTime`, i.e. the `now` of runCleanup().
   */
  async triggerScheduled(timeMs: number): Promise<void> {
    const res = await fetch(
      this.url(
        `/cdn-cgi/handler/scheduled?cron=${encodeURIComponent('17 * * * *')}&time=${timeMs}`
      )
    )

    const text = await res.text()

    if (res.status !== 200) {
      throw new Error(`scheduled handler → HTTP ${res.status}: ${text}`)
    }
  }

  /**
   * Keys of local R2 objects under `prefix`, via the Vite plugin's Local Explorer API (dev only).
   * Returns null when the explorer is not available (e.g. testing against a deployed instance).
   */
  async localR2Keys(
    prefix: string,
    bucket = 'klappe-files'
  ): Promise<string[] | null> {
    const keys: string[] = []
    let cursor: string | undefined

    for (let page = 0; page < 100; page++) {
      const q = new URLSearchParams({ prefix })

      if (cursor) {
        q.set('cursor', cursor)
      }

      const res = await fetch(
        this.url(
          `/cdn-cgi/local/explorer/api/r2/buckets/${bucket}/objects?${q}`
        )
      )

      if (res.status !== 200) {
        await res.arrayBuffer()

        return null
      }

      const body = (await res.json()) as {
        success?: boolean
        result?: { key: string }[]
        result_info?: { is_truncated?: boolean | string; cursor?: string }
      }

      if (!body.success || !Array.isArray(body.result)) {
        return null
      }

      keys.push(...body.result.map((o) => o.key))

      const truncated =
        body.result_info?.is_truncated === true ||
        body.result_info?.is_truncated === 'true'

      cursor = body.result_info?.cursor

      if (!truncated || !cursor) {
        break
      }
    }

    return keys
  }

  // ---- link holder -----------------------------------------------------------------------------

  share(code: string): Promise<ShareViewDto> {
    return this.ok<ShareViewDto>('GET', `/api/s/${code}`)
  }

  zipManifest(code: string, prefix = ''): Promise<ZipManifestDto> {
    return this.ok<ZipManifestDto>(
      'GET',
      `/api/s/${code}/zip?prefix=${encodeURIComponent(prefix)}`
    )
  }

  initUpload(
    code: string,
    req: InitUploadRequest
  ): Promise<JsonResult<InitUploadResponse | ApiErrorBody>> {
    return this.json<InitUploadResponse | ApiErrorBody>(
      'POST',
      `/api/s/${code}/uploads`,
      req
    )
  }

  uploadStatus(
    code: string,
    uploadId: string
  ): Promise<JsonResult<UploadSessionDto | ApiErrorBody>> {
    return this.json<UploadSessionDto | ApiErrorBody>(
      'GET',
      `/api/s/${code}/uploads/${uploadId}`
    )
  }

  async putPart(
    code: string,
    uploadId: string,
    partNumber: number,
    body: Uint8Array,
    opts: { sha256?: string; crc32?: number; clientId?: string } = {}
  ): Promise<JsonResult<PartUploadResponse | ApiErrorBody>> {
    const headers: Record<string, string> = {
      [PART_SHA256_HEADER]: opts.sha256 ?? sha256Hex(body),
      [UPLOAD_CLIENT_HEADER]: opts.clientId ?? 'e2e-reference-client',
      'content-type': 'application/octet-stream'
    }

    if (opts.crc32 !== undefined) {
      headers[FILE_CRC32_HEADER] = String(opts.crc32)
    } else {
      headers[PART_MD5_HEADER] = md5Hex(body)
    }

    const res = await this.fetch(
      `/api/s/${code}/uploads/${uploadId}/parts/${partNumber}`,
      {
        method: 'PUT',
        headers,
        body: body as unknown as BodyInit
      }
    )

    const text = await res.text()

    return {
      status: res.status,
      headers: res.headers,
      body: (text ? JSON.parse(text) : null) as
        | PartUploadResponse
        | ApiErrorBody
    }
  }

  completeUpload(
    code: string,
    uploadId: string,
    sha256: string,
    crc32: number
  ): Promise<JsonResult<{ file: FileDto } | ApiErrorBody>> {
    return this.json<{ file: FileDto } | ApiErrorBody>(
      'POST',
      `/api/s/${code}/uploads/${uploadId}/complete`,
      { sha256, crc32 }
    )
  }

  async abortUpload(code: string, uploadId: string): Promise<number> {
    const res = await this.fetch(`/api/s/${code}/uploads/${uploadId}`, {
      method: 'DELETE'
    })

    await res.arrayBuffer()

    return res.status
  }

  /** Builds the init request for `data` exactly like the browser engine does. */
  static initRequestFor(
    clientPath: string,
    data: Uint8Array,
    lastModified: number,
    withWholeHash: boolean
  ): InitUploadRequest {
    const size = data.byteLength
    const partSize = partSizeFor(size)
    const count = partCountFor(size, partSize)
    const first = partRange(size, 1, partSize)
    const last = partRange(size, count, partSize)

    const req: InitUploadRequest = {
      clientPath,
      size,
      lastModified,
      partSize,
      firstPartSha256: sha256Hex(data.subarray(first.start, first.end)),
      lastPartSha256: sha256Hex(data.subarray(last.start, last.end))
    }

    if (withWholeHash || count === 1) {
      req.sha256 = sha256Hex(data)
      req.crc32 = crc32Of(data)
    }

    return req
  }

  /**
   * Uploads `data` through the real protocol (reference client): init → (hash_required → init with
   * sha256) → PUT missing parts → complete.
   */
  async uploadBytes(
    code: string,
    clientPath: string,
    data: Uint8Array,
    lastModified: number
  ): Promise<UploadOutcome> {
    const r = await this.uploadBytesPartially(
      code,
      clientPath,
      data,
      lastModified,
      Number.POSITIVE_INFINITY
    )

    if (r.kind !== 'done') {
      throw new Error('uploadBytes: upload did not finish')
    }

    return r.outcome
  }

  /**
   * Like uploadBytes, but stops after `stopAfterParts` newly stored parts and returns the unfinished
   * session (used to create incomplete uploads).
   */
  async uploadBytesPartially(
    code: string,
    clientPath: string,
    data: Uint8Array,
    lastModified: number,
    stopAfterParts: number
  ): Promise<
    | { kind: 'done'; outcome: UploadOutcome }
    | { kind: 'partial'; upload: UploadSessionDto; storedParts: number[] }
  > {
    let init = await this.initUpload(
      code,
      KlappeApi.initRequestFor(clientPath, data, lastModified, false)
    )

    let answer = expectOk(init, 'init')

    if (answer.action === 'hash_required') {
      init = await this.initUpload(
        code,
        KlappeApi.initRequestFor(clientPath, data, lastModified, true)
      )
      answer = expectOk(init, 'init (with sha256)')
    }

    if (answer.action === 'skip') {
      return {
        kind: 'done',
        outcome: { action: 'skip', file: answer.file, renamed: false }
      }
    }

    if (answer.action !== 'upload') {
      throw new Error(`init: unexpected action ${answer.action}`)
    }

    const upload = answer.upload
    const size = data.byteLength
    const done = new Set(upload.doneParts)
    const stored: number[] = []

    if (upload.partCount === 1) {
      if (stopAfterParts < 1) {
        return { kind: 'partial', upload, storedParts: stored }
      }

      const put = await this.putPart(code, upload.id, 1, data, {
        crc32: crc32Of(data)
      })

      const body = expectOk(put, 'single-part PUT')

      if (!body.file) {
        throw new Error('single-part PUT returned no file')
      }

      return {
        kind: 'done',
        outcome: {
          action: 'uploaded',
          file: body.file,
          renamed: upload.renamed
        }
      }
    }

    for (let n = 1; n <= upload.partCount; n++) {
      if (done.has(n)) {
        continue
      }

      if (stored.length >= stopAfterParts) {
        return { kind: 'partial', upload, storedParts: stored }
      }

      const { start, end } = partRange(size, n, upload.partSize)

      const put = await this.putPart(
        code,
        upload.id,
        n,
        data.subarray(start, end)
      )

      expectOk(put, `PUT part ${n}`)
      stored.push(n)
    }

    const complete = await this.completeUpload(
      code,
      upload.id,
      sha256Hex(data),
      crc32Of(data)
    )

    const body = expectOk(complete, 'complete')

    return {
      kind: 'done',
      outcome: { action: 'uploaded', file: body.file, renamed: upload.renamed }
    }
  }

  /** Reads a file from disk and uploads it under `clientPath`. */
  async uploadFile(
    code: string,
    clientPath: string,
    absPath: string,
    lastModified: number
  ): Promise<UploadOutcome> {
    const data = new Uint8Array(await readFile(absPath))

    return this.uploadBytes(code, clientPath, data, lastModified)
  }

  /** Downloads a file (full GET) and returns its bytes. */
  async download(
    downloadUrl: string,
    headers: Record<string, string> = {}
  ): Promise<{ status: number; headers: Headers; body: Buffer }> {
    const res = await this.fetch(downloadUrl, { headers })

    return {
      status: res.status,
      headers: res.headers,
      body: Buffer.from(await res.arrayBuffer())
    }
  }
}

function expectOk<T>(r: JsonResult<T | ApiErrorBody>, what: string): T {
  if (r.status < 200 || r.status >= 300) {
    throw new HttpError(
      r.status,
      (r.body as ApiErrorBody | null)?.error?.code,
      r.body,
      what
    )
  }

  return r.body as T
}

export function errorCodeOf(body: unknown): string | undefined {
  return (body as ApiErrorBody | null)?.error?.code
}

async function errorCode(res: Response): Promise<string | undefined> {
  try {
    return errorCodeOf(await res.clone().json())
  } catch {
    return undefined
  }
}

async function safeBody(res: Response): Promise<string> {
  try {
    return await res.text()
  } catch {
    return ''
  }
}

function parseOwnerCookie(setCookies: string[]): OwnerCookie | null {
  for (const sc of setCookies) {
    const [pair, ...attrs] = sc.split(';')
    const eq = pair!.indexOf('=')

    if (eq < 0 || pair!.slice(0, eq).trim() !== SESSION_COOKIE) {
      continue
    }

    const value = pair!.slice(eq + 1).trim()
    let expires = -1

    for (const a of attrs) {
      const [k, v] = a.trim().split('=')

      if (k?.toLowerCase() === 'max-age' && v) {
        expires = Math.floor(Date.now() / 1000) + Number(v)
      }
    }

    return { name: SESSION_COOKIE, value, expires }
  }

  return null
}
