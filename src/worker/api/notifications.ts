/**
 * Who wants emails about new files: the setting of the account, the one of a folder, which wins, and
 * switching a folder off from an email without signing in.
 */
import { and, eq, isNull, or, sql } from 'drizzle-orm'
import { Hono, type Context } from 'hono'
import type { FolderNotificationsDto, NotificationsDto } from '../../shared/api'
import { UNSUBSCRIBE_PATH } from '../../shared/constants'
import {
  folderNotificationsSchema,
  notificationsSchema,
  unsubscribeSchema
} from '../../shared/schemas'
import { loadSettings, notificationPrefs, type Db, type Settings } from '../db'
import type { AppEnv, Env, ShareEnv } from '../env'
import { currentUser, shareAccess } from '../lib/access'
import type { SessionUser } from '../lib/auth'
import { emailUnavailable } from '../lib/email'
import { ApiError } from '../lib/errors'
import { notificationsActive } from '../lib/notifications'
import { readUnsubscribeToken } from '../lib/unsubscribe'
import { valid } from '../lib/validate'

/** Writes nothing when the folder or the account is gone, or when nothing changes. */
const savePref = (
  db: Db,
  userId: string,
  folderId: string | null,
  enabled: boolean
) =>
  db.run(sql`
    INSERT INTO notification_prefs (user_id, folder_id, enabled)
    SELECT id, ${folderId}, ${enabled ? 1 : 0} FROM user
    WHERE id = ${userId} AND (${folderId} IS NULL OR EXISTS (SELECT 1 FROM folders WHERE id = ${folderId}))
    ON CONFLICT (user_id, COALESCE(folder_id, '')) DO UPDATE SET enabled = excluded.enabled
    WHERE enabled <> excluded.enabled`)

async function notifications(
  env: Env,
  db: Db,
  user: SessionUser,
  settings: Settings,
  folderId: string | null
): Promise<FolderNotificationsDto> {
  const prefs = await db
    .select({
      folderId: notificationPrefs.folderId,
      enabled: notificationPrefs.enabled
    })
    .from(notificationPrefs)
    .where(
      and(
        eq(notificationPrefs.userId, user.id),
        or(
          isNull(notificationPrefs.folderId),
          folderId === null
            ? undefined
            : eq(notificationPrefs.folderId, folderId)
        )
      )
    )

  return {
    unavailable: emailUnavailable(env)
      ? 'NO_EMAIL'
      : !notificationsActive(env, settings)
        ? 'SWITCHED_OFF'
        : user.email === null
          ? 'NO_ADDRESS'
          : null,
    enabled:
      prefs.find((p) => p.folderId === null)?.enabled ?? user.role !== 'member',
    folder: prefs.find((p) => p.folderId !== null)?.enabled ?? null
  }
}

async function signedIn(c: Context<AppEnv>): Promise<SessionUser> {
  const user = await currentUser(c)

  if (!user) {
    throw new ApiError(401, 'UNAUTHORIZED', 'Not signed in')
  }

  return user
}

async function accountNotifications(
  c: Context<AppEnv>,
  user: SessionUser
): Promise<NotificationsDto> {
  const { unavailable, enabled } = await notifications(
    c.env,
    c.var.db,
    user,
    await loadSettings(c.var.db),
    null
  )

  return { unavailable, enabled }
}

/** Only for people the folder is shared with: the open link alone has nobody to write to. */
function member(c: Context<ShareEnv>): SessionUser {
  const { user, viewer } = c.var.share

  if (!user || viewer.kind === 'link') {
    throw new ApiError(403, 'FORBIDDEN', 'The folder is not shared with them')
  }

  return user
}

const folderNotifications = (c: Context<ShareEnv>) =>
  notifications(
    c.env,
    c.var.db,
    member(c),
    c.var.share.settings,
    c.var.share.folder.id
  )

export const folderNotificationRoutes = new Hono<ShareEnv>()
  .use('/s/:code/notifications', shareAccess)
  .get('/s/:code/notifications', async (c) =>
    c.json(await folderNotifications(c))
  )
  .put(
    '/s/:code/notifications',
    valid('json', folderNotificationsSchema),
    async (c) => {
      const { db, share } = c.var
      const { enabled } = c.req.valid('json')
      const user = member(c)

      if (enabled === null) {
        await db
          .delete(notificationPrefs)
          .where(
            and(
              eq(notificationPrefs.userId, user.id),
              eq(notificationPrefs.folderId, share.folder.id)
            )
          )
      } else {
        await savePref(db, user.id, share.folder.id, enabled)
      }

      return c.json(await folderNotifications(c))
    }
  )

export const notificationRoutes = new Hono<AppEnv>()
  .get('/notifications', async (c) =>
    c.json(await accountNotifications(c, await signedIn(c)))
  )
  .put('/notifications', valid('json', notificationsSchema), async (c) => {
    const user = await signedIn(c)
    await savePref(c.var.db, user.id, null, c.req.valid('json').enabled)

    return c.json(await accountNotifications(c, user))
  })
  /** Mail programs without one-click unsubscribing open the List-Unsubscribe address. It changes nothing. */
  .get('/unsubscribe', (c) =>
    c.redirect(
      `${UNSUBSCRIBE_PATH}#${new URLSearchParams({ token: c.req.query('token') ?? '' })}`,
      302
    )
  )
  /**
   * Both the button on the unsubscribe page and mail providers (RFC 8058), which send no cookies and may
   * send any Origin: the token alone decides.
   */
  .post('/unsubscribe', valid('query', unsubscribeSchema), async (c) => {
    const secret = c.env.BETTER_AUTH_SECRET
    const { token } = c.req.valid('query')
    const target = secret ? readUnsubscribeToken(secret, token) : null

    if (!target) {
      throw new ApiError(400, 'INVALID_TOKEN', 'Unknown unsubscribe link')
    }

    await savePref(c.var.db, target.userId, target.folderId, false)

    return c.json({ ok: true })
  })
