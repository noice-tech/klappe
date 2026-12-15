/**
 * Shared-folder state for one share code. The view is loaded once, files that
 * finish uploading are inserted locally (no re-list per file), and full refreshes are rate-limited:
 * after owner actions, on tab focus, and at most once per 30 s while uploads report new files.
 */
import { signal, type Signal } from '@preact/signals'
import type { AnyErrorCode, FileDto, ShareViewDto } from '../../shared/api'
import { compareUtf8 } from '../../shared/paths'
import { api, ApiClientError } from '../lib/api-client'
import { setBranding } from './branding'

const REFRESH_MIN_INTERVAL_MS = 30_000

export interface ShareStore {
  readonly code: string
  readonly view: Signal<ShareViewDto | null>
  /** Fatal error of the initial load, or LINK_INVALID at any time (→ expired page). */
  readonly error: Signal<AnyErrorCode | null>
  readonly loading: Signal<boolean>
  /** Full reload now. */
  refresh(): Promise<void>
  /** Reload at most once per 30 s (trailing call guaranteed). */
  scheduleRefresh(): void
  /** Reload unless the last load is younger than `ms` (tab focus). */
  refreshIfOlderThan(ms: number): void
  insertFile(file: FileDto): void
  removeFile(fileId: string): void
  removeIncomplete(uploadId: string): void
  markLinkInvalid(): void
  dispose(): void
}

export function createShareStore(code: string): ShareStore {
  const view = signal<ShareViewDto | null>(null)
  const error = signal<AnyErrorCode | null>(null)
  const loading = signal(false)
  let controller: AbortController | null = null
  let lastRefresh = 0
  let timer: ReturnType<typeof setTimeout> | null = null
  let disposed = false

  async function refresh(): Promise<void> {
    if (disposed) {
      return
    }

    controller?.abort()
    const ac = new AbortController()
    controller = ac
    lastRefresh = Date.now()
    loading.value = true

    try {
      const v = await api.share(code, ac.signal)

      if (ac.signal.aborted || disposed) {
        return
      }

      view.value = v
      error.value = null
      setBranding(v.branding)
    } catch (e) {
      if (
        ac.signal.aborted ||
        disposed ||
        (e as Error)?.name === 'AbortError'
      ) {
        return
      }

      const code = e instanceof ApiClientError ? e.code : 'UNKNOWN'

      // Once the page is showing, transient refresh failures keep the last good view.
      if (
        code === 'LINK_INVALID' ||
        code === 'RATE_LIMITED' ||
        view.value === null
      ) {
        error.value = code
      }
    } finally {
      if (controller === ac) {
        controller = null
        loading.value = false
      }
    }
  }

  function scheduleRefresh(): void {
    if (disposed || timer) {
      return
    }

    const wait = Math.max(0, lastRefresh + REFRESH_MIN_INTERVAL_MS - Date.now())
    timer = setTimeout(() => {
      timer = null
      void refresh()
    }, wait)
  }

  function refreshIfOlderThan(ms: number): void {
    if (Date.now() - lastRefresh >= ms) {
      void refresh()
    }
  }

  function update(fn: (v: ShareViewDto) => ShareViewDto): void {
    const v = view.value

    if (v) {
      view.value = fn(v)
    }
  }

  function insertFile(file: FileDto): void {
    update((v) => {
      if (v.files.some((f) => f.id === file.id)) {
        return v
      }

      const files = v.files.filter((f) => f.path !== file.path)
      // Binary search for the UTF-8 position (the list is server-sorted by path).
      let lo = 0
      let hi = files.length

      while (lo < hi) {
        const mid = (lo + hi) >>> 1

        if (compareUtf8(files[mid]!.path, file.path) < 0) {
          lo = mid + 1
        } else {
          hi = mid
        }
      }

      files.splice(lo, 0, file)

      return {
        ...v,
        files,
        incompleteUploads: v.incompleteUploads.filter(
          (u) => u.path !== file.path
        )
      }
    })
  }

  function removeFile(fileId: string): void {
    update((v) => ({ ...v, files: v.files.filter((f) => f.id !== fileId) }))
  }

  function removeIncomplete(uploadId: string): void {
    update((v) => ({
      ...v,
      incompleteUploads: v.incompleteUploads.filter((u) => u.id !== uploadId)
    }))
  }

  function markLinkInvalid(): void {
    error.value = 'LINK_INVALID'
  }

  function dispose(): void {
    disposed = true
    controller?.abort()

    if (timer) {
      clearTimeout(timer)
    }
  }

  return {
    code,
    view,
    error,
    loading,
    refresh,
    scheduleRefresh,
    refreshIfOlderThan,
    insertFile,
    removeFile,
    removeIncomplete,
    markLinkInvalid,
    dispose
  }
}
