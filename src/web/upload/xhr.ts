/**
 * Part PUT over XMLHttpRequest. fetch() has no upload progress, so parts go out
 * by XHR with a Blob slice body, which the browser streams from disk.
 */
import {
  FILE_CRC32_HEADER,
  PART_MD5_HEADER,
  PART_SHA256_HEADER,
  UPLOAD_CLIENT_HEADER,
  type PartUploadResponse
} from '../../shared/api'
import { ApiClientError } from '../lib/api-client'
import type { PartPutRequest } from './ports'

function partUrl(code: string, uploadId: string, n: number): string {
  return `/api/s/${encodeURIComponent(code)}/uploads/${encodeURIComponent(uploadId)}/parts/${n}`
}

type ErrorBody = {
  error?: { code?: string; message?: string; details?: Record<string, unknown> }
}

function errorFromXhr(xhr: XMLHttpRequest): ApiClientError {
  let body: ErrorBody | null = null

  try {
    body = JSON.parse(xhr.responseText) as ErrorBody
  } catch {
    /* not JSON */
  }

  const ra = Number(xhr.getResponseHeader('retry-after'))

  const code = (body?.error?.code ??
    (xhr.status >= 500 ? 'INTERNAL' : 'UNKNOWN')) as ApiClientError['code']

  return new ApiClientError(
    xhr.status,
    code,
    body?.error?.message ?? (xhr.statusText || `HTTP ${xhr.status}`),
    body?.error?.details,
    Number.isFinite(ra) && ra > 0 ? ra : undefined
  )
}

export function putPartXhr(req: PartPutRequest): Promise<PartUploadResponse> {
  return new Promise((resolve, reject) => {
    if (req.signal.aborted) {
      reject(new DOMException('aborted', 'AbortError'))

      return
    }

    const xhr = new XMLHttpRequest()
    let finished = false
    let watchdog: ReturnType<typeof setInterval> | undefined

    const finish = (fn: () => void) => {
      if (finished) {
        return
      }

      finished = true

      if (watchdog !== undefined) {
        clearInterval(watchdog)
      }

      req.signal.removeEventListener('abort', onAbort)
      fn()
    }

    // Progress-stall watchdog: after sleep or a network switch a connection can stay half-open and
    // fire neither error nor timeout for a long time. No progress (upload or response) for
    // stallTimeoutMs → abort and report a network error so the engine re-syncs and resends.
    let lastActivity = Date.now()

    const bump = () => {
      lastActivity = Date.now()
    }

    const stallMs = req.stallTimeoutMs

    if (stallMs !== undefined && stallMs > 0) {
      watchdog = setInterval(
        () => {
          if (Date.now() - lastActivity < stallMs) {
            return
          }

          finish(() =>
            reject(new ApiClientError(0, 'NETWORK', 'part request stalled'))
          )
          xhr.abort()
        },
        Math.max(250, Math.min(5_000, Math.floor(stallMs / 4)))
      )
    }

    const onAbort = () => {
      finish(() => reject(new DOMException('aborted', 'AbortError')))
      xhr.abort()
    }

    req.signal.addEventListener('abort', onAbort, { once: true })

    xhr.open('PUT', partUrl(req.code, req.uploadId, req.partNumber))
    xhr.timeout = req.timeoutMs
    xhr.responseType = 'text'
    xhr.setRequestHeader('content-type', 'application/octet-stream')
    xhr.setRequestHeader('accept', 'application/json')
    xhr.setRequestHeader(PART_SHA256_HEADER, req.sha256)

    if (req.md5) {
      xhr.setRequestHeader(PART_MD5_HEADER, req.md5)
    }

    xhr.setRequestHeader(UPLOAD_CLIENT_HEADER, req.clientId)

    if (req.crc32 !== undefined) {
      xhr.setRequestHeader(FILE_CRC32_HEADER, String(req.crc32 >>> 0))
    }

    xhr.upload.onprogress = (ev) => {
      bump()

      if (!finished) {
        req.onProgress(ev.loaded)
      }
    }

    xhr.upload.onload = bump
    xhr.onprogress = bump
    xhr.onreadystatechange = bump
    xhr.onload = () =>
      finish(() => {
        if (xhr.status >= 200 && xhr.status < 300) {
          try {
            resolve(JSON.parse(xhr.responseText) as PartUploadResponse)
          } catch {
            // A cut-off or mangled success body: the part may well be stored. Report a network error
            // so the engine refreshes the session status instead of failing the file.
            reject(new ApiClientError(0, 'NETWORK', 'unreadable part response'))
          }

          return
        }

        // Status 0 on load can happen when the connection drops mid-response.
        reject(
          xhr.status === 0
            ? new ApiClientError(0, 'NETWORK', 'network error')
            : errorFromXhr(xhr)
        )
      })
    xhr.onerror = () =>
      finish(() => reject(new ApiClientError(0, 'NETWORK', 'network error')))
    xhr.ontimeout = () =>
      finish(() =>
        reject(new ApiClientError(0, 'NETWORK', 'part request timed out'))
      )
    xhr.onabort = () =>
      finish(() => reject(new DOMException('aborted', 'AbortError')))

    try {
      xhr.send(req.body)
    } catch (e) {
      finish(() =>
        reject(
          new ApiClientError(0, 'NETWORK', String((e as Error)?.message ?? e))
        )
      )
    }
  })
}
