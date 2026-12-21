/**
 * Who is asking and what they may do. `folderViewer` decides that for a folder, and the route guards
 * apply it: `ownerOnly` and `teamOnly` (signed in with that role, else 401 or 403), `shareAccess` (a known, unexpired link
 * code, else 404 LINK_INVALID, and the folder must open for this person) and `uploadAccess`.
 */
import { and, eq } from 'drizzle-orm'
import type { Context } from 'hono'
import { createMiddleware } from 'hono/factory'
import { SESSION_COOKIE } from '../../shared/constants'
import { isValidCode } from '../../shared/ids'
import { isTeamRole, type Role } from '../../shared/roles'
import {
  folderAccess,
  folderByCode,
  isExpired,
  loadSettings,
  type Folder,
  type FolderViewer,
  type Settings
} from '../db'
import type { AppEnv, OwnerEnv, ShareEnv } from '../env'
import { auth, toSessionUser, type SessionUser } from './auth'
import { ApiError } from './errors'
import { featureActive } from './features'

export const clientIp = <E extends AppEnv>(c: Context<E>) =>
  c.req.header('cf-connecting-ip') ?? 'local'

export function rateLimited(retryAfterSeconds = 60): ApiError {
  return new ApiError(
    429,
    'RATE_LIMITED',
    'Too many requests',
    { retryAfterSeconds },
    { 'retry-after': String(retryAfterSeconds) }
  )
}

export const authNotConfigured = () =>
  new ApiError(
    503,
    'AUTH_NOT_CONFIGURED',
    'BETTER_AUTH_SECRET is missing or shorter than 32 characters'
  )

export const hasSessionCookie = <E extends AppEnv>(c: Context<E>) =>
  (c.req.header('cookie') ?? '').includes(`${SESSION_COOKIE}=`)

/**
 * The signed-in user. Costs nothing without a session cookie. The web app renews the session when it
 * loads (GET /session), so reads here never write.
 */
export async function currentUser<E extends AppEnv>(
  c: Context<E>
): Promise<SessionUser | null> {
  if (!auth || !hasSessionCookie(c)) {
    return null
  }

  const found = await auth.api.getSession({
    headers: c.req.raw.headers,
    query: { disableRefresh: true }
  })

  return found && toSessionUser(found.user)
}

// EXTERNAL: in Hono '/x/*' also matches '/x', so a guard registered for both runs twice per request.
const roleOnly = (allowed: (role: Role) => boolean, message: string) =>
  createMiddleware<OwnerEnv>(async (c, next) => {
    if (!auth) {
      throw authNotConfigured()
    }

    const known: SessionUser | undefined = c.var.user
    const user = known ?? (await currentUser(c))

    if (!user) {
      throw new ApiError(401, 'UNAUTHORIZED', 'Not signed in')
    }

    if (!allowed(user.role)) {
      throw new ApiError(403, 'FORBIDDEN', message)
    }

    if (!known) {
      c.set('user', user)
      c.set('settings', await loadSettings(c.var.db))
    }

    await next()
  })

/** The team, the settings and what storage costs. */
export const ownerOnly = roleOnly(
  (role) => role === 'owner',
  'Only an owner can do this'
)

/** Every folder, and who it is shared with. */
export const teamOnly = roleOnly(
  isTeamRole,
  'Only an owner or a team member can do this'
)

export interface FoundFolder {
  folder: Folder
  settings: Settings
}

/** The folder behind a link code; a wrong or expired one counts against the client. */
export async function lookupFolder<E extends AppEnv>(
  c: Context<E>,
  code: string
): Promise<FoundFolder | 'invalid' | 'rate_limited'> {
  const [found] = isValidCode(code) ? await folderByCode(c.var.db, code) : []

  if (!found || isExpired(found.folder.expiresAt, c.var.now)) {
    const { success } = await c.env.LINK_LIMITER.limit({ key: clientIp(c) })

    return success ? 'invalid' : 'rate_limited'
  }

  return found
}

/**
 * What `user` may do in a folder, or null when it does not open for them. Asked again on every request,
 * so a change applies at once. The role of somebody the folder is shared with counts as it is, also
 * while the link is open for everybody: "can view" never becomes more.
 */
export async function folderViewer<E extends AppEnv>(
  c: Context<E>,
  { folder, settings }: FoundFolder,
  user: SessionUser | null
): Promise<FolderViewer | null> {
  if (isTeamRole(user?.role)) {
    return { kind: 'team', canUpload: true }
  }

  const [access] = user
    ? await c.var.db
        .select({ role: folderAccess.role })
        .from(folderAccess)
        .where(
          and(
            eq(folderAccess.folderId, folder.id),
            eq(folderAccess.userId, user.id)
          )
        )
    : []

  if (access) {
    return { kind: 'guest', canUpload: access.role === 'upload' }
  }

  return folder.anyoneWithLink &&
    featureActive(c.env, settings, 'anyoneWithLink')
    ? { kind: 'link', canUpload: true }
    : null
}

export const shareAccess = createMiddleware<ShareEnv>(async (c, next) => {
  if (c.var.share) {
    return next()
  }

  const [found, user] = await Promise.all([
    lookupFolder(c, c.req.param('code') ?? ''),
    currentUser(c)
  ])

  if (found === 'rate_limited') {
    throw rateLimited()
  }

  if (found === 'invalid') {
    throw new ApiError(
      404,
      'LINK_INVALID',
      'This link is unknown or has expired'
    )
  }

  const viewer = await folderViewer(c, found, user)

  if (!viewer) {
    throw user
      ? new ApiError(403, 'NO_ACCESS', 'No access to this folder')
      : new ApiError(401, 'UNAUTHORIZED', 'Not signed in')
  }

  c.set('share', { ...found, code: found.folder.code, viewer, user })
  await next()
})

/** After `shareAccess`. */
export const uploadAccess = createMiddleware<ShareEnv>(async (c, next) => {
  if (!c.var.share.viewer.canUpload) {
    throw new ApiError(403, 'FORBIDDEN', 'This person can only view the folder')
  }

  await next()
})
