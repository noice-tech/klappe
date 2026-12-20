import path from 'node:path'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(
            path.join(import.meta.dirname, 'migrations')
          ),
          OWNER_PASSWORD: 'test-owner-password',
          BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret',
          /** Over whatever .dev.vars has. */
          OWNER_EMAIL: '',
          EMAIL_FROM: ''
        }
      }
    }))
  ],
  test: {
    include: ['test/worker/**/*.test.ts', 'test/unit/**/*.test.ts'],
    setupFiles: ['./test/worker/setup/apply-migrations.ts']
  }
})
