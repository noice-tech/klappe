/**
 * The team: who is on it, invites to it, changing roles and removing people. user.role is the only place
 * that says who is an owner or a team member, and database triggers (migration 0008) keep the last owner,
 * also when two owners remove each other at the same moment.
 *
 * OWNER_PASSWORD signs in to one account (`ownerPasswordAccount`). When that account is removed or stops being
 * an owner, the password of that moment stops working (`retired_owner_password`): whoever knows it would
 * otherwise sign in as one of the other owners. A new OWNER_PASSWORD works again, for the next owner.
 */
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  ne,
  notExists,
  sql
} from 'drizzle-orm'
import type { Context } from 'hono'
import type { TeamInviteResultDto, TeamPersonDto } from '../../shared/api'
import { OWNER_ID, PLACEHOLDER_EMAIL } from '../../shared/constants'
import type { Role, TeamRole } from '../../shared/roles'
import {
  account,
  folderAccess,
  session,
  settings,
  teamInvites,
  user,
  type Db
} from '../db'
import type { Env, OwnerEnv } from '../env'
import { emailLocale, emailUnavailable, teamInviteEmail } from './email'
import { ApiError } from './errors'
import { sha256Hex } from './hash'
import { copiedLinkSignsInAgain, mailInvite, newInvite } from './invites'
import { ownerPasswordMark } from './password'

const notFound = () => new ApiError(404, 'NOT_FOUND', 'No such person')

/** Whom OWNER_PASSWORD signs in: the first owner, and once they left, the owner whose account is the oldest. */
export const ownerPasswordAccount = (db: Db) =>
  db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.role, 'owner'))
    .orderBy(desc(sql`${user.id} = ${OWNER_ID}`), asc(user.createdAt))
    .limit(1)

const people = (db: Db, userId?: string) =>
  db
    .select({
      user,
      invite: teamInvites,
      ownerPassword: sql<number>`${user.id} = (${ownerPasswordAccount(db)})`
    })
    .from(user)
    .leftJoin(teamInvites, eq(teamInvites.userId, user.id))
    .where(userId === undefined ? undefined : eq(user.id, userId))
    .orderBy(
      sql`CASE ${user.role} WHEN 'owner' THEN 0 WHEN 'member' THEN 1 ELSE 2 END`,
      asc(user.createdAt)
    )

type PersonRow = Awaited<ReturnType<typeof people>>[number]

function toPerson(
  { user: u, invite, ownerPassword }: PersonRow,
  { env, var: { now, user: me } }: Context<OwnerEnv>
): TeamPersonDto {
  return {
    userId: u.id,
    name: u.name,
    email: u.email === PLACEHOLDER_EMAIL ? null : u.email,
    role: u.role,
    you: u.id === me.id,
    pending: !u.signedIn,
    invite: invite && {
      role: invite.role,
      expiresAt: invite.expiresAt,
      expired: invite.expiresAt <= now
    },
    canSendLink:
      u.role !== 'guest' &&
      u.id !== me.id &&
      u.id !== OWNER_ID &&
      copiedLinkSignsInAgain(env, u),
    ownerPassword: Boolean(env.OWNER_PASSWORD && ownerPassword)
  }
}

export const listTeam = async (c: Context<OwnerEnv>) =>
  (await people(c.var.db)).map((p) => toPerson(p, c))

/** Creates or replaces this person's invite. */
async function saveInvite(
  c: Context<OwnerEnv>,
  userId: string,
  role: TeamRole,
  emailed: boolean
): Promise<string> {
  const { path, row } = await newInvite(emailed, c.var.now, { for: 'team' })
  const values = { ...row, role, invitedByUserId: c.var.user.id }

  await c.var.db
    .insert(teamInvites)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: teamInvites.userId, set: values })

  return path
}

/**
 * Invites an account to the team; an earlier invite of theirs stops working. Without `role` the invite is
 * sent again as it was, or it is a new link for somebody on the team (`canSendLink`).
 */
export async function sendTeamInvite(
  c: Context<OwnerEnv>,
  userId: string,
  locale: string | undefined,
  role?: TeamRole
): Promise<TeamInviteResultDto> {
  const { db, settings: s } = c.var
  const [row] = await people(db, userId)

  if (!row) {
    throw notFound()
  }

  const { user: person, invite } = row

  const as =
    role ??
    invite?.role ??
    (toPerson(row, c).canSendLink && person.role !== 'guest'
      ? person.role
      : null)

  if (!as) {
    throw notFound()
  }

  const hasEmail = emailUnavailable(c.env) === null

  const emailed =
    hasEmail &&
    (await mailInvite(
      c.env,
      person.email,
      s.displayName,
      teamInviteEmail(
        emailLocale(locale, c.req.raw.headers),
        s.displayName,
        { person: person.name, role: as },
        new URL(await saveInvite(c, userId, as, true), c.req.url).href
      )
    ))

  const path = emailed ? null : await saveInvite(c, userId, as, false)
  const [after] = await people(db, userId)

  if (!after) {
    throw notFound()
  }

  return {
    person: toPerson(after, c),
    delivery: emailed
      ? 'email'
      : !person.signedIn || copiedLinkSignsInAgain(c.env, person)
        ? 'link'
        : 'account',
    path,
    emailFailed: hasEmail && !emailed
  }
}

/** Also deletes the account if it only existed for this invite. */
export async function withdrawTeamInvite(db: Db, userId: string) {
  await db.batch([
    db.delete(teamInvites).where(eq(teamInvites.userId, userId)),
    db.delete(user).where(
      and(
        eq(user.id, userId),
        eq(user.role, 'guest'),
        eq(user.signedIn, false),
        notExists(
          db
            .select({ one: sql`1` })
            .from(folderAccess)
            .where(eq(folderAccess.userId, userId))
        )
      )
    )
  ])
}

/**
 * Uses a team invite up and gives the person their role; of two requests with the same token only one gets
 * it. null when it is unknown, used, withdrawn or expired.
 *
 * While nobody proved that the mailbox is theirs, a team member may have opened a guest's account with a link
 * to a folder. The sessions and the password from that time end in the same step that makes it a team account.
 */
export async function joinTeam(db: Db, token: string, now: number) {
  const valid = and(
    eq(teamInvites.tokenHash, await sha256Hex(token)),
    gt(teamInvites.expiresAt, now)
  )

  const [invite] = await db.select().from(teamInvites).where(valid)

  if (!invite) {
    return null
  }

  const invited = db
    .select({ id: teamInvites.userId })
    .from(teamInvites)
    .where(valid)

  const unproven = db
    .select({ id: teamInvites.userId })
    .from(teamInvites)
    .innerJoin(user, eq(user.id, teamInvites.userId))
    .where(
      and(
        valid,
        eq(user.emailVerified, false),
        invite.emailed ? undefined : eq(user.role, 'guest')
      )
    )

  const [, , [joined]] = await db.batch([
    db.delete(session).where(inArray(session.userId, unproven)),
    db.delete(account).where(inArray(account.userId, unproven)),
    db
      .update(user)
      .set({
        role: invite.role,
        ...(invite.emailed && { emailVerified: true }),
        updatedAt: new Date(now)
      })
      .where(inArray(user.id, invited))
      .returning()
  ])

  return joined ? { user: joined, emailed: invite.emailed } : null
}

/** Goes before a change that ends this person's role as an owner, in the same batch. */
const retireOwnerPassword = (db: Db, env: Env, userId: string) =>
  db
    .update(settings)
    .set({
      retiredOwnerPassword: env.OWNER_PASSWORD
        ? ownerPasswordMark(env.OWNER_PASSWORD, env.BETTER_AUTH_SECRET!)
        : null
    })
    .where(sql`${userId} = (${ownerPasswordAccount(db)})`)

/** Guests are invited instead, so that nobody who can open a guest's account gets into the team with it. */
export async function changeRole(
  c: Context<OwnerEnv>,
  userId: string,
  role: Role
): Promise<TeamPersonDto> {
  const { db, now } = c.var

  const change = db
    .update(user)
    .set({ role, updatedAt: new Date(now) })
    .where(and(eq(user.id, userId), ne(user.role, 'guest')))
    .returning({ id: user.id })

  const [changed] =
    role === 'owner'
      ? await change
      : (await db.batch([retireOwnerPassword(db, c.env, userId), change]))[1]

  const [row] = changed ? await people(db, userId) : []

  if (!row) {
    throw notFound()
  }

  return toPerson(row, c)
}

/**
 * Deletes an account with its sessions, passwords, access, invites, email settings and the emails still to be
 * sent about its uploads in one step (ON DELETE CASCADE and a trigger).
 * Better Auth's removeUser needs several, and would end the sessions of a last owner before it fails.
 */
export async function removePerson(c: Context<OwnerEnv>, userId: string) {
  const { db } = c.var

  const removal = db
    .delete(user)
    .where(eq(user.id, userId))
    .returning({ id: user.id })

  const [, [removed]] = await db.batch([
    retireOwnerPassword(db, c.env, userId),
    removal
  ])

  if (!removed) {
    throw notFound()
  }
}
