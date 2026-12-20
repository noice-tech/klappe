import { queryOptions } from '@tanstack/preact-query'
import { api } from '../lib/api-client'

export const sessionQuery = () =>
  queryOptions({
    queryKey: ['session'],
    queryFn: ({ signal }) => api.session(signal)
  })
