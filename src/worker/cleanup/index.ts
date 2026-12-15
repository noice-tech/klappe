/**
 * Cron cleanup.
 *
 * Each run does a bounded slice of work and returns what it did; the next run continues where this
 * one stopped. Every step is resumable because all state lives in D1 (queue rows are removed only
 * after their R2 work succeeded, and R2 deletes/aborts are idempotent).
 *
 * Steps (in order):
 *   1. expired folders  → DELETE (triggers + cascades queue all R2 work). Bounded by FILE ROWS, not
 *                         folders: a folder larger than the per-run file budget is emptied in chunks
 *                         over several runs (D1 Free allows 100k rows written per day; one cascaded
 *                         file costs ~4 rows), then its row is deleted.
 *   2. stale uploads    → DELETE uploads idle > UPLOAD_IDLE_TTL_MS (trigger queues the abort), bounded
 *                         by the number of part rows that cascade.
 *   3. stale claims     → DELETE pending part claims of uploads idle > PART_CLAIM_TTL_MS
 *   4. multipart aborts → (after the grace period) one by one; first among the R2 steps because an
 *                         open multipart upload is billed storage
 *   5. folder purges    → list + delete the prefix f/<folderId>/ (after the grace period, and only once
 *                         the folder row is gone)
 *   6. object deletes   → queued single objects in batches (after the grace period)
 *   7. rate-limit rows  → DELETE windows older than 24 h
 *
 * Besides call counts, a run caps the R2 objects it lists/deletes (maxR2ObjectsPerRun) and the keys per
 * call: turning thousands of listed objects into JS values costs CPU, and the cron gets 10 ms on Free.
 *
 * The caller (`scheduled()` in src/worker/index.ts) logs the returned report as one JSON line.
 */
import {
  PART_CLAIM_TTL_MS,
  R2_DELETION_GRACE_MS,
  UPLOAD_IDLE_TTL_MS
} from '../../shared/constants'
import type { Env } from '../env'
import { isD1DailyLimitError, r2ErrorCode } from '../lib/errors'
import { r2Keys } from '../types'

export interface CleanupBudget {
  /** Max D1 queries/batches this run (Free plan: keep far below 50). */
  maxD1Queries: number
  /** Max R2 calls this run. */
  maxR2Calls: number
  /**
   * Optional per-run batch sizes (tests inject small values; production uses the defaults in
   * `DEFAULT_CLEANUP_LIMITS`).
   */
  limits?: Partial<CleanupLimits>
}

export interface CleanupLimits {
  /** Expired folders looked at per run. */
  expiredFoldersPerRun: number
  /**
   * File rows of expired folders deleted per run (whole small folders, or one chunk of a big one).
   * Each cascaded file writes ~4 D1 rows; 500 × 24 runs ≈ 48k rows/day, half the Free allowance.
   */
  expiredFolderFilesPerRun: number
  /** Idle upload sessions deleted per run (one statement). */
  staleUploadsPerRun: number
  /**
   * Part rows that may cascade from idle sessions per run. A single session larger than this is still
   * deleted when it is the only one in the run (≤ MAX_PARTS rows).
   */
  staleUploadPartsPerRun: number
  /** R2 objects listed + deleted per run (folder purges and the object queue together). */
  maxR2ObjectsPerRun: number
  /** Folder purges looked at per run. */
  folderPurgesPerRun: number
  /** Keys per `FILES.list` / `FILES.delete(keys[])` call (R2 maximum: 1000). */
  r2KeysPerCall: number
  /** Multipart aborts selected per D1 round trip. */
  abortsPerBatch: number
  /** Rate-limit rows deleted per statement. */
  rateLimitRowsPerStatement: number
}

export const DEFAULT_CLEANUP_BUDGET: CleanupBudget = {
  maxD1Queries: 30,
  maxR2Calls: 40
}

export const DEFAULT_CLEANUP_LIMITS: CleanupLimits = {
  expiredFoldersPerRun: 5,
  expiredFolderFilesPerRun: 500,
  staleUploadsPerRun: 50,
  staleUploadPartsPerRun: 2000,
  maxR2ObjectsPerRun: 2000,
  folderPurgesPerRun: 10,
  r2KeysPerCall: 250,
  abortsPerBatch: 20,
  rateLimitRowsPerStatement: 5000
}

/** Queue rows that failed this often are no longer retried (r2_deletions) and are logged. */
export const CLEANUP_MAX_ATTEMPTS = 10

/** Rate-limit windows older than this are deleted. */
export const RATE_LIMIT_ROW_TTL_MS = 24 * 60 * 60 * 1000

/** D1 allows 100 bound parameters per statement; chunk id lists well below that. */
const D1_IN_CHUNK = 90

/** R2 "NoSuchUpload": the multipart upload is already gone (aborted, completed or expired). */
const R2_NO_SUCH_UPLOAD = 10024

export interface CleanupReport {
  expiredFoldersDeleted: number
  /** File rows of expired folders that are being emptied in chunks (not counted in a folder delete). */
  expiredFolderFilesDeleted: number
  staleUploadsAborted: number
  staleClaimsReleased: number
  r2ObjectsDeleted: number
  r2MultipartAborted: number
  r2Failures: number
  rateLimitRowsPurged: number
  /** True when the run stopped because a budget was exhausted (more work remains). */
  budgetExhausted: boolean
}

/** Thrown inside a step when the budget does not allow the next call; ends that step only. */
class BudgetExhausted extends Error {
  constructor() {
    super('cleanup budget exhausted')
    this.name = 'BudgetExhausted'
  }
}

/** Counts D1 and R2 calls against the run's budget. */
class Meter {
  private d1Used = 0
  private r2Used = 0
  private objectsUsed = 0
  exhausted = false

  constructor(
    private readonly budget: CleanupBudget,
    private readonly maxObjects: number
  ) {}

  /** R2 objects this run may still list/delete. */
  get objectsLeft(): number {
    return Math.max(0, this.maxObjects - this.objectsUsed)
  }

  /** Keys for the next list/delete call, or end the step when the object cap is reached. */
  takeObjects(want: number): number {
    const n = Math.min(want, this.objectsLeft)

    if (n <= 0) {
      this.exhausted = true
      throw new BudgetExhausted()
    }

    return n
  }

  countObjects(n: number): void {
    this.objectsUsed += n
  }

  get d1Left(): number {
    return Math.max(0, this.budget.maxD1Queries - this.d1Used)
  }

  get r2Left(): number {
    return Math.max(0, this.budget.maxR2Calls - this.r2Used)
  }

  /** Reserve `n` D1 calls or end the step (marks the run as exhausted). */
  needD1(n = 1): void {
    if (this.d1Left < n) {
      this.exhausted = true
      throw new BudgetExhausted()
    }
  }

  /** Reserve `n` R2 calls or end the step (marks the run as exhausted). */
  needR2(n = 1): void {
    if (this.r2Left < n) {
      this.exhausted = true
      throw new BudgetExhausted()
    }
  }

  d1(): void {
    this.needD1(1)
    this.d1Used++
  }

  r2(): void {
    this.needR2(1)
    this.r2Used++
  }
}

function emptyReport(): CleanupReport {
  return {
    expiredFoldersDeleted: 0,
    expiredFolderFilesDeleted: 0,
    staleUploadsAborted: 0,
    staleClaimsReleased: 0,
    r2ObjectsDeleted: 0,
    r2MultipartAborted: 0,
    r2Failures: 0,
    rateLimitRowsPurged: 0,
    budgetExhausted: false
  }
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []

  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size))
  }

  return out
}

function placeholders(n: number): string {
  return new Array<string>(n).fill('?').join(',')
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}

function logJson(
  level: 'warn' | 'error',
  event: string,
  data: Record<string, unknown>
): void {
  const line = JSON.stringify({ cleanup: event, ...data })

  if (level === 'warn') {
    console.warn(line)
  } else {
    console.error(line)
  }
}

/** Thrown to stop the whole run (D1 daily quota: every further query would fail too). */
class StopRun extends Error {}

export async function runCleanup(
  env: Env,
  now: number,
  budget: CleanupBudget = DEFAULT_CLEANUP_BUDGET
): Promise<CleanupReport> {
  const limits: CleanupLimits = { ...DEFAULT_CLEANUP_LIMITS, ...budget.limits }
  limits.r2KeysPerCall = Math.min(
    1000,
    Math.max(1, Math.floor(limits.r2KeysPerCall))
  )

  const meter = new Meter(
    budget,
    Math.max(0, Math.floor(limits.maxR2ObjectsPerRun))
  )

  const report = emptyReport()

  const ctx: StepContext = {
    env,
    now,
    meter,
    limits,
    report,
    graceCutoff: now - R2_DELETION_GRACE_MS
  }

  const steps: ReadonlyArray<[string, (c: StepContext) => Promise<void>]> = [
    ['expiredFolders', deleteExpiredFolders],
    ['staleUploads', deleteStaleUploads],
    ['staleClaims', releaseStaleClaims],
    ['multipartAborts', processMultipartAborts],
    ['folderPurges', processFolderPurges],
    ['objectDeletes', processObjectQueue],
    ['rateLimits', purgeRateLimits]
  ]

  try {
    for (const [name, step] of steps) {
      try {
        await step(ctx)
      } catch (e) {
        if (e instanceof BudgetExhausted) {
          continue
        }

        if (isD1DailyLimitError(e)) {
          logJson('error', 'd1_daily_limit', {
            step: name,
            message: errorMessage(e)
          })
          throw new StopRun()
        }

        // One failing step must not block the others; the next run retries it.
        logJson('error', 'step_failed', {
          step: name,
          message: errorMessage(e)
        })
      }
    }
  } catch (e) {
    if (!(e instanceof StopRun)) {
      throw e
    }
  }

  report.budgetExhausted = meter.exhausted

  return report
}

interface StepContext {
  env: Env
  now: number
  meter: Meter
  limits: CleanupLimits
  report: CleanupReport
  /** Queue rows created before this instant are past the grace period. */
  graceCutoff: number
}

// ---- 1. expired folders --------------------------------------------------------------------------

async function deleteExpiredFolders({
  env,
  now,
  meter,
  limits,
  report
}: StepContext): Promise<void> {
  const n = limits.expiredFoldersPerRun
  let fileBudget = Math.max(0, Math.floor(limits.expiredFolderFilesPerRun))

  if (n <= 0) {
    return
  }

  meter.needD1(2)
  meter.d1()

  const rows = await env.DB.prepare(
    `SELECT id, file_count FROM folders WHERE expires_at IS NOT NULL AND expires_at <= ? ORDER BY expires_at LIMIT ?`
  )
    .bind(now, n)
    .raw<[string, number]>()

  if (rows.length === 0) {
    return
  }

  // Oldest expiry first: whole folders while they fit the file budget, then (at most) one chunk of
  // the next folder. A folder bigger than the budget is emptied over several runs.
  const whole: string[] = []
  let partial: string | null = null

  for (const [id, fileCount] of rows) {
    if (fileCount <= fileBudget) {
      whole.push(id)
      fileBudget -= fileCount
      continue
    }

    if (fileBudget > 0) {
      partial = id
    }

    break
  }

  const db = env.DB
  const stmts: D1PreparedStatement[] = []

  const stillExpired =
    'EXISTS (SELECT 1 FROM folders WHERE id = ? AND expires_at IS NOT NULL AND expires_at <= ?)'

  if (partial !== null) {
    // Queue the prefix purge first, so the files_remove trigger writes no per-file queue rows. The
    // purge itself waits until the folder row is gone (processFolderPurges). Both statements re-check
    // the expiry: an owner may have extended the folder since the SELECT.
    stmts.push(
      db
        .prepare(
          `INSERT OR IGNORE INTO folder_purges (folder_id, created_at) SELECT ?, ? WHERE ${stillExpired}`
        )
        .bind(partial, now, partial, now),
      db
        .prepare(
          `DELETE FROM files WHERE folder_id = ? AND id IN (SELECT id FROM files WHERE folder_id = ? LIMIT ?) AND ${stillExpired}
           RETURNING id`
        )
        .bind(partial, partial, fileBudget, partial, now)
    )
  }

  if (whole.length > 0) {
    const marks = placeholders(whole.length)
    stmts.push(
      db
        .prepare(
          `DELETE FROM folders WHERE id IN (${marks}) AND expires_at IS NOT NULL AND expires_at <= ? RETURNING id`
        )
        .bind(...whole, now),
      // A folder emptied in chunks has an older purge row: restart its grace period now that the
      // folder (and its unfinished uploads) are really gone.
      db
        .prepare(
          `UPDATE folder_purges SET created_at = ? WHERE folder_id IN (${marks})
             AND NOT EXISTS (SELECT 1 FROM folders f WHERE f.id = folder_purges.folder_id)`
        )
        .bind(now, ...whole)
    )
  }

  if (stmts.length === 0) {
    return
  }

  meter.d1()
  const results = await db.batch(stmts)

  if (partial !== null) {
    report.expiredFolderFilesDeleted += results[1]!.results.length
  }

  if (whole.length > 0) {
    report.expiredFoldersDeleted +=
      results[partial !== null ? 2 : 0]!.results.length
  }

  // More expired folders (or the rest of a big one) may be waiting for the next run.
  if (partial !== null || rows.length >= n) {
    meter.exhausted = true
  }
}

// ---- 2. stale uploads ----------------------------------------------------------------------------

async function deleteStaleUploads({
  env,
  now,
  meter,
  limits,
  report
}: StepContext): Promise<void> {
  const n = limits.staleUploadsPerRun

  if (n <= 0) {
    return
  }

  meter.needD1(2)
  meter.d1()
  // `status = 'active'` is defensive: completed rows are deleted in the same transaction that marks them.
  const cutoff = now - UPLOAD_IDLE_TTL_MS

  const rows = await env.DB.prepare(
    `SELECT id, done_parts FROM uploads WHERE updated_at < ? AND status = 'active' ORDER BY updated_at LIMIT ?`
  )
    .bind(cutoff, n)
    .raw<[string, number]>()

  if (rows.length === 0) {
    return
  }

  // Each session cascades its part rows: stop at the per-run part budget (one session always goes).
  let parts = 0
  const ids: string[] = []

  for (const [id, doneParts] of rows) {
    if (ids.length > 0 && parts + doneParts > limits.staleUploadPartsPerRun) {
      break
    }

    ids.push(id)
    parts += doneParts
  }

  meter.d1()

  // Re-check idleness: a resume may have touched a session since the SELECT.
  const res = await env.DB.prepare(
    `DELETE FROM uploads WHERE id IN (${placeholders(ids.length)}) AND updated_at < ? AND status = 'active' RETURNING id`
  )
    .bind(...ids, cutoff)
    .raw()

  report.staleUploadsAborted += res.length

  if (ids.length < rows.length || rows.length >= n) {
    meter.exhausted = true
  }
}

// ---- 3. stale claims -----------------------------------------------------------------------------

async function releaseStaleClaims({
  env,
  now,
  meter,
  report
}: StepContext): Promise<void> {
  meter.d1()
  const cutoff = now - PART_CLAIM_TTL_MS

  const res = await env.DB.prepare(
    `DELETE FROM upload_parts
     WHERE state = 'pending' AND claimed_at < ?
       AND upload_id IN (SELECT id FROM uploads WHERE updated_at < ?)`
  )
    .bind(cutoff, cutoff)
    .run()

  report.staleClaimsReleased += res.meta.changes ?? 0
}

// ---- 4. folder purges ----------------------------------------------------------------------------

async function processFolderPurges({
  env,
  meter,
  limits,
  report,
  graceCutoff
}: StepContext): Promise<void> {
  if (limits.folderPurgesPerRun <= 0) {
    return
  }

  // Select + the final bookkeeping batch.
  meter.needD1(2)
  meter.d1()

  // Rows that keep failing go last, so one broken prefix cannot block the others.
  const rows = await env.DB.prepare(
    `SELECT folder_id, attempts FROM folder_purges p WHERE created_at < ?
       AND NOT EXISTS (SELECT 1 FROM folders f WHERE f.id = p.folder_id)
     ORDER BY attempts >= ?, created_at LIMIT ?`
  )
    .bind(graceCutoff, CLEANUP_MAX_ATTEMPTS, limits.folderPurgesPerRun)
    .raw<[string, number]>()

  if (rows.length === 0) {
    return
  }

  // Work is waiting; it needs at least one list call.
  meter.needR2(1)

  const finished: string[] = []
  const failed: Array<[string, number]> = []

  try {
    for (const [folderId, attempts] of rows) {
      const prefix = r2Keys.folderPrefix(folderId)

      try {
        // Purge until a list comes back empty; every round costs list (+ delete).
        for (;;) {
          const limit = meter.takeObjects(limits.r2KeysPerCall)
          meter.r2()
          const listed = await env.FILES.list({ prefix, limit })
          const keys = listed.objects.map((o) => o.key)
          meter.countObjects(keys.length)

          if (keys.length === 0) {
            if (!listed.truncated) {
              finished.push(folderId)
              break
            }

            continue
          }

          meter.r2()
          await env.FILES.delete(keys)
          report.r2ObjectsDeleted += keys.length
          // Ensure the confirming (empty) list fits; otherwise the next run continues this prefix.
          meter.needR2(1)
        }
      } catch (e) {
        if (e instanceof BudgetExhausted) {
          throw e
        }

        report.r2Failures++
        failed.push([folderId, attempts + 1])

        if (attempts + 1 >= CLEANUP_MAX_ATTEMPTS) {
          logJson('warn', 'folder_purge_stuck', {
            folderId,
            attempts: attempts + 1,
            message: errorMessage(e)
          })
        }
      }
    }
  } finally {
    // Reserved above, so this batch always fits the D1 budget.
    const stmts: D1PreparedStatement[] = []

    for (const ids of chunk(finished, D1_IN_CHUNK)) {
      stmts.push(
        env.DB.prepare(
          `DELETE FROM folder_purges WHERE folder_id IN (${placeholders(ids.length)})`
        ).bind(...ids)
      )
    }

    for (const ids of chunk(
      failed.map(([id]) => id),
      D1_IN_CHUNK
    )) {
      stmts.push(
        env.DB.prepare(
          `UPDATE folder_purges SET attempts = attempts + 1 WHERE folder_id IN (${placeholders(ids.length)})`
        ).bind(...ids)
      )
    }

    if (stmts.length > 0) {
      meter.d1()
      await env.DB.batch(stmts)
    }
  }
}

// ---- 5. R2 deletion queue ------------------------------------------------------------------------

async function processObjectQueue(c: StepContext): Promise<void> {
  const { env, meter } = c
  // Never delete an object that a live file references (a completed race).
  meter.d1()
  await env.DB.prepare(
    `DELETE FROM r2_deletions WHERE r2_upload_id IS NULL AND r2_key IN (SELECT r2_key FROM files)`
  ).run()

  await processObjectDeletes(c)
}

async function processObjectDeletes({
  env,
  meter,
  limits,
  report,
  graceCutoff
}: StepContext): Promise<void> {
  for (;;) {
    const n = meter.takeObjects(limits.r2KeysPerCall)
    // select + bookkeeping batch, then one R2 delete call
    meter.needD1(2)
    meter.d1()

    const rows = await env.DB.prepare(
      `SELECT d.id, d.r2_key, d.attempts FROM r2_deletions d
       WHERE d.r2_upload_id IS NULL AND d.created_at < ? AND d.attempts < ?
         AND NOT EXISTS (SELECT 1 FROM files f WHERE f.r2_key = d.r2_key)
       ORDER BY d.id LIMIT ?`
    )
      .bind(graceCutoff, CLEANUP_MAX_ATTEMPTS, n)
      .raw<[number, string, number]>()

    if (rows.length === 0) {
      return
    }

    meter.needR2(1)

    meter.countObjects(rows.length)
    const ids = rows.map((r) => r[0])
    // Duplicate keys (e.g. an inline delete plus its queued retry) are fine for R2 but send each once.
    const keys = [...new Set(rows.map((r) => r[1]))]
    let ok = true

    try {
      meter.r2()
      await env.FILES.delete(keys)
    } catch (e) {
      ok = false
      report.r2Failures++

      const stuck = rows
        .filter((r) => r[2] + 1 >= CLEANUP_MAX_ATTEMPTS)
        .map((r) => r[1])

      logJson(stuck.length > 0 ? 'error' : 'warn', 'object_delete_failed', {
        keys: keys.length,
        message: errorMessage(e),
        ...(stuck.length > 0
          ? { stuckKeys: stuck.slice(0, 20), stuckCount: stuck.length }
          : {})
      })
    }

    const stmts = chunk(ids, D1_IN_CHUNK).map((part) =>
      env.DB.prepare(
        ok
          ? `DELETE FROM r2_deletions WHERE id IN (${placeholders(part.length)})`
          : `UPDATE r2_deletions SET attempts = attempts + 1 WHERE id IN (${placeholders(part.length)})`
      ).bind(...part)
    )

    meter.d1()
    await env.DB.batch(stmts)

    if (ok) {
      report.r2ObjectsDeleted += keys.length
    } else {
      return
    } // R2 is failing right now; leave the rest for the next run.

    if (rows.length < n) {
      return
    }
  }
}

async function processMultipartAborts({
  env,
  meter,
  limits,
  report,
  graceCutoff
}: StepContext): Promise<void> {
  for (;;) {
    meter.needD1(2)
    // Select no more rows than the R2 budget can possibly handle (≥ 1 call each). With no R2
    // budget left, one row is still selected to find out whether work remains.
    const take = Math.max(1, Math.min(limits.abortsPerBatch, meter.r2Left))
    meter.d1()

    const rows = await env.DB.prepare(
      `SELECT d.id, d.r2_key, d.r2_upload_id, d.attempts,
              EXISTS(SELECT 1 FROM files f WHERE f.r2_key = d.r2_key) AS has_file
       FROM r2_deletions d
       WHERE d.r2_upload_id IS NOT NULL AND d.created_at < ? AND d.attempts < ?
       ORDER BY d.id LIMIT ?`
    )
      .bind(graceCutoff, CLEANUP_MAX_ATTEMPTS, take)
      .raw<[number, string, string, number, number]>()

    if (rows.length === 0) {
      return
    }

    meter.needR2(1)

    const done: number[] = []
    const failed: number[] = []
    let stoppedEarly = false

    try {
      for (const [id, key, uploadId, attempts, hasFile] of rows) {
        const calls = hasFile ? 1 : 2

        if (meter.r2Left < calls) {
          meter.exhausted = true
          stoppedEarly = true
          break
        }

        try {
          meter.r2()

          try {
            await env.FILES.resumeMultipartUpload(key, uploadId).abort()
            report.r2MultipartAborted++
          } catch (e) {
            // Already aborted, completed or expired by R2's lifecycle rule: nothing left to abort.
            if (r2ErrorCode(e) !== R2_NO_SUCH_UPLOAD) {
              throw e
            }
          }

          if (!hasFile) {
            // An upload that R2 completed but whose file row was never written (cancelled meanwhile)
            // leaves an orphan object; a key referenced by a file row is never deleted.
            meter.r2()
            await env.FILES.delete(key)
          }

          done.push(id)
        } catch (e) {
          report.r2Failures++
          failed.push(id)

          if (attempts + 1 >= CLEANUP_MAX_ATTEMPTS) {
            logJson('error', 'multipart_abort_stuck', {
              key,
              attempts: attempts + 1,
              message: errorMessage(e)
            })
          }
        }
      }
    } finally {
      const stmts: D1PreparedStatement[] = []

      for (const part of chunk(done, D1_IN_CHUNK)) {
        stmts.push(
          env.DB.prepare(
            `DELETE FROM r2_deletions WHERE id IN (${placeholders(part.length)})`
          ).bind(...part)
        )
      }

      for (const part of chunk(failed, D1_IN_CHUNK)) {
        stmts.push(
          env.DB.prepare(
            `UPDATE r2_deletions SET attempts = attempts + 1 WHERE id IN (${placeholders(part.length)})`
          ).bind(...part)
        )
      }

      if (stmts.length > 0) {
        meter.d1()
        await env.DB.batch(stmts)
      }
    }

    if (stoppedEarly || rows.length < take) {
      return
    }
  }
}

// ---- 6. rate-limit rows --------------------------------------------------------------------------

async function purgeRateLimits({
  env,
  now,
  meter,
  limits,
  report
}: StepContext): Promise<void> {
  const n = limits.rateLimitRowsPerStatement

  if (n <= 0) {
    return
  }

  const cutoff = now - RATE_LIMIT_ROW_TTL_MS

  for (;;) {
    meter.d1()

    const res = await env.DB.prepare(
      `DELETE FROM rate_limits WHERE key IN (SELECT key FROM rate_limits WHERE window_start < ? LIMIT ?)`
    )
      .bind(cutoff, n)
      .run()

    const changes = res.meta.changes ?? 0
    report.rateLimitRowsPurged += changes

    if (changes < n) {
      return
    }
  }
}
