/**
 * What one open share page does to its cached view (queries/share.ts). Files that finish uploading
 * are inserted locally (no re-list per file), and full refreshes are rate-limited: after owner
 * actions, on tab focus, and at most once per 30 s (less often with many files) while files arrive.
 */
import { signal, type Signal } from '@preact/signals'
import type { FileDto, ShareViewDto } from '../../shared/api'
import { compareUtf8 } from '../../shared/paths'
import { queryClient } from '../queries/client'
import { invalidateFolders } from '../queries/folders'
import { forgetProgress, invalidateProgress } from '../queries/progress'
import { shareQuery } from '../queries/share'

const REFRESH_INTERVAL_MS = 30_000

/** Every reload reads all files of the folder: 10,000 of them at most every 5 minutes. */
const REFRESH_MS_PER_FILE = 30
const RECHECK_MIN_INTERVAL_MS = 15_000

export interface ShareStore {
  readonly code: string
  /** The link stopped working: nothing is loaded and the invalid-link page shows. */
  readonly linkInvalid: Signal<boolean>
  /** The view as last loaded, including local changes. */
  view(): ShareViewDto | undefined
  /** Full reload now. */
  refresh(): Promise<void>
  /** Reload at most once per 30 s, or less often with many files (trailing call guaranteed). */
  scheduleRefresh(): void
  insertFile(file: FileDto): void
  removeFiles(ids: ReadonlySet<string>): void
  removeIncomplete(uploadId: string): void
  markLinkInvalid(): void
  /** Looks whether an invalid link works again, e.g. because the owner extended it (tab focus). */
  recheckLink(): void
  dispose(): void
}

export function createShareStore(code: string): ShareStore {
  const { queryKey } = shareQuery(code)
  const linkInvalid = signal(false)
  let lastCheck = 0
  let timer: ReturnType<typeof setTimeout> | null = null

  const view = (): ShareViewDto | undefined =>
    queryClient.getQueryData(queryKey)

  function clearTimer(): void {
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
  }

  async function refresh(): Promise<void> {
    clearTimer()
    void invalidateFolders()
    const reloaded = queryClient.invalidateQueries({ queryKey })
    /** Waits for the reload that started above. */
    void invalidateProgress(code)
    await reloaded
  }

  function scheduleRefresh(): void {
    timer ??= setTimeout(
      () => void refresh(),
      Math.max(
        REFRESH_INTERVAL_MS,
        (view()?.files.length ?? 0) * REFRESH_MS_PER_FILE
      )
    )
  }

  /** A read still running could be older than the change: stop it and reload later. */
  function update(fn: (v: ShareViewDto) => ShareViewDto): void {
    if (view() && queryClient.isFetching({ queryKey }) > 0) {
      void queryClient.cancelQueries({ queryKey })
      scheduleRefresh()
    }

    queryClient.setQueryData(queryKey, (v) => v && fn(v))
    void invalidateFolders()
  }

  function insertFile(file: FileDto): void {
    update((v) => {
      if (v.files.some((f) => f.id === file.id)) {
        return v
      }

      const files = v.files.filter((f) => f.path !== file.path)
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

  function removeFiles(ids: ReadonlySet<string>): void {
    update((v) => ({ ...v, files: v.files.filter((f) => !ids.has(f.id)) }))
  }

  function removeIncomplete(uploadId: string): void {
    update((v) => ({
      ...v,
      incompleteUploads: v.incompleteUploads.filter((u) => u.id !== uploadId)
    }))
  }

  function markLinkInvalid(): void {
    clearTimer()
    lastCheck = Date.now()
    linkInvalid.value = true
    queryClient.removeQueries({ queryKey })
  }

  function recheckLink(): void {
    if (
      !linkInvalid.value ||
      Date.now() - lastCheck < RECHECK_MIN_INTERVAL_MS
    ) {
      return
    }

    lastCheck = Date.now()
    queryClient.fetchQuery(shareQuery(code)).then(
      () => {
        linkInvalid.value = false
      },
      () => undefined
    )
  }

  return {
    code,
    linkInvalid,
    view,
    refresh,
    scheduleRefresh,
    insertFile,
    removeFiles,
    removeIncomplete,
    markLinkInvalid,
    recheckLink,
    dispose() {
      clearTimer()
      forgetProgress(code)
    }
  }
}
