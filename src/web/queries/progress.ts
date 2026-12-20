/**
 * Uploads in progress in an open folder (the route in worker/api/progress.ts says what a request costs).
 * Polled every 5 s while something was uploaded in the last two minutes, and less often while an upload is
 * stalled. Otherwise polling stops, and coming back to the tab looks again. A hidden tab never polls.
 */
import { queryOptions } from '@tanstack/preact-query'
import type { UploadProgressDto } from '../../shared/api'
import {
  MAX_WAITING_FOR,
  UPLOAD_ACTIVE_MS,
  UPLOAD_STALLED_MS
} from '../../shared/constants'
import { api } from '../lib/api-client'
import { accessLost, errorCodeOf } from '../lib/errors'
import { track, type LiveUpload } from '../lib/live-upload'
import type { ShareStore } from '../state/share'
import { queryClient } from './client'
import { shareQuery } from './share'

const POLL_MS = 5_000
const SLOW_POLL_MS = 30_000

export interface LiveUploads {
  uploads: LiveUpload[]
  /** Something was uploaded within the last UPLOAD_STALLED_MS. Bridges the gap between two files. */
  busy: boolean
}

const progressKey = (code: string) => ['upload-progress', code] as const

export const invalidateProgress = (code: string) =>
  queryClient.invalidateQueries({ queryKey: progressKey(code) })

/** What was seen moving says nothing once nobody watches: leaving the page interrupts its uploads. */
export const forgetProgress = (code: string) =>
  queryClient.removeQueries({ queryKey: progressKey(code) })

/** Puts files that finished into the cached folder view before their uploads disappear from the answer. */
export const progressQuery = (store: ShareStore) =>
  queryOptions({
    queryKey: progressKey(store.code),
    queryFn: async ({ signal }): Promise<LiveUploads> => {
      const share = shareQuery(store.code)

      const shareLoading = () =>
        queryClient.isFetching({ queryKey: share.queryKey }) > 0

      const previous = new Map(
        queryClient
          .getQueryData<LiveUploads>(progressKey(store.code))
          ?.uploads.map((u) => [u.path, u])
      )

      const waitingFor = [...previous.values()]
        .sort((a, b) => a.idleMs - b.idleMs)
        .slice(0, MAX_WAITING_FOR)
        .map((u) => u.path)

      let answer: UploadProgressDto

      /**
       * A folder view that is loading goes first, also when it starts during the request: it would overwrite
       * the files added here, and adding them would cancel it, over and over while others upload.
       */
      do {
        while (shareLoading()) {
          await queryClient.fetchQuery(share).catch(() => undefined)
          signal.throwIfAborted()
        }

        answer = await api.uploadProgress(store.code, { waitingFor }, signal)
      } while (shareLoading())

      const { now, uploads, finished, fileCount } = answer

      for (const file of finished) {
        store.insertFile(file)
      }

      const files = store.view()?.files ?? []

      if (finished.length > 0 || files.length !== fileCount) {
        store.scheduleRefresh()
      }

      const live = uploads.map((u) => track(u, now, previous.get(u.path)))
      const newestFile = files.reduce((t, f) => Math.max(t, f.createdAt), 0)

      return {
        uploads: live,
        busy:
          now - newestFile < UPLOAD_STALLED_MS || live.some((u) => !u.stalled)
      }
    },
    staleTime: 0,
    refetchOnReconnect: true,
    refetchInterval: ({ state }) => {
      if (state.error) {
        return accessLost(errorCodeOf(state.error)) ? false : SLOW_POLL_MS
      }

      if (state.data?.busy) {
        return POLL_MS
      }

      return state.data?.uploads.some((u) => u.idleMs < UPLOAD_ACTIVE_MS)
        ? SLOW_POLL_MS
        : false
    }
  })
