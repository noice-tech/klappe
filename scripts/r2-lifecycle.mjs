#!/usr/bin/env node
/**
 * Post-deploy step: set the R2 bucket's lifecycle configuration.
 *
 * R2 buckets ship with a default rule that aborts incomplete multipart uploads 7 days after they were
 * STARTED. Klappe wants "7 days of inactivity" (enforced by its own cron), so a large upload resumed on
 * day 8 must still be alive. Adding a second rule does not help (the earliest expiration wins), so this
 * script REPLACES the whole configuration with exactly one rule: abort incomplete multipart uploads
 * after 30 days. Klappe never uses object-expiry rules (expired folders are deleted by the cron).
 *
 * Best effort by design: whatever happens, it exits 0 and never fails the deploy. On failure it prints
 * how to run the command by hand.
 *
 * Usage:
 *   node scripts/r2-lifecycle.mjs              set the rule, then list the bucket's rules
 *   node scripts/r2-lifecycle.mjs --dry-run    print the bucket name and JSON, change nothing
 *   node scripts/r2-lifecycle.mjs --bucket X   override the bucket name
 * Environment:
 *   KLAPPE_SKIP_R2_LIFECYCLE=1                 skip the step entirely
 */
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const TAG = '[r2-lifecycle]'
const RULE_ID = 'klappe-abort-mpu'
const ABORT_AFTER_DAYS = 30
const BINDING = 'FILES'
const WRANGLER_TIMEOUT_MS = 120_000

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CONFIG_PATH = join(ROOT, 'wrangler.jsonc')

/** The lifecycle document accepted by `wrangler r2 bucket lifecycle set --file` (Cloudflare API shape). */
export function lifecyclePolicy() {
  return {
    rules: [
      {
        id: RULE_ID,
        enabled: true,
        conditions: { prefix: '' },
        abortMultipartUploadsTransition: {
          condition: { type: 'Age', maxAge: ABORT_AFTER_DAYS * 86_400 }
        }
      }
    ]
  }
}

/**
 * Removes // and /* *\/ comments and trailing commas from JSONC, leaving string contents untouched.
 * Enough for wrangler.jsonc; not a general JSON5 parser.
 */
export function stripJsonc(text) {
  return removeTrailingCommas(removeComments(text))
}

/** Index just past the string literal starting at `i` (which must be a double quote). */
function skipString(text, i) {
  let j = i + 1

  while (j < text.length && text[j] !== '"') {
    j += text[j] === '\\' ? 2 : 1
  }

  return Math.min(j + 1, text.length)
}

function removeComments(text) {
  let out = ''
  let i = 0
  const n = text.length

  while (i < n) {
    const ch = text[i]

    if (ch === '"') {
      const j = skipString(text, i)
      out += text.slice(i, j)
      i = j
    } else if (ch === '/' && text[i + 1] === '/') {
      while (i < n && text[i] !== '\n') {
        i++
      }
    } else if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? n : end + 2
    } else {
      out += ch
      i++
    }
  }

  return out
}

function removeTrailingCommas(text) {
  let out = ''
  let i = 0
  const n = text.length

  while (i < n) {
    const ch = text[i]

    if (ch === '"') {
      const j = skipString(text, i)
      out += text.slice(i, j)
      i = j
    } else if (ch === ',') {
      let k = i + 1

      while (k < n && /\s/.test(text[k])) {
        k++
      }

      if (text[k] !== '}' && text[k] !== ']') {
        out += ch
      }

      i++
    } else {
      out += ch
      i++
    }
  }

  return out
}

/** Finds the R2 bucket bound as FILES (or the only bucket) in a parsed Wrangler config. */
export function findBucket(config) {
  const buckets = Array.isArray(config?.r2_buckets) ? config.r2_buckets : []

  const entry =
    buckets.find((b) => b && b.binding === BINDING) ??
    (buckets.length === 1 ? buckets[0] : undefined)

  if (
    !entry ||
    typeof entry.bucket_name !== 'string' ||
    entry.bucket_name.length === 0
  ) {
    return null
  }

  return {
    name: entry.bucket_name,
    jurisdiction:
      typeof entry.jurisdiction === 'string' && entry.jurisdiction
        ? entry.jurisdiction
        : undefined
  }
}

function parseArgs(argv) {
  const args = { dryRun: false, bucket: undefined }

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]

    if (a === '--dry-run') {
      args.dryRun = true
    } else if (a === '--bucket') {
      args.bucket = argv[++i]
    } else if (a.startsWith('--bucket=')) {
      args.bucket = a.slice('--bucket='.length)
    } else if (a === '-h' || a === '--help') {
      args.help = true
    }
  }

  return args
}

function readBucketFromConfig() {
  const raw = readFileSync(CONFIG_PATH, 'utf8')

  return findBucket(JSON.parse(stripJsonc(raw)))
}

/** Path to wrangler's JS entry, run with the current Node (works on Windows too, no .cmd shim). */
function wranglerEntry() {
  const require = createRequire(join(ROOT, 'package.json'))
  const pkgPath = require.resolve('wrangler/package.json')
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'))

  const bin =
    typeof pkg.bin === 'string'
      ? pkg.bin
      : (pkg.bin?.wrangler ?? pkg.bin?.wrangler2)

  if (!bin) {
    throw new Error('wrangler package has no bin entry')
  }

  const entry = join(dirname(pkgPath), bin)

  if (!existsSync(entry)) {
    throw new Error(`wrangler entry not found at ${entry}`)
  }

  return entry
}

function runWrangler(entry, args) {
  const res = spawnSync(process.execPath, [entry, ...args], {
    cwd: ROOT,
    stdio: 'inherit',
    timeout: WRANGLER_TIMEOUT_MS,
    env: process.env
  })

  if (res.error) {
    return { ok: false, reason: res.error.message }
  }

  if (res.status !== 0) {
    return {
      ok: false,
      reason: `wrangler exited with ${res.status ?? res.signal}`
    }
  }

  return { ok: true }
}

function hint(bucket) {
  const name = bucket ?? '<your-bucket-name>'
  console.log(`${TAG} This step is optional; the deploy itself is fine.`)
  console.log(
    `${TAG} Without it, R2 drops unfinished uploads 7 days after they STARTED (instead of 7 days`
  )
  console.log(
    `${TAG} of inactivity); Klappe then simply restarts the affected file. To fix it by hand:`
  )
  console.log(
    `${TAG}   - Dashboard: R2 > ${name} > Settings > Object lifecycle rules: edit the default rule`
  )
  console.log(
    `${TAG}     "Abort incomplete multipart uploads" to ${ABORT_AFTER_DAYS} days.`
  )
  console.log(
    `${TAG}   - Or run: node scripts/r2-lifecycle.mjs   (after "npx wrangler login")`
  )
}

function main() {
  const args = parseArgs(process.argv.slice(2))

  if (args.help) {
    console.log(
      'Usage: node scripts/r2-lifecycle.mjs [--dry-run] [--bucket <name>]'
    )

    return
  }

  if (process.env.KLAPPE_SKIP_R2_LIFECYCLE === '1') {
    console.log(`${TAG} skipped (KLAPPE_SKIP_R2_LIFECYCLE=1).`)

    return
  }

  let bucket = null

  if (args.bucket) {
    bucket = { name: args.bucket, jurisdiction: undefined }
  } else {
    try {
      bucket = readBucketFromConfig()
    } catch (e) {
      console.log(`${TAG} could not read ${CONFIG_PATH}: ${e?.message ?? e}`)
    }
  }

  if (!bucket) {
    console.log(
      `${TAG} no R2 bucket bound as ${BINDING} found in wrangler.jsonc; skipping.`
    )
    hint(null)

    return
  }

  const policy = lifecyclePolicy()

  if (args.dryRun) {
    console.log(
      `${TAG} bucket: ${bucket.name}${bucket.jurisdiction ? ` (jurisdiction ${bucket.jurisdiction})` : ''}`
    )
    console.log(JSON.stringify(policy, null, 2))

    return
  }

  let entry

  try {
    entry = wranglerEntry()
  } catch (e) {
    console.log(
      `${TAG} wrangler not found (${e?.message ?? e}); run "pnpm install" first.`
    )
    hint(bucket.name)

    return
  }

  const dir = mkdtempSync(join(tmpdir(), 'klappe-lifecycle-'))

  try {
    const file = join(dir, 'lifecycle.json')
    writeFileSync(file, JSON.stringify(policy, null, 2))

    const jurisdiction = bucket.jurisdiction
      ? ['--jurisdiction', bucket.jurisdiction]
      : []

    console.log(
      `${TAG} replacing lifecycle rules of bucket "${bucket.name}" with one rule: ` +
        `abort incomplete multipart uploads after ${ABORT_AFTER_DAYS} days.`
    )

    const set = runWrangler(entry, [
      'r2',
      'bucket',
      'lifecycle',
      'set',
      bucket.name,
      '--file',
      file,
      '--force',
      '-c',
      CONFIG_PATH,
      ...jurisdiction
    ])

    if (!set.ok) {
      console.log(`${TAG} could not set the lifecycle rule (${set.reason}).`)
      hint(bucket.name)

      return
    }

    const list = runWrangler(entry, [
      'r2',
      'bucket',
      'lifecycle',
      'list',
      bucket.name,
      '-c',
      CONFIG_PATH,
      ...jurisdiction
    ])

    if (!list.ok) {
      console.log(`${TAG} rule set, but listing failed (${list.reason}).`)
    }

    console.log(`${TAG} done.`)
  } catch (e) {
    console.log(`${TAG} unexpected error: ${e?.message ?? e}`)
    hint(bucket.name)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const isMain =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isMain) {
  try {
    main()
  } catch (e) {
    console.log(`${TAG} skipped after an unexpected error: ${e?.message ?? e}`)
  }

  process.exit(0)
}
