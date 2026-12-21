/**
 * Better Auth's client. Like `api`, every call rejects with an ApiClientError. Its own session store
 * (nanostores) is never read: the session lives in state/session.ts.
 */
import { createAuthClient } from 'better-auth/client'
import { adminClient, magicLinkClient } from 'better-auth/client/plugins'
import { accessControl, roles } from '../../shared/roles'
import { answered } from './api-client'

export const authClient = createAuthClient({
  plugins: [magicLinkClient(), adminClient({ ac: accessControl, roles })],
  fetchOptions: {
    throw: true,
    customFetchImpl: (input, init) => answered(fetch(input, init))
  }
})

/** For the Worker's own sign-in endpoints, which Better Auth's client does not know. */
export const postAuth = (
  path: string,
  body: Record<string, string>
): Promise<unknown> => authClient.$fetch(path, { method: 'POST', body })
