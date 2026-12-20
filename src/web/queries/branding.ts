import { queryOptions } from '@tanstack/preact-query'
import { api } from '../lib/api-client'

export const brandingQuery = () =>
  queryOptions({
    queryKey: ['branding'],
    queryFn: ({ signal }) => api.branding(signal)
  })
