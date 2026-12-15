/**
 * Typed JSON client for the Klappe API (browser). The upload and download engines may import it too.
 * Throws ApiClientError for HTTP errors (with the server's code) and for network failures (code NETWORK).
 * Part uploads do NOT use this (they use XHR for progress, see src/web/upload).
 */
import type {
  AnyErrorCode,
  ApiErrorBody,
  BrandingDto,
  CompleteUploadRequest,
  CompleteUploadResponse,
  CreateFolderRequest,
  FolderListDto,
  FolderSummaryDto,
  InitUploadRequest,
  InitUploadResponse,
  LoginRequest,
  SessionDto,
  SettingsDto,
  SettingsUpdateRequest,
  ShareViewDto,
  UpdateFolderRequest,
  UploadSessionDto,
  ZipManifestDto
} from '../../shared/api'

export class ApiClientError extends Error {
  constructor(
    readonly status: number, // 0 for network errors
    readonly code: AnyErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
    readonly retryAfterSeconds?: number
  ) {
    super(message)
    this.name = 'ApiClientError'
  }
  /** Worth retrying automatically (network, 5xx except 501/507, 429, in-progress). */
  get retryable(): boolean {
    if (this.status === 0 || this.status === 429) {
      return true
    }

    if (
      this.code === 'PART_IN_PROGRESS' ||
      this.code === 'PART_HASH_MISMATCH' ||
      this.code === 'PARTS_MISSING'
    ) {
      return true
    }

    return this.status >= 500 && this.status !== 501 && this.status !== 507
  }
}

export async function toApiClientError(res: Response): Promise<ApiClientError> {
  let body: ApiErrorBody | null = null

  try {
    body = (await res.json()) as ApiErrorBody
  } catch {
    /* not JSON */
  }

  const ra = Number(res.headers.get('retry-after'))

  return new ApiClientError(
    res.status,
    body?.error?.code ?? (res.status >= 500 ? 'INTERNAL' : 'UNKNOWN'),
    body?.error?.message ?? res.statusText,
    body?.error?.details,
    Number.isFinite(ra) && ra > 0 ? ra : undefined
  )
}

async function request<T>(
  method: string,
  url: string,
  body?: unknown,
  signal?: AbortSignal
): Promise<T> {
  let res: Response

  try {
    res = await fetch(url, {
      method,
      headers:
        body === undefined
          ? { accept: 'application/json' }
          : { accept: 'application/json', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      // credentials default to "same-origin" for fetch(), so the owner cookie is sent.
      signal
    })
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') {
      throw e
    }

    throw new ApiClientError(
      0,
      'NETWORK',
      (e as Error)?.message ?? 'network error'
    )
  }

  if (!res.ok) {
    throw await toApiClientError(res)
  }

  if (res.status === 204) {
    return undefined as T
  }

  try {
    return (await res.json()) as T
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') {
      throw e
    }

    // The connection dropped while the body was read, or the body is cut off: a network failure.
    throw new ApiClientError(
      0,
      'NETWORK',
      (e as Error)?.message ?? 'unreadable response'
    )
  }
}

const enc = encodeURIComponent

export const api = {
  branding: (s?: AbortSignal) =>
    request<BrandingDto>('GET', '/api/branding', undefined, s),
  session: (s?: AbortSignal) =>
    request<SessionDto>('GET', '/api/owner/session', undefined, s),
  login: (b: LoginRequest) => request<void>('POST', '/api/owner/login', b),
  logout: () => request<void>('POST', '/api/owner/logout'),

  settings: () => request<SettingsDto>('GET', '/api/admin/settings'),
  updateSettings: (b: SettingsUpdateRequest) =>
    request<SettingsDto>('PUT', '/api/admin/settings', b),
  async uploadLogo(file: Blob): Promise<SettingsDto> {
    let res: Response

    try {
      res = await fetch('/api/admin/settings/logo', {
        method: 'PUT',
        body: file,
        headers: { 'content-type': file.type }
      })
    } catch (e) {
      throw new ApiClientError(
        0,
        'NETWORK',
        (e as Error)?.message ?? 'network error'
      )
    }

    if (!res.ok) {
      throw await toApiClientError(res)
    }

    return (await res.json()) as SettingsDto
  },
  deleteLogo: () => request<SettingsDto>('DELETE', '/api/admin/settings/logo'),

  folders: () => request<FolderListDto>('GET', '/api/admin/folders'),
  createFolder: (b: CreateFolderRequest) =>
    request<FolderSummaryDto>('POST', '/api/admin/folders', b),
  folder: (id: string) =>
    request<FolderSummaryDto>('GET', `/api/admin/folders/${enc(id)}`),
  updateFolder: (id: string, b: UpdateFolderRequest) =>
    request<FolderSummaryDto>('PATCH', `/api/admin/folders/${enc(id)}`, b),
  deleteFolder: (id: string) =>
    request<void>('DELETE', `/api/admin/folders/${enc(id)}`),
  regenerateCode: (id: string) =>
    request<FolderSummaryDto>(
      'POST',
      `/api/admin/folders/${enc(id)}/regenerate-code`
    ),
  deleteFile: (folderId: string, fileId: string) =>
    request<void>(
      'DELETE',
      `/api/admin/folders/${enc(folderId)}/files/${enc(fileId)}`
    ),

  share: (code: string, s?: AbortSignal) =>
    request<ShareViewDto>('GET', `/api/s/${enc(code)}`, undefined, s),
  initUpload: (code: string, b: InitUploadRequest, s?: AbortSignal) =>
    request<InitUploadResponse>('POST', `/api/s/${enc(code)}/uploads`, b, s),
  uploadStatus: (code: string, id: string, s?: AbortSignal) =>
    request<UploadSessionDto>(
      'GET',
      `/api/s/${enc(code)}/uploads/${enc(id)}`,
      undefined,
      s
    ),
  completeUpload: (
    code: string,
    id: string,
    b: CompleteUploadRequest,
    s?: AbortSignal
  ) =>
    request<CompleteUploadResponse>(
      'POST',
      `/api/s/${enc(code)}/uploads/${enc(id)}/complete`,
      b,
      s
    ),
  abortUpload: (code: string, id: string) =>
    request<void>('DELETE', `/api/s/${enc(code)}/uploads/${enc(id)}`),
  zipManifest: (code: string, prefix: string) =>
    request<ZipManifestDto>(
      'GET',
      `/api/s/${enc(code)}/zip?prefix=${enc(prefix)}`
    ),

  /** URL helpers (same-origin). */
  partUrl: (code: string, id: string, n: number) =>
    `/api/s/${enc(code)}/uploads/${enc(id)}/parts/${n}`
}

export type Api = typeof api
