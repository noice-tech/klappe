/**
 * Who uploaded a file, and which name a viewer gets to see for it. Without accounts, a random id in an HttpOnly cookie identifies the browser.
 * D1 stores only its SHA-256, and a file can be deleted through the link by the browser that started it.
 */
import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { UPLOADER_COOKIE, UPLOADER_TTL_MS } from '../../shared/constants'
import { isValidId, newId } from '../../shared/ids'
import type { UploaderDto } from '../../shared/api'
import { isTeamRole } from '../../shared/roles'
import type { FileRow, ShareContext } from '../db'
import type { AppEnv } from '../env'
import { sha256Hex } from './hash'
import type { SessionUser } from './auth'

/** Stored form of this browser's uploader id, or null when it has none. */
export async function currentUploader<E extends AppEnv>(
  c: Context<E>
): Promise<string | null> {
  const id = getCookie(c, UPLOADER_COOKIE)

  return id && isValidId(id) ? sha256Hex(id) : null
}

/**
 * Like currentUploader, but issues the cookie when missing and renews it. The folder view calls this
 * too, so the parallel first uploads of a page already share one id.
 */
export async function ensureUploader<E extends AppEnv>(
  c: Context<E>
): Promise<string> {
  const sent = getCookie(c, UPLOADER_COOKIE)
  const id = sent && isValidId(sent) ? sent : newId()
  setCookie(c, UPLOADER_COOKIE, id, {
    httpOnly: true,
    sameSite: 'Strict',
    path: '/api/s',
    secure: new URL(c.req.url).protocol === 'https:',
    maxAge: UPLOADER_TTL_MS / 1000
  })

  return sha256Hex(id)
}

/** What `user` uploads or comments as. It is kept when the account changes or goes. */
export const actingAs = (user: SessionUser | null): FileRow['uploadedAs'] =>
  user && (isTeamRole(user.role) ? 'team' : 'guest')

/** `viewer`, `user` and `settings` are all that names depend on. */
type Audience = Pick<ShareContext, 'viewer' | 'user' | 'settings'>

/**
 * The only place that decides which name somebody sees for an account, on files, uploads and comments. The
 * team sees everybody's own name. Guests and people with the link get the instance's display name for
 * everybody who is on the team or was at that time (`as`), and only guests get the names of other guests.
 * `account` is null once it is gone.
 */
export function toAccountDto(
  as: 'team' | 'guest',
  account: Pick<SessionUser, 'name' | 'role'> | null,
  you: boolean,
  { viewer, settings }: Audience
): UploaderDto {
  const team = viewer.kind === 'team'

  if (!team && !you && (as === 'team' || isTeamRole(account?.role))) {
    return { kind: 'team', name: settings.displayName || null, you }
  }

  if (!account) {
    return {
      kind: as,
      name: null,
      you,
      ...(team && { former: true as const })
    }
  }

  if (account.role === 'guest') {
    return {
      kind: 'guest',
      name: you || viewer.kind !== 'link' ? account.name : null,
      you
    }
  }

  return { kind: 'team', name: account.name, you }
}

/** Who uploaded a file or an unfinished upload. */
export function toUploaderDto(
  by: Pick<
    FileRow,
    'uploadedByUserId' | 'uploadedAs' | 'uploader' | 'uploaderName'
  >,
  account: Pick<SessionUser, 'name' | 'role'> | null,
  share: Audience,
  uploader: string | null
): UploaderDto {
  if (!by.uploadedAs) {
    return {
      kind: 'link',
      name: by.uploaderName,
      you: uploader !== null && by.uploader === uploader
    }
  }

  const you = share.user !== null && by.uploadedByUserId === share.user.id

  return toAccountDto(by.uploadedAs, account, you, share)
}
