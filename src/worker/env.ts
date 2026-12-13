/** Worker bindings (see wrangler.jsonc). Secrets are optional: a missing secret is `undefined`. */
export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  ASSETS: Fetcher;
  /** Owner password (secret). Missing/empty → owner login disabled, setup message shown. */
  OWNER_PASSWORD?: string;
  /** Optional separate HMAC key for session cookies (secret). */
  SESSION_SECRET?: string;
}

/** Hono generics used by every route module. */
export interface AppEnv {
  Bindings: Env;
  Variables: {
    /** Request time (ms), set once by middleware; use instead of Date.now() for testability. */
    now: number;
  };
}
