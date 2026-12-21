/** Who is signed in, how one can sign in, and what the account page shows. */
import { queryOptions } from '@tanstack/preact-query'
import { lang } from '../i18n'
import { api } from '../lib/api-client'
import { authClient } from '../lib/auth-client'

export const sessionQuery = () =>
  queryOptions({
    queryKey: ['session'],
    queryFn: ({ signal }) => api.session(lang.peek(), signal)
  })

export const signInMethodsQuery = () =>
  queryOptions({
    queryKey: ['sign-in-methods'],
    queryFn: ({ signal }) => api.signInMethods(signal)
  })

/** Where this account is signed in, this browser first, then the most recently used. */
export const activeSessionsQuery = () =>
  queryOptions({
    queryKey: ['active-sessions'],
    queryFn: async ({ signal }) => {
      const [sessions, here] = await Promise.all([
        authClient.listSessions({ fetchOptions: { signal } }),
        authClient.getSession({ fetchOptions: { signal } })
      ])

      return sessions
        .map((s) => ({ ...s, current: s.id === here?.session.id }))
        .sort(
          (a, b) =>
            Number(b.current) - Number(a.current) ||
            b.updatedAt.getTime() - a.updatedAt.getTime()
        )
    }
  })

export const hasPasswordQuery = () =>
  queryOptions({
    queryKey: ['has-password'],
    queryFn: async ({ signal }) =>
      (await authClient.listAccounts({ fetchOptions: { signal } })).some(
        (a) => a.providerId === 'credential'
      )
  })
