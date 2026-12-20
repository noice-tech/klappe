/**
 * Accounts and sessions (Better Auth). Only the endpoints listed in api/auth.ts are reachable over
 * HTTP; everything else here is for the Worker itself through `auth.api`.
 */
import {
  APIError,
  createAuthEndpoint,
  createAuthMiddleware,
  sensitiveSessionMiddleware,
  setPassword
} from 'better-auth/api'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { setSessionCookie } from 'better-auth/cookies'
import { betterAuth, type BetterAuthOptions } from 'better-auth/minimal'
import { admin } from 'better-auth/plugins/admin'
import { magicLink } from 'better-auth/plugins/magic-link'
import { timingSafeEqual } from 'node:crypto'
import { env, waitUntil } from 'cloudflare:workers'
import { asc, desc, eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import {
  MAGIC_LINK_TTL_SECONDS,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  SESSION_TTL_SECONDS,
  SIGN_IN_LINK_PATH
} from '../../shared/constants'
import { accessControl, roles, type Role } from '../../shared/roles'
import { displayNameSchema, loginSchema } from '../../shared/schemas'
import {
  account,
  getDb,
  loadSettings,
  session,
  user,
  verification
} from '../db'
import { IS_DEV } from '../env'
import { emailLocale, sendEmail, signInEmail, type EmailLocale } from './email'
import { errorMessage } from './errors'
import { hashPassword, verifyPassword } from './password'

/** The account of whoever runs the instance: OWNER_PASSWORD signs in to it. Migration 0005 uses the id too. */
const OWNER_ID = 'owner'

/** Stands in until OWNER_EMAIL is set. `.invalid` never receives mail. */
const PLACEHOLDER_EMAIL = 'owner@klappe.invalid'

const MIN_SECRET_LENGTH = 32

type User = typeof user.$inferSelect

export interface SessionUser {
  id: string
  name: string
  /** null until OWNER_EMAIL is set. */
  email: string | null
  role: Role
}

const db = getDb(env.DB)

export const ownerPasswordSet = () => Boolean(env.OWNER_PASSWORD)

function ownerEmail(): string | null {
  const value = env.OWNER_EMAIL?.trim().toLowerCase()

  if (!value) {
    return null
  }

  const email = z.email().safeParse(value)

  if (!email.success) {
    console.warn('OWNER_EMAIL is not an email address; ignoring it')
  }

  return email.data ?? null
}

async function findOwner(): Promise<User | undefined> {
  const [owner] = await db
    .select()
    .from(user)
    .where(eq(user.role, 'owner'))
    .orderBy(desc(sql`${user.id} = ${OWNER_ID}`), asc(user.createdAt))
    .limit(1)

  return owner
}

/**
 * The owner's account, created when there is none. It keeps its id when OWNER_EMAIL is added or
 * changed later, so folders, files and sessions stay with it.
 */
export async function ensureOwner(): Promise<User> {
  const email = ownerEmail()
  const owner = await findOwner()

  if (!owner) {
    try {
      await auth!.api.createUser({
        body: {
          email: email ?? PLACEHOLDER_EMAIL,
          name: 'Owner',
          role: 'owner',
          data: { id: OWNER_ID, emailVerified: email !== null }
        }
      })
    } catch (e) {
      const created = await findOwner()

      if (!created) {
        throw e
      }

      return created
    }

    return (await findOwner())!
  }

  if (owner.id !== OWNER_ID || !email || owner.email === email) {
    return owner
  }

  try {
    const [updated] = await db
      .update(user)
      .set({ email, emailVerified: true, updatedAt: new Date() })
      .where(eq(user.id, OWNER_ID))
      .returning()

    return updated ?? owner
  } catch (e) {
    if (!errorMessage(e).includes('UNIQUE constraint failed: user.email')) {
      throw e
    }

    console.warn('OWNER_EMAIL belongs to another account; keeping the old one')

    return owner
  }
}

const hasOwnerRole = (role: unknown) =>
  typeof role === 'string' && role.split(',').includes('owner')

/** Only an owner makes someone an owner; `bootstrap` is the one exception. */
function guardOwnerRole(role: unknown, actor: unknown, bootstrap = false) {
  const actorRole = (actor as { role?: unknown } | undefined)?.role

  if (hasOwnerRole(role) && !hasOwnerRole(actorRole) && !bootstrap) {
    throw new APIError('FORBIDDEN', {
      code: 'FORBIDDEN',
      message: 'Only an owner can make someone an owner'
    })
  }
}

/** Compares SHA-256 digests, so timing leaks nothing about the password. Needs no Workers Paid. */
async function isOwnerPassword(candidate: string): Promise<boolean> {
  const sha256 = (s: string) =>
    crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))

  const [a, b] = await Promise.all([
    sha256(candidate),
    sha256(env.OWNER_PASSWORD!)
  ])

  return timingSafeEqual(new Uint8Array(a), new Uint8Array(b))
}

async function requireOwnerPassword(candidate: string): Promise<void> {
  if (!ownerPasswordSet()) {
    throw new APIError('SERVICE_UNAVAILABLE', {
      code: 'LOGIN_DISABLED',
      message: 'OWNER_PASSWORD is not configured'
    })
  }

  if (!(await isOwnerPassword(candidate))) {
    throw new APIError('UNAUTHORIZED', {
      code: 'INVALID_PASSWORD',
      message: 'Wrong password'
    })
  }
}

/** Sends nothing when nobody has this address. Runs after the response, which is the same either way. */
async function sendSignInLink(
  email: string,
  url: string,
  locale: EmailLocale
): Promise<void> {
  const [known] = await db
    .select({ email: user.email })
    .from(user)
    .where(eq(user.email, email.toLowerCase()))

  if (!known || known.email === PLACEHOLDER_EMAIL) {
    return
  }

  const { displayName } = await loadSettings(db)

  await sendEmail(
    env,
    known.email,
    displayName,
    signInEmail(locale, displayName, url)
  )
}

const klappePlugin = {
  id: 'klappe',
  endpoints: {
    signInOwnerPassword: createAuthEndpoint(
      '/sign-in/owner-password',
      { method: 'POST', body: loginSchema },
      async (ctx) => {
        await requireOwnerPassword(ctx.body.password)
        const owner = await ensureOwner()

        const created = await ctx.context.internalAdapter.createSession(
          owner.id
        )

        await setSessionCookie(ctx, { session: created, user: owner })

        return ctx.json({ success: true })
      }
    ),
    /** A first password. Changing one needs the current password (`/change-password`) or the owner password. */
    setFirstPassword: createAuthEndpoint(
      '/set-password',
      {
        method: 'POST',
        body: z.object({ newPassword: z.string() }),
        use: [sensitiveSessionMiddleware]
      },
      async (ctx) => {
        if (ctx.context.session.user.email === PLACEHOLDER_EMAIL) {
          throw new APIError('CONFLICT', {
            code: 'OWNER_EMAIL_MISSING',
            message: 'Set OWNER_EMAIL before setting a password'
          })
        }

        return ctx.json(await setPassword({ ...ctx, asResponse: false }))
      }
    ),
    /** For an owner who does not know the current password. Ends every other session. */
    replacePassword: createAuthEndpoint(
      '/replace-password',
      {
        method: 'POST',
        body: z.object({
          ownerPassword: loginSchema.shape.password,
          newPassword: z.string()
        }),
        use: [sensitiveSessionMiddleware]
      },
      async (ctx) => {
        const { user: owner } = ctx.context.session
        const { ownerPassword, newPassword } = ctx.body
        const { internalAdapter, password } = ctx.context

        if (!hasOwnerRole(owner.role)) {
          throw new APIError('FORBIDDEN', {
            code: 'FORBIDDEN',
            message: 'Only an owner can use the owner password'
          })
        }

        await requireOwnerPassword(ownerPassword)

        if (newPassword.length < MIN_PASSWORD_LENGTH) {
          throw new APIError('BAD_REQUEST', {
            code: 'PASSWORD_TOO_SHORT',
            message: 'Password too short'
          })
        }

        if (newPassword.length > MAX_PASSWORD_LENGTH) {
          throw new APIError('BAD_REQUEST', {
            code: 'PASSWORD_TOO_LONG',
            message: 'Password too long'
          })
        }

        if (!(await internalAdapter.findCredentialAccount(owner.id))) {
          throw new APIError('BAD_REQUEST', {
            code: 'CREDENTIAL_ACCOUNT_NOT_FOUND',
            message: 'There is no password to replace'
          })
        }

        await internalAdapter.updatePassword(
          owner.id,
          await password.hash(newPassword)
        )
        await internalAdapter.deleteUserSessions(owner.id)
        const created = await internalAdapter.createSession(owner.id)
        await setSessionCookie(ctx, { session: created, user: owner })

        return ctx.json({ success: true })
      }
    )
  }
} satisfies NonNullable<BetterAuthOptions['plugins']>[number]

export const authOptions = (secret: string) =>
  ({
    appName: 'Klappe',
    basePath: '/api/auth',
    secret,
    // EXTERNAL: without `baseURL`, Better Auth takes the origin from the request URL and trusts only that
    // origin. Cloudflare routes a request here by its host, so it is always one of this instance's own.
    // `allowedHosts` cannot list a custom domain we do not know, and '*' would trust every origin.
    database: drizzleAdapter(db, {
      provider: 'sqlite',
      schema: { user, session, account, verification }
    }),
    telemetry: { enabled: false },
    logger: { level: 'error' },
    onAPIError: {
      onError(e) {
        if (!(e instanceof APIError) || e.statusCode >= 500) {
          console.error(e)
        }
      }
    },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      password: { hash: hashPassword, verify: verifyPassword }
    },
    account: { accountLinking: { enabled: false } },
    session: {
      expiresIn: SESSION_TTL_SECONDS,
      updateAge: 24 * 60 * 60,
      /** Listing sessions would otherwise need a sign-in from the last day. */
      freshAge: 0,
      cookieCache: { enabled: false }
    },
    rateLimit: {
      enabled: true,
      customStorage: {
        async consume(key) {
          const { success } = await env.AUTH_LIMITER.limit({ key })

          return { allowed: success, retryAfter: success ? null : 60 }
        }
      },
      /** These need a session already, and every page load reads it. */
      customRules: {
        '/get-session': false,
        '/list-sessions': false,
        '/list-accounts': false,
        '/revoke-*': false,
        '/sign-out': false,
        '/update-user': false
      }
    },
    advanced: {
      cookiePrefix: 'klappe',
      /** Safari refuses Secure cookies on http://localhost. */
      useSecureCookies: !IS_DEV,
      defaultCookieAttributes: { sameSite: 'strict', httpOnly: true },
      disableOriginCheck: false,
      ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] },
      backgroundTasks: { handler: waitUntil },
      database: { validateSchema: true }
    },
    databaseHooks: {
      user: {
        create: {
          async before(data, ctx) {
            const actor = ctx?.context.session?.user

            guardOwnerRole(
              (data as { role?: unknown }).role,
              actor,
              !actor && data.id === OWNER_ID
            )
          }
        },
        update: {
          async before(data, ctx) {
            guardOwnerRole(
              (data as { role?: unknown }).role,
              ctx?.context.session?.user
            )
          }
        }
      }
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (
          ctx.path === '/sign-in/email' ||
          ctx.path === '/sign-in/magic-link'
        ) {
          await ensureOwner()
        }

        if (ctx.path === '/update-user') {
          const body = z
            .strictObject({ name: displayNameSchema })
            .safeParse(ctx.body)

          if (!body.success) {
            throw new APIError('BAD_REQUEST', {
              code: 'BAD_REQUEST',
              message: 'Only the name can be changed'
            })
          }

          return { context: { body: body.data } }
        }
      })
    },
    plugins: [
      admin({
        ac: accessControl,
        roles,
        adminRoles: ['owner'],
        defaultRole: 'guest'
      }),
      magicLink({
        expiresIn: MAGIC_LINK_TTL_SECONDS,
        storeToken: 'hashed',
        disableSignUp: true,
        /** The token goes into the fragment, so it never reaches a server log. */
        sendMagicLink({ email, token, metadata }, ctx) {
          const next: unknown = ctx!.body.callbackURL
          const link = new URL(SIGN_IN_LINK_PATH, ctx!.context.baseURL)

          if (typeof next === 'string' && next.startsWith('/')) {
            link.searchParams.set('next', next)
          }

          link.hash = new URLSearchParams({ token }).toString()

          waitUntil(
            sendSignInLink(
              email,
              link.href,
              emailLocale(metadata?.locale, ctx!.headers)
            ).catch((e: unknown) =>
              console.error('sign-in email failed', errorMessage(e))
            )
          )
        }
      }),
      klappePlugin
    ]
  }) satisfies BetterAuthOptions

/**
 * Created once at module scope: a lazy instance can hang its isolate when the request that creates it
 * is aborted (better-auth#10315). null without a proper BETTER_AUTH_SECRET; then nobody can sign in,
 * and everything that needs no account keeps working.
 */
export const auth =
  (env.BETTER_AUTH_SECRET ?? '').length >= MIN_SECRET_LENGTH
    ? betterAuth(authOptions(env.BETTER_AUTH_SECRET!))
    : null

export function toSessionUser(u: {
  id: string
  name: string
  email: string
  role?: string | null
}): SessionUser {
  return {
    id: u.id,
    name: u.name,
    email: u.email === PLACEHOLDER_EMAIL ? null : u.email,
    role: (u.role ?? 'guest') as Role
  }
}
