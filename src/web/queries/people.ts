/** Who a folder is shared with (for the team), and the folders shared with a guest. */
import { queryOptions } from '@tanstack/preact-query'
import type { FolderPersonDto } from '../../shared/api'
import { api } from '../lib/api-client'
import { queryClient } from './client'

export const peopleQuery = (folderId: string) =>
  queryOptions({
    queryKey: ['people', folderId],
    queryFn: async ({ signal }) => (await api.people(folderId, signal)).people
  })

export const sharedFoldersQuery = () =>
  queryOptions({
    queryKey: ['shared-folders'],
    queryFn: async ({ signal }) => (await api.sharedFolders(signal)).folders
  })

async function changePeople(
  folderId: string,
  change: (people: FolderPersonDto[]) => FolderPersonDto[]
): Promise<void> {
  const { queryKey } = peopleQuery(folderId)
  await queryClient.cancelQueries({ queryKey })
  queryClient.setQueryData(queryKey, (cur) => cur && change(cur))
  void queryClient.invalidateQueries({ queryKey })
}

/** Somebody was invited, or invited again. */
export const personSaved = (folderId: string, person: FolderPersonDto) =>
  changePeople(folderId, (people) =>
    people.some((p) => p.userId === person.userId)
      ? people.map((p) => (p.userId === person.userId ? person : p))
      : [...people, person]
  )

export const personRemoved = (folderId: string, userId: string) =>
  changePeople(folderId, (people) => people.filter((p) => p.userId !== userId))
