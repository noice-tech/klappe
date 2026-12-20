/** The team's folder list, and what a change to a folder means for the other cached data. */
import { queryOptions } from '@tanstack/preact-query'
import type { FolderSummaryDto } from '../../shared/api'
import { api } from '../lib/api-client'
import { queryClient } from './client'
import {
  folderDefaultsQuery,
  settingsQuery,
  storageCostQuery
} from './settings'
import { shareQuery } from './share'

export const foldersQuery = () =>
  queryOptions({
    queryKey: ['folders'],
    queryFn: async ({ signal }) => (await api.folders(signal)).folders
  })

/** The folder list, the storage usage (part of the settings) and its cost are out of date: reload what is on screen. */
export async function invalidateFolders(): Promise<void> {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: foldersQuery().queryKey }),
    queryClient.invalidateQueries({ queryKey: settingsQuery().queryKey }),
    queryClient.invalidateQueries({
      queryKey: folderDefaultsQuery().queryKey
    }),
    queryClient.invalidateQueries({ queryKey: storageCostQuery().queryKey })
  ])
}

/** A folder was created or changed. */
export function folderSaved(folder: FolderSummaryDto): void {
  queryClient.setQueryData(
    foldersQuery().queryKey,
    (cur) =>
      cur &&
      (cur.some((f) => f.id === folder.id)
        ? cur.map((f) => (f.id === folder.id ? folder : f))
        : [folder, ...cur])
  )
  void invalidateFolders()
  void queryClient.invalidateQueries({
    queryKey: shareQuery(folder.code).queryKey
  })
}

/** A folder was deleted, with the share link that led to it. */
export function folderDeleted(id: string, code: string): void {
  queryClient.setQueryData(foldersQuery().queryKey, (cur) =>
    cur?.filter((f) => f.id !== id)
  )
  queryClient.removeQueries({ queryKey: shareQuery(code).queryKey })
  void invalidateFolders()
}
