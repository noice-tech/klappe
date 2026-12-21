/**
 * Sharing a folder with people: who has access, inviting, inviting again and taking access away (team),
 * and the list of folders a guest finds on "Shared with you".
 */
import { and, desc, eq, gt, isNull, or } from 'drizzle-orm'
import { Hono } from 'hono'
import type {
  FolderAccessDto,
  InviteResultDto,
  SharedFolderListDto
} from '../../shared/api'
import { inviteSchema, resendInviteSchema } from '../../shared/schemas'
import { sharePath } from '../../shared/slug'
import {
  folderAccess,
  folders,
  isExpired,
  user,
  type Db,
  type Folder
} from '../db'
import type { AppEnv, OwnerEnv } from '../env'
import { currentUser, teamOnly } from '../lib/access'
import { auth, ensureOwner } from '../lib/auth'
import { ApiError } from '../lib/errors'
import { listPeople, sendInvite } from '../lib/invites'
import { valid } from '../lib/validate'

async function findFolder(
  db: Db,
  folderId: string,
  now: number
): Promise<Folder> {
  const [folder] = await db
    .select()
    .from(folders)
    .where(eq(folders.id, folderId))

  if (!folder || isExpired(folder.expiresAt, now)) {
    throw new ApiError(404, 'NOT_FOUND', 'Folder not found')
  }

  return folder
}

const findAccount = async (db: Db, email: string) =>
  (
    await db
      .select({ id: user.id, role: user.role })
      .from(user)
      .where(eq(user.email, email))
  )[0]

/** The account with this address. A new one is a guest without a password; an existing one is not changed. OWNER_EMAIL
 * may belong to the owner's account without being stored there yet, so that is settled first. */
export async function guestAccount(db: Db, email: string, name: string) {
  await ensureOwner()
  const known = await findAccount(db, email)

  if (known) {
    return known
  }

  try {
    await auth!.api.createUser({ body: { email, name, role: 'guest' } })
  } catch (e) {
    const created = await findAccount(db, email)

    if (!created) {
      throw e
    }

    return created
  }

  return (await findAccount(db, email))!
}

export const folderPeopleRoutes = new Hono<OwnerEnv>()
  .use('/admin/folders/:folderId/access', teamOnly)
  .use('/admin/folders/:folderId/access/*', teamOnly)
  .get('/admin/folders/:folderId/access', async (c) =>
    c.json<FolderAccessDto>({
      people: await listPeople(c.var.db, c.req.param('folderId'), c.var.now)
    })
  )
  .post(
    '/admin/folders/:folderId/access',
    valid('json', inviteSchema),
    async (c) => {
      const { db, now } = c.var
      const { email, name, role, locale } = c.req.valid('json')
      const folder = await findFolder(db, c.req.param('folderId'), now)
      const account = await guestAccount(db, email, name)

      if (account.role !== 'guest') {
        throw new ApiError(
          409,
          'ALREADY_ON_TEAM',
          'Owners and team members can open every folder'
        )
      }

      await db
        .insert(folderAccess)
        .values({
          folderId: folder.id,
          userId: account.id,
          role,
          invitedByUserId: c.var.user.id,
          createdAt: now
        })
        .onConflictDoUpdate({
          target: [folderAccess.folderId, folderAccess.userId],
          set: { role }
        })

      if (locale) {
        await db
          .update(user)
          .set({ locale })
          .where(and(eq(user.id, account.id), isNull(user.locale)))
      }

      return c.json<InviteResultDto>(
        await sendInvite(c, folder, account.id, locale)
      )
    }
  )
  .post(
    '/admin/folders/:folderId/access/:userId/invite',
    valid('json', resendInviteSchema),
    async (c) => {
      const folder = await findFolder(
        c.var.db,
        c.req.param('folderId'),
        c.var.now
      )

      return c.json<InviteResultDto>(
        await sendInvite(
          c,
          folder,
          c.req.param('userId'),
          c.req.valid('json').locale
        )
      )
    }
  )
  /** Also cancels their open invite (ON DELETE CASCADE). */
  .delete('/admin/folders/:folderId/access/:userId', async (c) => {
    await c.var.db
      .delete(folderAccess)
      .where(
        and(
          eq(folderAccess.folderId, c.req.param('folderId')),
          eq(folderAccess.userId, c.req.param('userId'))
        )
      )

    return c.body(null, 204)
  })

export const guestRoutes = new Hono<AppEnv>().get(
  '/shared-folders',
  async (c) => {
    const { db, now } = c.var
    const me = await currentUser(c)

    if (!me) {
      throw new ApiError(401, 'UNAUTHORIZED', 'Not signed in')
    }

    const rows = await db
      .select({ folder: folders, role: folderAccess.role })
      .from(folderAccess)
      .innerJoin(folders, eq(folders.id, folderAccess.folderId))
      .where(
        and(
          eq(folderAccess.userId, me.id),
          or(isNull(folders.expiresAt), gt(folders.expiresAt, now))
        )
      )
      .orderBy(desc(folders.lastActivityAt), desc(folders.createdAt))

    return c.json<SharedFolderListDto>({
      folders: rows.map(({ folder: f, role }) => ({
        name: f.name,
        sharePath: sharePath(f.slug, f.showSlug, f.code),
        role,
        expiresAt: f.expiresAt,
        lastActivityAt: f.lastActivityAt
      }))
    })
  }
)
