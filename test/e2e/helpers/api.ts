/**
 * HTTP-level client for E2E tests (Node fetch). Used to set up state quickly (owner login, folders,
 * seeding files through the real upload protocol) and to make assertions at the HTTP layer
 * (ranges, cross-transfer access). Every request carries the test's `CF-Connecting-IP`.
 */
import { readFile, stat } from 'node:fs/promises'
import type {
  ApiErrorBody,
  FileDto,
  FolderListDto,
  FolderSummaryDto,
  InitUploadResponse,
  SessionDto,
  ShareViewDto,
  UploadSessionDto,
  ZipManifestDto
} from '../../../src/shared/api'
import { partRange, SESSION_COOKIE } from '../../../src/shared/constants'
import type {
  CreateFolderRequest,
  UpdateFolderRequest
} from '../../../src/shared/schemas'
import { crc32Of, md5Hex } from './hash'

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

  /** Logs in through POST /api/auth/sign-in/owner-password and returns an owner-authenticated client. */
  static async login(
    baseURL: string,
    password: string,
    clientIp: string
  ): Promise<KlappeApi> {
    const guest = new KlappeApi(baseURL, clientIp)

    const res = await guest.fetch('/api/auth/sign-in/owner-password', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password })
    })

    if (res.status !== 200) {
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

    // EXTERNAL: browsers send Origin on every non-GET fetch; Hono's csrf() refuses body-less unsafe requests without it.
    if (!/^(GET|HEAD)$/i.test(init.method ?? 'GET') && !headers.has('origin')) {
      headers.set('origin', new URL(this.baseURL).origin)
    }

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

  session(): Promise<SessionDto> {
    return this.ok<SessionDto>('GET', '/api/session')
  }

  /** Open for anyone with the link, unless `req` says otherwise. */
  createFolder(req: CreateFolderRequest): Promise<FolderSummaryDto> {
    return this.ok<FolderSummaryDto>(
      'POST',
      '/api/admin/folders',
      { anyoneWithLink: true, ...req },
      201
    )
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
    req: { clientPath: string; size: number; lastModified: number }
  ): Promise<InitUploadResponse> {
    return this.ok<InitUploadResponse>('POST', `/api/s/${code}/uploads`, req)
  }

  /** PUT one part with its MD5 and CRC-32 headers (as the browser sends them). */
  async putPart(
    code: string,
    session: UploadSessionDto,
    data: Uint8Array,
    partNumber: number
  ): Promise<JsonResult<{ file?: FileDto } | ApiErrorBody>> {
    const { start, end } = partRange(session.size, partNumber, session.partSize)
    const part = data.subarray(start, end)

    const res = await this.fetch(
      `/api/s/${code}/uploads/${session.id}/parts/${partNumber}`,
      {
        method: 'PUT',
        headers: {
          origin: this.baseURL,
          'x-part-md5': md5Hex(part),
          'x-part-crc32': String(crc32Of(part))
        },
        body: new Blob([part as Uint8Array<ArrayBuffer>])
      }
    )

    return {
      status: res.status,
      headers: res.headers,
      body: (await res.json()) as never
    }
  }

  completeUpload(
    code: string,
    uploadId: string,
    crc32: number
  ): Promise<{ file: FileDto }> {
    return this.ok<{ file: FileDto }>(
      'POST',
      `/api/s/${code}/uploads/${uploadId}/complete`,
      { crc32 }
    )
  }

  async abortUpload(code: string, uploadId: string): Promise<number> {
    return (await this.json('DELETE', `/api/s/${code}/uploads/${uploadId}`))
      .status
  }

  /**
   * Sends `parts` (default: all missing) of a file through the real protocol and completes it when
   * every part is stored. Returns the session and, when finished, the file.
   */
  async uploadBytesPartially(
    code: string,
    clientPath: string,
    data: Uint8Array,
    lastModified: number,
    parts?: (n: number) => boolean
  ): Promise<{
    action: 'skip' | 'uploaded' | 'partial'
    session?: UploadSessionDto
    file?: FileDto
  }> {
    const init = await this.initUpload(code, {
      clientPath,
      size: data.length,
      lastModified
    })

    if (init.action === 'skip') {
      return { action: 'skip', file: init.file }
    }

    const s = init.upload
    const stored = new Set(s.parts.map((p) => p.partNumber))
    let file: FileDto | undefined

    for (let n = 1; n <= s.partCount; n++) {
      if (stored.has(n) || (parts && !parts(n))) {
        continue
      }

      const r = await this.putPart(code, s, data, n)

      if (r.status !== 200) {
        throw new HttpError(
          r.status,
          errorCodeOf(r.body),
          r.body,
          `part ${n} of ${clientPath}`
        )
      }

      stored.add(n)
      file = (r.body as { file?: FileDto }).file ?? file
    }

    if (stored.size < s.partCount) {
      return { action: 'partial', session: s }
    }

    file ??= (await this.completeUpload(code, s.id, crc32Of(data))).file

    return { action: 'uploaded', session: s, file }
  }

  async uploadBytes(
    code: string,
    clientPath: string,
    data: Uint8Array,
    lastModified = Date.now()
  ): Promise<{ action: 'skip' | 'uploaded'; file: FileDto; renamed: boolean }> {
    const r = await this.uploadBytesPartially(
      code,
      clientPath,
      data,
      lastModified
    )

    return {
      action: r.action as 'skip' | 'uploaded',
      file: r.file!,
      renamed: r.file!.path !== clientPath
    }
  }

  async uploadFile(
    code: string,
    clientPath: string,
    file: string,
    mtimeMs?: number
  ) {
    const [data, st] = await Promise.all([readFile(file), stat(file)])

    return this.uploadBytes(
      code,
      clientPath,
      data,
      Math.floor(mtimeMs ?? st.mtimeMs)
    )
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

    if (eq < 0 || !pair!.slice(0, eq).trim().endsWith(SESSION_COOKIE)) {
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

    return { name: pair!.slice(0, eq).trim(), value, expires }
  }

  return null
}
