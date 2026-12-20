import { queryOptions } from '@tanstack/preact-query'
import { api } from '../lib/api-client'
import { setBranding } from '../state/branding'

export const shareQuery = (code: string) =>
  queryOptions({
    queryKey: ['share', code],
    queryFn: async ({ signal }) => {
      const view = await api.share(code, signal)
      setBranding(view.branding)

      return view
    },
    /** Others upload too, and leaving the page interrupts uploads: an opened folder always reloads. */
    refetchOnMount: 'always'
  })
