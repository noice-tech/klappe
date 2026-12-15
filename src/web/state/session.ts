/** Owner session state (loaded once on start, updated by login/logout and 401 answers). */
import { signal } from '@preact/signals'
import type { SessionDto } from '../../shared/api'
import { api, ApiClientError } from '../lib/api-client'
import { navigate, pathname, search } from './router'

/** null while the first request is in flight. */
export const session = signal<SessionDto | null>(null)

export async function loadSession(): Promise<SessionDto> {
  try {
    const s = await api.session()
    session.value = s

    return s
  } catch {
    // Unknown state (offline, server error): behave like a guest; login will tell the truth.
    const s: SessionDto = { authenticated: false, loginAvailable: true }
    session.value = s

    return s
  }
}

export async function logout(): Promise<void> {
  try {
    await api.logout()
  } finally {
    session.value = {
      authenticated: false,
      loginAvailable: session.value?.loginAvailable ?? true
    }
  }
}

/** Login page URL that brings the owner back to the current page afterwards. */
export function loginUrl(): string {
  const here = pathname.value + search.value

  return here.startsWith('/admin/login')
    ? '/admin/login'
    : `/admin/login?next=${encodeURIComponent(here)}`
}

/**
 * Owner API calls funnel their errors through this: a 401 means the session ended (password changed,
 * cookie expired), so the owner is sent to the login page. Returns true when it was handled.
 */
export function handleOwnerError(e: unknown): boolean {
  if (e instanceof ApiClientError && e.code === 'UNAUTHORIZED') {
    session.value = {
      authenticated: false,
      loginAvailable: session.value?.loginAvailable ?? true
    }
    navigate(loginUrl(), { replace: true, force: true })

    return true
  }

  return false
}
