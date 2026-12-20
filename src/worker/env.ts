/// <reference types="vite/client" />
import type { Db, Settings, ShareContext } from './db'
import type { SessionUser } from './lib/auth'

/** Vite dev server. False in builds and tests. */
export const IS_DEV =
  import.meta.env?.DEV === true && import.meta.env?.MODE !== 'test'

/** Worker bindings (see wrangler.jsonc). Secrets are optional: a missing secret is `undefined`. */
export interface Env {
  DB: D1Database
  FILES: R2Bucket
  ASSETS: Fetcher
  /** Sign-in attempts per client IP. */
  AUTH_LIMITER: RateLimit
  /** Unknown or expired link codes per client IP. */
  LINK_LIMITER: RateLimit
  /** Cloudflare Email Service. Emails also need EMAIL_FROM. */
  EMAIL?: SendEmail
  /** Sender address, on a domain that is set up for sending. */
  EMAIL_FROM?: string
  /** Signs session cookies (at least 32 characters). Missing → nobody can sign in. */
  BETTER_AUTH_SECRET?: string
  /** The owner's address. Missing → only OWNER_PASSWORD signs in. */
  OWNER_EMAIL?: string
  /** Recovery sign-in for the owner. */
  OWNER_PASSWORD?: string
}

declare global {
  namespace Cloudflare {
    /** Types `env` from cloudflare:workers. */
    interface Env extends WorkerEnv {}
  }
}

type WorkerEnv = Env

export interface AppEnv {
  Bindings: Env
  Variables: {
    /** Request time (ms), set once by middleware. */
    now: number
    db: Db
  }
}

/** Behind `ownerOnly` or `teamOnly`. */
export interface OwnerEnv extends AppEnv {
  Variables: AppEnv['Variables'] & {
    settings: Settings
    user: SessionUser
  }
}

export interface ShareEnv extends AppEnv {
  Variables: AppEnv['Variables'] & { share: ShareContext }
}
