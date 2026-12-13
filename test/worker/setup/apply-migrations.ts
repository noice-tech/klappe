import { applyD1Migrations, env } from "cloudflare:test";

// Storage is isolated per test FILE; migrations are applied once per file (idempotent).
await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
