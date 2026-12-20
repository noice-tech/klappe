/**
 * Who is signed in (loaded once on start, updated by signing in or out and by 401 answers). Each of
 * these changes empties the query cache: what it holds was loaded for whoever was signed in before.
 */
import { signal } from '@preact/signals'
import { useEffect } from 'preact/hooks'
import type { AcceptInviteDto, SessionDto } from '../../shared/api'
import { SHARED_PATH } from '../../shared/constants'
import { isTeamRole } from '../../shared/roles'
import { lang } from '../i18n'
import { api, ApiClientError } from '../lib/api-client'
import { authClient, postAuth } from '../lib/auth-client'
import { queryClient } from '../queries/client'
import { sessionQuery } from '../queries/session'
import { loadBranding } from './branding'
import { navigate, pathname, search } from './router'

export interface SessionState extends SessionDto {
  authenticated: boolean
}

/** null while the first request is in flight. */
export const session = signal<SessionState | null>(null)

/** Signed in as an owner or team member. */
export const isTeam = (): boolean => isTeamRole(session.value?.user?.role)

/** Only owners see the team, the settings and what storage costs. */
export const isOwner = (): boolean => session.value?.user?.role === 'owner'

/** Where somebody starts: their folders when signed in. */
export const homePath = (): string =>
  !session.value?.user ? '/' : isTeam() ? '/admin' : SHARED_PATH

/** Sends everybody who may not open a page to the sign-in page or to where they start. */
function useAllowed(allowed: boolean): boolean {
  const s = session.value

  useEffect(() => {
    if (s && !allowed) {
      navigate(s.authenticated ? homePath() : loginUrl(), { replace: true })
    }
  }, [s, allowed])

  return allowed
}

/** For pages only the team may open. */
export const useTeamPage = () => useAllowed(isTeam())

/** For pages only owners may open. */
export const useOwnerPage = () => useAllowed(isOwner())

export async function loadSession(): Promise<void> {
  try {
    const s = await queryClient.fetchQuery(sessionQuery())
    session.value = { ...s, authenticated: s.user !== null }
  } catch {
    setSignedOut()
  }
}

/** What the server has configured is kept; unknown yet, the sign-in page shows its form. */
function setSignedOut(): void {
  session.value = {
    authConfigured: session.value?.authConfigured ?? true,
    ownerPasswordSet: session.value?.ownerPasswordSet ?? true,
    user: null,
    authenticated: false
  }
}

/** Branding is the same for everybody; it is loaded again in case its first request was cut off here. */
function clearServerData(): void {
  queryClient.clear()
  void loadBranding()
}

function signedOut(): void {
  clearServerData()
  setSignedOut()
}

async function signIn(request: Promise<unknown>): Promise<void> {
  await request
  clearServerData()
  await loadSession()
}

export const signInWithOwnerPassword = (password: string) =>
  signIn(postAuth('/sign-in/owner-password', { password }))

export const signInWithPassword = (email: string, password: string) =>
  signIn(authClient.signIn.email({ email, password }))

/** The token comes from the emailed link. Better Auth's own verify call is a GET, which we refuse. */
export const signInWithLink = (token: string) =>
  signIn(postAuth('/magic-link/verify', { token }))

/**
 * Uses an invite up and answers with the page to open. It usually signs in, but not to an account that
 * is in use already; then the page asks for it.
 */
export async function acceptInvite(token: string): Promise<string> {
  const { path } = (await postAuth('/accept-invite', {
    token
  })) as AcceptInviteDto

  clearServerData()
  await loadSession()

  return path
}

/** Succeeds for unknown addresses too. The link leads back to `next`. */
export async function requestSignInLink(
  email: string,
  next: string | null
): Promise<void> {
  await authClient.signIn.magicLink({
    email,
    ...(next !== null && { callbackURL: next }),
    metadata: { locale: lang.value }
  })
}

export async function logout(): Promise<void> {
  try {
    await authClient.signOut()
  } finally {
    signedOut()
  }
}

/** Ends every session of this account, this one included. */
export async function signOutEverywhere(): Promise<void> {
  await authClient.revokeSessions()
  signedOut()
}

export async function rename(name: string): Promise<void> {
  await authClient.updateUser({ name })
  const s = session.value

  if (s?.user) {
    session.value = { ...s, user: { ...s.user, name } }
  }
}

/** Login page URL that leads back to the current page afterwards. */
export function loginUrl(): string {
  const here = pathname.value + search.value

  return here.startsWith('/admin/login')
    ? '/admin/login'
    : `/admin/login?next=${encodeURIComponent(here)}`
}

/** The session ended (signed out elsewhere, cookie expired): go to the login page. */
export function ownerSessionEnded(): void {
  signedOut()
  navigate(loginUrl(), { replace: true, force: true })
}

/** Whoever changed this account's role may have done it while the page was open. */
async function recheckRole(): Promise<void> {
  const before = session.value?.user

  try {
    const s = await api.session(lang.peek())

    if (before && s.user?.id === before.id && s.user.role !== before.role) {
      clearServerData()
      session.value = { ...s, authenticated: true }
    }
  } catch {}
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

  if (e instanceof ApiClientError && e.code === 'FORBIDDEN') {
    void recheckRole()
  }

  return false
}

queryClient.getQueryCache().config.onError = handleOwnerError
