import type { Db, Settings, ShareContext } from './db'

/** Worker bindings (see wrangler.jsonc). Secrets are optional: a missing secret is `undefined`. */
export interface Env {
  DB: D1Database
  FILES: R2Bucket
  ASSETS: Fetcher
  /** Owner login attempts per client IP. */
  LOGIN_LIMITER: RateLimit
  /** Unknown or expired link codes per client IP. */
  LINK_LIMITER: RateLimit
  /** Owner password (secret). Missing/empty → owner login disabled, setup message shown. */
  OWNER_PASSWORD?: string
  /** Optional separate HMAC key for session cookies (secret). */
  SESSION_SECRET?: string
}

export interface AppEnv {
  Bindings: Env
  Variables: {
    /** Request time (ms), set once by middleware. */
    now: number
    db: Db
  }
}

export interface OwnerEnv extends AppEnv {
  Variables: AppEnv['Variables'] & { settings: Settings }
}

export interface ShareEnv extends AppEnv {
  Variables: AppEnv['Variables'] & { share: ShareContext }
}
