/**
 * Owner session state (loaded once on start, updated by login/logout and 401 answers). Each of
 * these changes empties the query cache: what it holds was loaded for whoever was signed in before.
 */
import { signal } from '@preact/signals'
import type { SessionDto } from '../../shared/api'
import { api, ApiClientError } from '../lib/api-client'
import { queryClient } from '../queries/client'
import { sessionQuery } from '../queries/session'
import { loadBranding } from './branding'
import { navigate, pathname, search } from './router'

/** null while the first request is in flight. */
export const session = signal<SessionDto | null>(null)

export async function loadSession(): Promise<SessionDto> {
  try {
    const s = await queryClient.fetchQuery(sessionQuery())
    session.value = s

    return s
  } catch {
    const s: SessionDto = { authenticated: false, loginAvailable: true }
    session.value = s

    return s
  }
}

/** Branding is the same for everybody; it is loaded again in case its first request was cut off here. */
function clearServerData(): void {
  queryClient.clear()
  void loadBranding()
}

function signedOut(): void {
  clearServerData()
  session.value = {
    authenticated: false,
    loginAvailable: session.value?.loginAvailable ?? true
  }
}

export async function login(password: string): Promise<void> {
  await api.login({ password })
  clearServerData()
  await loadSession()
}

export async function logout(): Promise<void> {
  try {
    await api.logout()
  } finally {
    signedOut()
  }
}

/** Login page URL that brings the owner back to the current page afterwards. */
export function loginUrl(): string {
  const here = pathname.value + search.value

  return here.startsWith('/admin/login')
    ? '/admin/login'
    : `/admin/login?next=${encodeURIComponent(here)}`
}

/** The session ended (password changed, cookie expired): send the owner to the login page. */
export function ownerSessionEnded(): void {
  signedOut()
  navigate(loginUrl(), { replace: true, force: true })
}

/**
 * Owner changes funnel their errors through this; failed queries get here by themselves (below).
 * Returns true when it was a 401 and handled.
 */
export function handleOwnerError(e: unknown): boolean {
  if (e instanceof ApiClientError && e.code === 'UNAUTHORIZED') {
    ownerSessionEnded()

    return true
  }

  return false
}

queryClient.getQueryCache().config.onError = handleOwnerError
