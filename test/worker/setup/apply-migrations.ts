import { applyD1Migrations, env } from 'cloudflare:test'

// EXTERNAL: vitest-pool-workers isolates storage per test file, so migrations run once per file (idempotent).
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
