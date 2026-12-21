/** Everybody with an account, for the team page. */
import { queryOptions } from '@tanstack/preact-query'
import { api } from '../lib/api-client'
import { queryClient } from './client'

export const teamQuery = () =>
  queryOptions({
    queryKey: ['team'],
    queryFn: async ({ signal }) => (await api.team(signal)).people
  })

/** Folders show names and who they are shared with, so everything else that is cached may be out of date too. */
export async function teamChanged(): Promise<void> {
  void queryClient.invalidateQueries({
    predicate: ({ queryKey }) => queryKey[0] !== 'team'
  })
  await queryClient.invalidateQueries({ queryKey: teamQuery().queryKey })
}
