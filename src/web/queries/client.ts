/**
 * The one cache for server data. Every server read is a `queryOptions` object in this folder, one
 * file per area. The cache belongs to whoever is signed in: state/session.ts clears it on sign-in,
 * sign-out and any 401.
 */
import { QueryClient } from '@tanstack/preact-query'

/** Cached data younger than this is shown without asking the server again. */
const STALE_TIME_MS = 15_000

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: STALE_TIME_MS,
      retry: false,
      /** Offline requests fail at once and show the error instead of waiting for a connection. */
      networkMode: 'always'
    }
  }
})
