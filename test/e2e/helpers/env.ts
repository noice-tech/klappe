/**
 * E2E environment: repo paths, the owner password from `.dev.vars` (the same file the Vite dev
 * server reads), unique names and per-test client IPs.
 */
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
  '..'
)

/** Base URL when no Playwright `baseURL` is at hand (same port as playwright.config.ts). */
export const DEFAULT_BASE_URL =
  process.env.KLAPPE_E2E_BASE_URL ?? 'http://localhost:5199'

/** Parses a dotenv-style file (KEY=VALUE, optional quotes, # comments). */
export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {}

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()

    if (!line || line.startsWith('#')) {
      continue
    }

    const eq = line.indexOf('=')

    if (eq <= 0) {
      continue
    }

    const key = line.slice(0, eq).trim()
    let value = line.slice(eq + 1).trim()

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }

    out[key] = value
  }

  return out
}

let cachedPassword: string | undefined

/**
 * The owner password the dev server was started with. The dev server reads `.dev.vars`, so that file
 * is the source of truth; `KLAPPE_OWNER_PASSWORD` only overrides it when testing against a server
 * that was started differently (e.g. a deployed instance via KLAPPE_E2E_BASE_URL).
 */
export function ownerPassword(): string {
  if (cachedPassword !== undefined) {
    return cachedPassword
  }

  const fromEnv = process.env.KLAPPE_OWNER_PASSWORD

  if (fromEnv) {
    return (cachedPassword = fromEnv)
  }

  const file = path.join(REPO_ROOT, '.dev.vars')

  if (!existsSync(file)) {
    throw new Error(
      'E2E: .dev.vars is missing. Create it with OWNER_PASSWORD=<something> before starting the dev server ' +
        '(CI: write it before `pnpm e2e`).'
    )
  }

  const value = parseDotEnv(readFileSync(file, 'utf8')).OWNER_PASSWORD

  if (!value) {
    throw new Error(
      'E2E: OWNER_PASSWORD is empty in .dev.vars — owner login would be disabled.'
    )
  }

  return (cachedPassword = value)
}

/**
 * A folder name that is unique across runs (local D1 state persists between runs). Only characters
 * that are safe in file names (it becomes the ZIP name / download root directory).
 */
export function uniqueName(prefix: string): string {
  const stamp = new Date()
    .toISOString()
    .slice(0, 19)
    .replace(/[-:]/g, '')
    .replace('T', '-')

  return `${prefix} ${stamp} ${randomBytes(3).toString('hex')}`
}

/**
 * A random address from 198.18.0.0/15 (RFC 2544 benchmarking range). Sent as `CF-Connecting-IP`
 * (Miniflare only sets that header when it is absent), so every test has its own rate-limit
 * buckets (login attempts, failed link lookups) and tests never throttle each other.
 */
export function randomClientIp(): string {
  const b = randomBytes(3)

  return `198.${18 + (b[0]! & 1)}.${b[1]!}.${Math.max(1, b[2]!)}`
}
