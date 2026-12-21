/**
 * Decides where an unfinished upload shows, so that nobody sees it twice:
 *  - Uploads of this page: only in its own progress panel.
 *  - Your own from before (the page was closed): the "didn't finish uploading" banner, unless they are
 *    making progress in another tab or on another device.
 *  - Everybody else's: the file list, also while stalled. After UPLOAD_ACTIVE_MS without progress they move
 *    to the banner for people who can continue or discard them.
 */
import { useQuery } from '@tanstack/preact-query'
import { useEffect, useMemo, useRef } from 'preact/hooks'
import type { IncompleteUploadDto, ShareViewDto } from '../../shared/api'
import { UPLOAD_ACTIVE_MS } from '../../shared/constants'
import { accessLost, errorCodeOf } from '../lib/errors'
import type { LiveUpload } from '../lib/live-upload'
import { queryClient } from '../queries/client'
import { progressQuery } from '../queries/progress'
import { shareQuery } from '../queries/share'
import type { UploadSnapshot } from '../upload'
import type { ShareStore } from './share'

export function useLiveUploads({
  store,
  view,
  snapshot,
  resumable
}: {
  store: ShareStore
  view: ShareViewDto | undefined
  snapshot: UploadSnapshot
  /** Unfinished uploads this person can continue, without the ones this page is sending. */
  resumable: readonly IncompleteUploadDto[]
}) {
  const { data, error } = useQuery({
    ...progressQuery(store),
    enabled: view !== undefined && !store.linkInvalid.value
  })

  const lost = error !== null && accessLost(errorCodeOf(error))

  /** The folder view then says why. */
  useEffect(() => {
    if (lost) {
      void queryClient.invalidateQueries({
        queryKey: shareQuery(store.code).queryKey
      })
    }
  }, [lost, store])

  /** Also the ones that were cancelled here: the last answer may still have them. */
  const sentHere = useRef(new Set<string>()).current

  return useMemo(() => {
    const waiting = new Set<string>()

    /** By path, because this page can also continue what somebody else started, and their ids are not known. */
    const notHere = new Set(resumable)

    const continued = new Set(
      view?.incompleteUploads.filter((u) => !notHere.has(u)).map((u) => u.path)
    )

    for (const f of snapshot.files) {
      if (!f.uploadId) {
        waiting.add(f.clientPath)
        continue
      }

      sentHere.add(f.uploadId)

      if (f.targetPath && f.status !== 'done' && f.status !== 'skipped') {
        continued.add(f.targetPath)
      }
    }

    const progress = new Map(data?.uploads.map((u) => [u.path, u]))

    const unfinished = resumable.filter((u) => {
      const live = progress.get(u.path)

      return u.uploader.you
        ? sentHere.has(u.id) || !live?.moving || live.stalled
        : live !== undefined && live.idleMs >= UPLOAD_ACTIVE_MS
    })

    const elsewhere = new Set(unfinished.map((u) => u.path))

    const live = [...progress.values()].filter(
      (u) =>
        !(u.id && sentHere.has(u.id)) &&
        !(u.uploader.you && waiting.has(u.path)) &&
        !continued.has(u.path) &&
        !elsewhere.has(u.path) &&
        !view?.files.some((f) => f.path === u.path)
    )

    return {
      /** For the banner. */
      unfinished,
      /** For the file list, by path. */
      live: new Map<string, LiveUpload>(live.map((u) => [u.path, u])),
      busy: data?.busy ?? false,
      loaded: data !== undefined || error !== null
    }
  }, [
    data,
    error,
    resumable,
    snapshot.files,
    view?.files,
    view?.incompleteUploads,
    sentHere
  ])
}

export type LiveState = ReturnType<typeof useLiveUploads>
