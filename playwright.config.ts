import { defineConfig, devices } from '@playwright/test'

/** E2E_PORT lets parallel worktrees run their own server (default 5199, the `pnpm dev` port). */
const PORT = Number(process.env.E2E_PORT ?? 5199)

process.env.KLAPPE_E2E_BASE_URL ??= `http://localhost:${PORT}`

export default defineConfig({
  testDir: './test/e2e',
  outputDir: './test-results',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  fullyParallel: false, // one local dev server + shared local D1/R2 state
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    acceptDownloads: true
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } }
  ],
  webServer: {
    // Fresh local state per run lives in .wrangler/state (Vite plugin default). E2E helpers reset data via the UI/API.
    command:
      PORT === 5199
        ? `pnpm db:migrate:local && pnpm dev`
        : `pnpm db:migrate:local && vite dev --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    stdout: 'pipe'
  }
})
