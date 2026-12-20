/**
 * Invites to a folder: access for one person, plus a link that starts their account. Invites to the team
 * (lib/team.ts) have the same kind of link. It is single use, lasts INVITE_TTL_MS and is stored only as a
 * hash. `acceptInvite` (the Better Auth endpoint in lib/auth.ts) decides whether a link may sign somebody in.
 */
import { and, asc, eq, sql } from 'drizzle-orm'
import type { Context } from 'hono'
import type { FolderPersonDto, InviteResultDto } from '../../shared/api'
import { INVITE_PATH, INVITE_TTL_MS } from '../../shared/constants'
import { newId } from '../../shared/ids'
import { sharePath } from '../../shared/slug'
import { folderAccess, folderInvites, user, type Db, type Folder } from '../db'
import type { Env, OwnerEnv } from '../env'
import {
  emailLocale,
  emailUnavailable,
  inviteEmail,
  sendEmail,
  type EmailContent
} from './email'
import { ApiError, errorMessage } from './errors'
import { sha256Hex } from './hash'

const people = (db: Db, folderId: string, userId?: string) =>
  db
    .select({
      userId: folderAccess.userId,
      name: user.name,
      email: user.email,
      role: folderAccess.role,
      signedIn: user.signedIn,
      emailVerified: user.emailVerified,
      expiresAt: folderInvites.expiresAt
    })
    .from(folderAccess)
    .innerJoin(user, eq(user.id, folderAccess.userId))
    .leftJoin(
      folderInvites,
      and(
        eq(folderInvites.folderId, folderAccess.folderId),
        eq(folderInvites.userId, folderAccess.userId)
      )
    )
    .where(
      and(
        eq(folderAccess.folderId, folderId),
        userId === undefined ? undefined : eq(folderAccess.userId, userId)
      )
    )
    .orderBy(asc(folderAccess.createdAt), asc(user.name))

type PersonRow = Awaited<ReturnType<typeof people>>[number]

const toPerson = (
  { signedIn, emailVerified: _, expiresAt, ...person }: PersonRow,
  now: number
): FolderPersonDto => ({
  ...person,
  pending: !signedIn,
  invite: expiresAt !== null && expiresAt > now ? { expiresAt } : null
})

export const listPeople = async (db: Db, folderId: string, now: number) =>
  (await people(db, folderId)).map((p) => toPerson(p, now))

/** A new token: what the database keeps of it, and the link with the token and `params`. */
export async function newInvite(
  emailed: boolean,
  now: number,
  params: Record<string, string> = {}
) {
  const token = newId() + newId()

  return {
    path: `${INVITE_PATH}#${new URLSearchParams({ token, ...params })}`,
    row: {
      tokenHash: await sha256Hex(token),
      emailed,
      expiresAt: now + INVITE_TTL_MS,
      createdAt: now
    }
  }
}

/** False when Cloudflare refused the message. */
export async function mailInvite(
  env: Env,
  to: string,
  senderName: string,
  content: EmailContent
): Promise<boolean> {
  try {
    await sendEmail(env, to, senderName, content)

    return true
  } catch (e) {
    console.error('invite email failed', errorMessage(e))

    return false
  }
}

async function createInvite(
  db: Db,
  key: { folderId: string; userId: string },
  by: { emailed: boolean; invitedByUserId: string },
  now: number
): Promise<string> {
  const { path, row: invite } = await newInvite(by.emailed, now)
  const row = { ...invite, invitedByUserId: by.invitedByUserId }

  await db
    .insert(folderInvites)
    .values({ ...key, ...row })
    .onConflictDoUpdate({
      target: [folderInvites.folderId, folderInvites.userId],
      set: row
    })

  return path
}

/**
 * Whether a copied link may sign in to an account that is in use already. Without email it is the only way
 * back in for somebody who signed out or changes devices. It stops once the mailbox is proven or email works.
 * Only for links made by an owner: a team member could use one to become somebody else.
 */
export const copiedLinkSignsInAgain = (
  env: Env,
  account: { emailVerified: boolean }
) => emailUnavailable(env) !== null && !account.emailVerified

/**
 * Tells a person with access about the folder; an earlier link of theirs stops working. The link goes
 * either to their mailbox or, without email, to whoever invites. In the second case it only works for an
 * account nobody has signed in to yet, or with `copiedLinkSignsInAgain`, else the inviter could use it to
 * become that person. Everybody else gets the folder's own link and signs in as usual.
 */
export async function sendInvite(
  c: Context<OwnerEnv>,
  folder: Folder,
  userId: string,
  locale: string | undefined
): Promise<InviteResultDto> {
  const { db, now, settings } = c.var
  const key = { folderId: folder.id, userId }
  const [before] = await people(db, folder.id, userId)

  if (!before) {
    throw new ApiError(404, 'NOT_FOUND', 'The folder is not shared with them')
  }

  const hasEmail = emailUnavailable(c.env) === null
  const { id: invitedByUserId, role } = c.var.user

  const linkSignsIn =
    !before.signedIn ||
    (role === 'owner' && copiedLinkSignsInAgain(c.env, before))

  let emailed = false
  let path: string | null = null

  if (hasEmail) {
    const link = await createInvite(
      db,
      key,
      { emailed: true, invitedByUserId },
      now
    )

    emailed = await mailInvite(
      c.env,
      before.email,
      settings.displayName,
      inviteEmail(
        emailLocale(locale, c.req.raw.headers),
        settings.displayName,
        { person: before.name, folder: folder.name },
        new URL(link, c.req.url).href
      )
    )
  }

  if (!emailed && linkSignsIn) {
    path = await createInvite(db, key, { emailed: false, invitedByUserId }, now)
  } else if (!emailed) {
    await db
      .delete(folderInvites)
      .where(
        and(
          eq(folderInvites.folderId, folder.id),
          eq(folderInvites.userId, userId)
        )
      )
    path = sharePath(folder.slug, folder.showSlug, folder.code)
  }

  const [after] = await people(db, folder.id, userId)

  if (!after) {
    throw new ApiError(404, 'NOT_FOUND', 'The folder is not shared with them')
  }

  return {
    person: toPerson(after, now),
    delivery: emailed ? 'email' : linkSignsIn ? 'link' : 'folder',
    path,
    emailFailed: hasEmail && !emailed
  }
}

/**
 * Uses an invite up: of two requests with the same token only one gets it. null when it is unknown, used,
 * replaced or expired.
 */
export async function takeInvite(db: Db, token: string, now: number) {
  const [invite] = await db
    .delete(folderInvites)
    .where(eq(folderInvites.tokenHash, await sha256Hex(token)))
    .returning()

  return invite && invite.expiresAt > now ? invite : null
}

/** True for exactly one caller, and only while nobody has ever signed in to this account. */
export async function claimFirstSignIn(
  db: Db,
  userId: string
): Promise<boolean> {
  const claimed = await db
    .update(user)
    .set({ signedIn: true })
    .where(and(eq(user.id, userId), sql`${user.signedIn} = 0`))
    .returning({ id: user.id })

  return claimed.length === 1
}
