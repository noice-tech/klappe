import {
  createExecutionContext,
  createScheduledController,
  env,
  waitOnExecutionContext
} from 'cloudflare:test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  PART_CLAIM_TTL_MS,
  R2_DELETION_GRACE_MS,
  UPLOAD_IDLE_TTL_MS
} from '../../src/shared/constants'
import { newCode, newId } from '../../src/shared/ids'
import {
  CLEANUP_MAX_ATTEMPTS,
  DEFAULT_CLEANUP_BUDGET,
  RATE_LIMIT_ROW_TTL_MS,
  runCleanup,
  type CleanupBudget
} from '../../src/worker/cleanup'
import type { Env } from '../../src/worker/env'
import { r2Keys } from '../../src/worker/types'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const HASH = 'a'.repeat(64)

/** Past the grace period of every queue row the triggers stamp with the real clock. */
const afterGrace = () => Date.now() + R2_DELETION_GRACE_MS + HOUR

// ---- fixtures ------------------------------------------------------------------------------------

async function insertFolder(
  opts: { expiresAt?: number | null; name?: string } = {}
): Promise<string> {
  const id = newId()
  const now = Date.now()
  await env.DB.prepare(
    `INSERT INTO folders (id, code, name, slug, expires_at, quota_bytes, created_at, last_activity_at)
     VALUES (?, ?, ?, 'x', ?, 500000000000, ?, ?)`
  )
    .bind(
      id,
      newCode(),
      opts.name ?? `Folder ${id}`,
      opts.expiresAt ?? null,
      now,
      now
    )
    .run()

  return id
}

async function insertFile(
  folderId: string,
  path: string,
  body = 'file-bytes'
): Promise<{ id: string; key: string }> {
  const id = newId()
  const key = r2Keys.file(folderId, id)
  await env.FILES.put(key, body)
  await env.DB.prepare(
    `INSERT INTO files (id, folder_id, path, path_fold, size, sha256, crc32, last_modified, part_size,
       first_part_sha256, last_part_sha256, r2_key, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 0, 16777216, ?, ?, ?, ?)`
  )
    .bind(
      id,
      folderId,
      path,
      path.toLowerCase(),
      body.length,
      HASH,
      HASH,
      HASH,
      key,
      Date.now()
    )
    .run()

  return { id, key }
}

interface UploadFixture {
  id: string
  key: string
  r2UploadId: string | null
}

async function insertUpload(
  folderId: string,
  path: string,
  opts: { updatedAt: number; multipart: boolean; size?: number }
): Promise<UploadFixture> {
  const id = newId()
  const key = r2Keys.file(folderId, id)
  let r2UploadId: string | null = null
  const size = opts.size ?? (opts.multipart ? 40 * 1024 * 1024 : 10)

  if (opts.multipart) {
    const mpu = await env.FILES.createMultipartUpload(key)
    await mpu.uploadPart(1, 'part-one-bytes')
    r2UploadId = mpu.uploadId
  }

  await env.DB.prepare(
    `INSERT INTO uploads (id, folder_id, path, path_fold, client_path, size, last_modified, part_size, part_count,
       first_part_sha256, last_part_sha256, r2_key, r2_upload_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 0, 16777216, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      folderId,
      path,
      path.toLowerCase(),
      path,
      size,
      opts.multipart ? 3 : 1,
      HASH,
      HASH,
      key,
      r2UploadId,
      opts.updatedAt,
      opts.updatedAt
    )
    .run()

  return { id, key, r2UploadId }
}

async function insertPart(
  uploadId: string,
  n: number,
  state: 'pending' | 'done',
  claimedAt: number
): Promise<void> {
  await env.DB.prepare(
    `INSERT INTO upload_parts (upload_id, part_number, state, claim, claim_client, claimed_at, sha256, size, etag, completed_at)
     VALUES (?, ?, ?, ?, 'client', ?, ?, 16777216, ?, ?)`
  )
    .bind(
      uploadId,
      n,
      state,
      state === 'pending' ? 'claim-token' : null,
      claimedAt,
      HASH,
      state === 'done' ? 'etag' : null,
      state === 'done' ? claimedAt : null
    )
    .run()
}

async function queueDeletion(
  key: string,
  r2UploadId: string | null,
  createdAt = Date.now() - R2_DELETION_GRACE_MS - HOUR
) {
  await env.DB.prepare(
    'INSERT INTO r2_deletions (r2_key, r2_upload_id, created_at) VALUES (?, ?, ?)'
  )
    .bind(key, r2UploadId, createdAt)
    .run()
}

async function count(sql: string, ...params: unknown[]): Promise<number> {
  const row = await env.DB.prepare(sql)
    .bind(...params)
    .first<{ n: number }>()

  return row?.n ?? 0
}

async function r2Exists(key: string): Promise<boolean> {
  return (await env.FILES.head(key)) !== null
}

/** Is the multipart upload still open in R2? (uploadPart on an aborted upload fails with 10024.) */
async function multipartOpen(key: string, uploadId: string): Promise<boolean> {
  try {
    await env.FILES.resumeMultipartUpload(key, uploadId).uploadPart(2, 'probe')

    return true
  } catch (e) {
    if (String(e).includes('10024')) {
      return false
    }

    throw e
  }
}

async function putObjects(prefix: string, n: number): Promise<string[]> {
  const keys = Array.from(
    { length: n },
    (_, i) => `${prefix}obj-${String(i).padStart(3, '0')}`
  )

  await Promise.all(keys.map((k) => env.FILES.put(k, k)))

  return keys
}

const budget = (over: Partial<CleanupBudget> = {}): CleanupBudget => ({
  ...DEFAULT_CLEANUP_BUDGET,
  ...over
})

/** Storage is shared by the tests of this file: start each test from empty tables and an empty bucket. */
beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('DELETE FROM folders'),
    env.DB.prepare('DELETE FROM r2_deletions'),
    env.DB.prepare('DELETE FROM folder_purges'),
    env.DB.prepare('DELETE FROM rate_limits')
  ])

  for (;;) {
    const listed = await env.FILES.list({ limit: 1000 })

    if (listed.objects.length > 0) {
      await env.FILES.delete(listed.objects.map((o) => o.key))
    }

    if (!listed.truncated) {
      break
    }
  }
})

// ---- tests ---------------------------------------------------------------------------------------

describe('cleanup: expired folders', () => {
  it('deletes expired folders only, and purges their objects after the grace period', async () => {
    const now = Date.now()
    const expired = await insertFolder({ expiresAt: now - 1000 })
    const future = await insertFolder({ expiresAt: now + DAY })
    const never = await insertFolder({ expiresAt: null })
    const expiredFile = await insertFile(expired, 'A001/clip.mov')

    const expiredUpload = await insertUpload(expired, 'A001/big.mov', {
      updatedAt: now,
      multipart: true
    })

    const keptFile = await insertFile(future, 'keep.mov')
    const neverFile = await insertFile(never, 'keep.mov')

    const first = await runCleanup(env, now)
    expect(first.expiredFoldersDeleted).toBe(1)
    expect(first.budgetExhausted).toBe(false)
    expect(await count('SELECT COUNT(*) AS n FROM folders')).toBe(2)
    expect(
      await count('SELECT COUNT(*) AS n FROM folders WHERE id = ?', expired)
    ).toBe(0)
    // One prefix purge plus one multipart abort; no per-file rows.
    expect(
      await count(
        'SELECT COUNT(*) AS n FROM folder_purges WHERE folder_id = ?',
        expired
      )
    ).toBe(1)
    expect(await count('SELECT COUNT(*) AS n FROM r2_deletions')).toBe(1)
    // Still inside the grace period: nothing touched in R2.
    expect(first.r2ObjectsDeleted).toBe(0)
    expect(first.r2MultipartAborted).toBe(0)
    expect(await r2Exists(expiredFile.key)).toBe(true)

    const second = await runCleanup(env, afterGrace())
    expect(second.r2ObjectsDeleted).toBe(1)
    expect(second.r2MultipartAborted).toBe(1)
    expect(second.r2Failures).toBe(0)
    expect(second.budgetExhausted).toBe(false)
    expect(await r2Exists(expiredFile.key)).toBe(false)
    expect(
      await multipartOpen(expiredUpload.key, expiredUpload.r2UploadId!)
    ).toBe(false)
    expect(await count('SELECT COUNT(*) AS n FROM folder_purges')).toBe(0)
    expect(await count('SELECT COUNT(*) AS n FROM r2_deletions')).toBe(0)
    // Other folders are untouched.
    expect(await r2Exists(keptFile.key)).toBe(true)
    expect(await r2Exists(neverFile.key)).toBe(true)
    expect(await count('SELECT COUNT(*) AS n FROM files')).toBe(2)
  })

  it('never deletes folders without expiry or with a future expiry, even far in the future', async () => {
    const now = Date.now()
    await insertFolder({ expiresAt: null })
    await insertFolder({ expiresAt: now + 10 * DAY })
    const report = await runCleanup(env, now + 9 * DAY)
    expect(report.expiredFoldersDeleted).toBe(0)
    expect(await count('SELECT COUNT(*) AS n FROM folders')).toBe(2)
  })

  it('deletes at most 5 expired folders per run (oldest expiry first) and resumes on the next run', async () => {
    const now = Date.now()
    const ids: string[] = []

    for (let i = 0; i < 7; i++) {
      ids.push(await insertFolder({ expiresAt: now - (10 - i) * HOUR }))
    }

    const first = await runCleanup(env, now)
    expect(first.expiredFoldersDeleted).toBe(5)
    expect(first.budgetExhausted).toBe(true)

    const left = (
      await env.DB.prepare('SELECT id FROM folders ORDER BY expires_at').raw<
        [string]
      >()
    ).map((r) => r[0])

    expect(left).toEqual(ids.slice(5))

    const second = await runCleanup(env, now)
    expect(second.expiredFoldersDeleted).toBe(2)
    expect(second.budgetExhausted).toBe(false)
    expect(await count('SELECT COUNT(*) AS n FROM folders')).toBe(0)
    expect(await count('SELECT COUNT(*) AS n FROM folder_purges')).toBe(7)
  })
})

describe('cleanup: big expired folders (D1 row budget)', () => {
  it('empties a folder larger than the per-run file budget in chunks, then deletes it and purges R2', async () => {
    const now = Date.now()
    const big = await insertFolder({ expiresAt: now - 1000 })
    const keys: string[] = []

    for (let i = 0; i < 7; i++) {
      keys.push((await insertFile(big, `A001/clip${i}.mov`)).key)
    }

    const small = budget({ limits: { expiredFolderFilesPerRun: 3 } })

    const first = await runCleanup(env, now, small)
    expect(first.expiredFoldersDeleted).toBe(0)
    expect(first.expiredFolderFilesDeleted).toBe(3)
    expect(first.budgetExhausted).toBe(true)
    expect(
      await count('SELECT file_count AS n FROM folders WHERE id = ?', big)
    ).toBe(4)
    // One prefix purge row, no per-file queue rows; nothing purged while the folder row exists.
    expect(await count('SELECT COUNT(*) AS n FROM folder_purges')).toBe(1)
    expect(await count('SELECT COUNT(*) AS n FROM r2_deletions')).toBe(0)
    expect(
      (
        await runCleanup(
          env,
          afterGrace(),
          budget({ limits: { expiredFoldersPerRun: 0 } })
        )
      ).r2ObjectsDeleted
    ).toBe(0)

    // An owner extending the folder stops the chunked deletion.
    await env.DB.prepare('UPDATE folders SET expires_at = ? WHERE id = ?')
      .bind(now + DAY, big)
      .run()
    expect((await runCleanup(env, now, small)).expiredFolderFilesDeleted).toBe(
      0
    )
    await env.DB.prepare('UPDATE folders SET expires_at = ? WHERE id = ?')
      .bind(now - 1000, big)
      .run()

    expect((await runCleanup(env, now, small)).expiredFolderFilesDeleted).toBe(
      3
    )
    const last = await runCleanup(env, now, small)
    expect(last.expiredFoldersDeleted).toBe(1)
    expect(await count('SELECT COUNT(*) AS n FROM folders')).toBe(0)
    expect(await count('SELECT COUNT(*) AS n FROM files')).toBe(0)

    const purge = await runCleanup(env, afterGrace())
    expect(purge.r2ObjectsDeleted).toBe(7)

    for (const k of keys) {
      expect(await r2Exists(k)).toBe(false)
    }

    expect(await count('SELECT COUNT(*) AS n FROM folder_purges')).toBe(0)
  })
})

describe('cleanup: stale uploads and claims', () => {
  it('aborts uploads idle for 7 days (multipart abort + single-part object delete), keeps active ones', async () => {
    const now = Date.now()
    const folder = await insertFolder()

    const staleMulti = await insertUpload(folder, 'old/multi.mov', {
      updatedAt: now - UPLOAD_IDLE_TTL_MS - 1,
      multipart: true
    })

    const staleSingle = await insertUpload(folder, 'old/single.txt', {
      updatedAt: now - UPLOAD_IDLE_TTL_MS - 1,
      multipart: false
    })

    await env.FILES.put(staleSingle.key, 'partial single-part object')
    await insertPart(staleMulti.id, 1, 'done', now - 8 * DAY)

    const active = await insertUpload(folder, 'new/multi.mov', {
      updatedAt: now - DAY,
      multipart: true
    })

    const reservedBefore = await count(
      'SELECT reserved_bytes AS n FROM folders WHERE id = ?',
      folder
    )

    const first = await runCleanup(env, now)
    expect(first.staleUploadsAborted).toBe(2)
    expect(await count('SELECT COUNT(*) AS n FROM uploads')).toBe(1)
    expect(
      await count('SELECT COUNT(*) AS n FROM uploads WHERE id = ?', active.id)
    ).toBe(1)
    expect(
      await count(
        'SELECT COUNT(*) AS n FROM upload_parts WHERE upload_id = ?',
        staleMulti.id
      )
    ).toBe(0)
    // Reservation released by the trigger.
    expect(
      await count(
        'SELECT reserved_bytes AS n FROM folders WHERE id = ?',
        folder
      )
    ).toBe(reservedBefore - 40 * 1024 * 1024 - 10)
    // Queued, but the grace period keeps R2 untouched for now.
    expect(await count('SELECT COUNT(*) AS n FROM r2_deletions')).toBe(2)
    expect(await multipartOpen(staleMulti.key, staleMulti.r2UploadId!)).toBe(
      true
    )

    const second = await runCleanup(env, afterGrace())
    expect(second.r2MultipartAborted).toBe(1)
    expect(second.r2ObjectsDeleted).toBe(1)
    expect(await multipartOpen(staleMulti.key, staleMulti.r2UploadId!)).toBe(
      false
    )
    expect(await r2Exists(staleSingle.key)).toBe(false)
    expect(await count('SELECT COUNT(*) AS n FROM r2_deletions')).toBe(0)
    // The active upload is untouched.
    expect(await multipartOpen(active.key, active.r2UploadId!)).toBe(true)
  })

  it('deletes at most 50 stale uploads per run', async () => {
    const now = Date.now()
    const folder = await insertFolder()

    const stmts = Array.from({ length: 53 }, (_, i) => {
      const id = newId()

      return env.DB.prepare(
        `INSERT INTO uploads (id, folder_id, path, path_fold, client_path, size, last_modified, part_size, part_count,
           first_part_sha256, last_part_sha256, r2_key, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 0, 16777216, 1, ?, ?, ?, 0, 0)`
      ).bind(
        id,
        folder,
        `f${i}`,
        `f${i}`,
        `f${i}`,
        HASH,
        HASH,
        r2Keys.file(folder, id)
      )
    })

    await env.DB.batch(stmts)

    const first = await runCleanup(env, now)
    expect(first.staleUploadsAborted).toBe(50)
    expect(first.budgetExhausted).toBe(true)
    const second = await runCleanup(env, now)
    expect(second.staleUploadsAborted).toBe(3)
    expect(await count('SELECT COUNT(*) AS n FROM uploads')).toBe(0)
  })

  it('releases pending claims only of uploads without progress for the claim TTL', async () => {
    const now = Date.now()
    const folder = await insertFolder()

    const idle = await insertUpload(folder, 'idle.mov', {
      updatedAt: now - PART_CLAIM_TTL_MS - HOUR,
      multipart: true
    })

    await insertPart(idle.id, 1, 'done', now - PART_CLAIM_TTL_MS - 2 * HOUR)
    await insertPart(idle.id, 2, 'pending', now - PART_CLAIM_TTL_MS - HOUR)

    // A slow but live upload: its claim is old, but another part finished recently.
    const live = await insertUpload(folder, 'live.mov', {
      updatedAt: now - 10 * 60 * 1000,
      multipart: true
    })

    await insertPart(live.id, 1, 'pending', now - PART_CLAIM_TTL_MS - HOUR)

    // Fresh claim on an idle upload.
    const idle2 = await insertUpload(folder, 'idle2.mov', {
      updatedAt: now - PART_CLAIM_TTL_MS - HOUR,
      multipart: true
    })

    await insertPart(idle2.id, 1, 'pending', now - 5 * 60 * 1000)

    const report = await runCleanup(env, now)
    expect(report.staleClaimsReleased).toBe(1)
    expect(report.staleUploadsAborted).toBe(0)

    const parts = await env.DB.prepare(
      'SELECT upload_id, part_number, state FROM upload_parts ORDER BY upload_id, part_number'
    ).all()

    expect(parts.results).toEqual(
      expect.arrayContaining([
        { upload_id: idle.id, part_number: 1, state: 'done' },
        { upload_id: live.id, part_number: 1, state: 'pending' },
        { upload_id: idle2.id, part_number: 1, state: 'pending' }
      ])
    )
    expect(parts.results).toHaveLength(3)
    // Done parts never change the upload's counters back.
    expect(
      await count('SELECT done_parts AS n FROM uploads WHERE id = ?', idle.id)
    ).toBe(1)
  })
})

describe('cleanup: R2 deletion queue', () => {
  it('respects the grace period for queue rows', async () => {
    await env.FILES.put('f/x/fresh', 'x')
    await queueDeletion('f/x/fresh', null, Date.now())
    const report = await runCleanup(env, Date.now())
    expect(report.r2ObjectsDeleted).toBe(0)
    expect(await r2Exists('f/x/fresh')).toBe(true)
    expect(await count('SELECT COUNT(*) AS n FROM r2_deletions')).toBe(1)

    const later = await runCleanup(env, afterGrace())
    expect(later.r2ObjectsDeleted).toBe(1)
    expect(await r2Exists('f/x/fresh')).toBe(false)
  })

  it('deletes objects of deleted files and old logos, never an object a live file references', async () => {
    const folder = await insertFolder()
    const deleted = await insertFile(folder, 'gone.mov')
    const live = await insertFile(folder, 'live.mov')
    await env.DB.prepare('DELETE FROM files WHERE id = ?')
      .bind(deleted.id)
      .run() // trigger queues the key
    await env.FILES.put('branding/logo-old', 'png')
    await queueDeletion('branding/logo-old', null)
    await queueDeletion(live.key, null) // impossible row: must be dropped, object kept

    const report = await runCleanup(env, afterGrace())
    expect(report.r2ObjectsDeleted).toBe(2)
    expect(report.r2Failures).toBe(0)
    expect(await r2Exists(deleted.key)).toBe(false)
    expect(await r2Exists('branding/logo-old')).toBe(false)
    expect(await r2Exists(live.key)).toBe(true)
    expect(await count('SELECT COUNT(*) AS n FROM r2_deletions')).toBe(0)
  })

  it("multipart abort: deletes an orphan object of a completed-then-cancelled upload, keeps a file's object", async () => {
    const folder = await insertFolder()
    // Completed in R2, but the session was cancelled before the file row was written → orphan.
    const orphanKey = r2Keys.file(folder, newId())
    const orphanMpu = await env.FILES.createMultipartUpload(orphanKey)
    const p1 = await orphanMpu.uploadPart(1, 'only part')
    await orphanMpu.complete([p1])
    await queueDeletion(orphanKey, orphanMpu.uploadId)
    // Completed and referenced by a file row: only the (already finished) multipart upload is aborted.
    const file = await insertFile(folder, 'done.mov')
    const fileMpu = await env.FILES.createMultipartUpload(file.key)
    await queueDeletion(file.key, fileMpu.uploadId)
    // An open multipart upload whose object never existed.
    const openKey = r2Keys.file(folder, newId())
    const openMpu = await env.FILES.createMultipartUpload(openKey)
    await openMpu.uploadPart(1, 'bytes')
    await queueDeletion(openKey, openMpu.uploadId)

    const report = await runCleanup(env, afterGrace())
    expect(report.r2Failures).toBe(0)
    expect(await count('SELECT COUNT(*) AS n FROM r2_deletions')).toBe(0)
    expect(await r2Exists(orphanKey)).toBe(false)
    expect(await r2Exists(file.key)).toBe(true)
    expect(await multipartOpen(openKey, openMpu.uploadId)).toBe(false)
    expect(await multipartOpen(file.key, fileMpu.uploadId)).toBe(false)
  })

  it('batches object deletes within the R2 budget and resumes on the next run', async () => {
    const keys = await putObjects('f/batch/', 7)

    for (const k of keys) {
      await queueDeletion(k, null)
    }

    const small = budget({ maxR2Calls: 2, limits: { r2KeysPerCall: 3 } })

    const first = await runCleanup(env, afterGrace(), small)
    expect(first.r2ObjectsDeleted).toBe(6)
    expect(first.budgetExhausted).toBe(true)
    expect(await count('SELECT COUNT(*) AS n FROM r2_deletions')).toBe(1)

    // Oldest rows (lowest id) first.
    for (const k of keys.slice(0, 6)) {
      expect(await r2Exists(k)).toBe(false)
    }

    expect(await r2Exists(keys[6]!)).toBe(true)

    const second = await runCleanup(env, afterGrace(), small)
    expect(second.r2ObjectsDeleted).toBe(1)
    expect(second.budgetExhausted).toBe(false)
    expect(await r2Exists(keys[6]!)).toBe(false)
    expect(await count('SELECT COUNT(*) AS n FROM r2_deletions')).toBe(0)
  })

  it('stops multipart aborts when the R2 budget runs out', async () => {
    const opened: Array<{ key: string; id: string }> = []

    for (let i = 0; i < 3; i++) {
      const key = `f/mpu/${i}`
      const mpu = await env.FILES.createMultipartUpload(key)
      opened.push({ key, id: mpu.uploadId })
      await queueDeletion(key, mpu.uploadId)
    }

    // Each row needs abort + object delete = 2 calls; 5 calls fit two rows.
    const first = await runCleanup(env, afterGrace(), budget({ maxR2Calls: 5 }))
    expect(first.r2MultipartAborted).toBe(2)
    expect(first.budgetExhausted).toBe(true)
    expect(await count('SELECT COUNT(*) AS n FROM r2_deletions')).toBe(1)

    const second = await runCleanup(
      env,
      afterGrace(),
      budget({ maxR2Calls: 5 })
    )

    expect(second.r2MultipartAborted).toBe(1)
    expect(second.budgetExhausted).toBe(false)

    for (const o of opened) {
      expect(await multipartOpen(o.key, o.id)).toBe(false)
    }
  })

  it('counts failures, increments attempts and gives up after the maximum', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      await env.FILES.put('f/fail/a', 'a')
      await queueDeletion('f/fail/a', null)
      await queueDeletion('f/fail/b', 'some-upload-id')

      const failing = new Proxy(env.FILES, {
        get(target, prop) {
          if (prop === 'delete') {
            return () => Promise.reject(new Error('delete failed (10001)'))
          }

          if (prop === 'resumeMultipartUpload') {
            return () => ({
              abort: () => Promise.reject(new Error('abort failed (10001)'))
            })
          }

          const v = Reflect.get(target, prop) as unknown

          return typeof v === 'function'
            ? (v as (...a: unknown[]) => unknown).bind(target)
            : v
        }
      })

      const brokenEnv: Env = { ...env, FILES: failing }

      const report = await runCleanup(brokenEnv, afterGrace())
      expect(report.r2Failures).toBe(2)
      expect(report.r2ObjectsDeleted).toBe(0)
      expect(report.r2MultipartAborted).toBe(0)

      const attempts = await env.DB.prepare(
        'SELECT r2_key, attempts FROM r2_deletions ORDER BY id'
      ).all()

      expect(attempts.results).toEqual([
        { r2_key: 'f/fail/a', attempts: 1 },
        { r2_key: 'f/fail/b', attempts: 1 }
      ])

      await env.DB.prepare('UPDATE r2_deletions SET attempts = ?')
        .bind(CLEANUP_MAX_ATTEMPTS)
        .run()
      const stuck = await runCleanup(brokenEnv, afterGrace())
      expect(stuck.r2Failures).toBe(0) // no longer retried
      expect(await count('SELECT COUNT(*) AS n FROM r2_deletions')).toBe(2) // and kept for inspection
      expect(await r2Exists('f/fail/a')).toBe(true)
    } finally {
      error.mockRestore()
      warn.mockRestore()
    }
  })
})

describe('cleanup: folder purges', () => {
  it('purges a prefix across runs when it exceeds the R2 budget, without touching other prefixes', async () => {
    const folder = await insertFolder({ expiresAt: Date.now() - 1000 })
    const neighbour = await insertFolder()
    const purgeKeys = await putObjects(r2Keys.folderPrefix(folder), 5)
    const neighbourFile = await insertFile(neighbour, 'keep.mov')
    // A sibling id that shares the folder id as a string prefix must survive ("f/<id>/" has a slash).
    await env.FILES.put(`f/${folder}x/other`, 'x')

    await runCleanup(env, Date.now()) // deletes the folder, queues the purge
    expect(await count('SELECT COUNT(*) AS n FROM folder_purges')).toBe(1)

    const small = budget({ maxR2Calls: 3, limits: { r2KeysPerCall: 2 } })
    const first = await runCleanup(env, afterGrace(), small)
    expect(first.r2ObjectsDeleted).toBe(2)
    expect(first.budgetExhausted).toBe(true)
    expect(await count('SELECT COUNT(*) AS n FROM folder_purges')).toBe(1)

    const second = await runCleanup(env, afterGrace(), small)
    expect(second.r2ObjectsDeleted).toBe(2)
    expect(await count('SELECT COUNT(*) AS n FROM folder_purges')).toBe(1)

    const third = await runCleanup(env, afterGrace(), small)
    expect(third.r2ObjectsDeleted).toBe(1)
    expect(third.budgetExhausted).toBe(false)
    expect(await count('SELECT COUNT(*) AS n FROM folder_purges')).toBe(0)

    for (const k of purgeKeys) {
      expect(await r2Exists(k)).toBe(false)
    }

    expect(await r2Exists(neighbourFile.key)).toBe(true)
    expect(await r2Exists(`f/${folder}x/other`)).toBe(true)
  })

  it('records a failed purge attempt and keeps the row', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})

    try {
      await env.DB.prepare(
        "INSERT INTO folder_purges (folder_id, created_at) VALUES ('gone', 0)"
      ).run()

      const failing = new Proxy(env.FILES, {
        get(target, prop) {
          if (prop === 'list') {
            return () => Promise.reject(new Error('list failed (10001)'))
          }

          const v = Reflect.get(target, prop) as unknown

          return typeof v === 'function'
            ? (v as (...a: unknown[]) => unknown).bind(target)
            : v
        }
      })

      const report = await runCleanup({ ...env, FILES: failing }, afterGrace())
      expect(report.r2Failures).toBe(1)
      expect(
        await count(
          "SELECT attempts AS n FROM folder_purges WHERE folder_id = 'gone'"
        )
      ).toBe(1)

      const ok = await runCleanup(env, afterGrace())
      expect(ok.r2Failures).toBe(0)
      expect(await count('SELECT COUNT(*) AS n FROM folder_purges')).toBe(0)
    } finally {
      warn.mockRestore()
    }
  })
})

describe('cleanup: rate limits and budgets', () => {
  it('purges rate-limit windows older than 24 h', async () => {
    const now = Date.now()
    await env.DB.batch([
      env.DB.prepare("INSERT INTO rate_limits VALUES ('login:old', ?, 3)").bind(
        now - RATE_LIMIT_ROW_TTL_MS - 1
      ),
      env.DB.prepare("INSERT INTO rate_limits VALUES ('link:old', ?, 9)").bind(
        now - 2 * RATE_LIMIT_ROW_TTL_MS
      ),
      env.DB.prepare("INSERT INTO rate_limits VALUES ('link:new', ?, 1)").bind(
        now - HOUR
      )
    ])
    const report = await runCleanup(env, now)
    expect(report.rateLimitRowsPurged).toBe(2)

    const keys = await env.DB.prepare('SELECT key FROM rate_limits').raw<
      [string]
    >()

    expect(keys).toEqual([['link:new']])
  })

  it('does nothing and reports exhaustion with a zero budget', async () => {
    const now = Date.now()
    await insertFolder({ expiresAt: now - 1000 })

    const report = await runCleanup(env, now, {
      maxD1Queries: 0,
      maxR2Calls: 0
    })

    expect(report).toEqual({
      expiredFoldersDeleted: 0,
      expiredFolderFilesDeleted: 0,
      staleUploadsAborted: 0,
      staleClaimsReleased: 0,
      r2ObjectsDeleted: 0,
      r2MultipartAborted: 0,
      r2Failures: 0,
      rateLimitRowsPurged: 0,
      budgetExhausted: true
    })
    expect(await count('SELECT COUNT(*) AS n FROM folders')).toBe(1)
  })

  it('stays within the D1 budget', async () => {
    const keys = await putObjects('f/d1budget/', 6)

    for (const k of keys) {
      await queueDeletion(k, null)
    }

    let calls = 0

    const db = new Proxy(env.DB, {
      get(target, prop) {
        if (prop === 'prepare') {
          return (sql: string) => {
            const stmt = target.prepare(sql)

            return new Proxy(stmt, {
              get(s, p) {
                const v = Reflect.get(s, p) as unknown

                if (typeof v !== 'function') {
                  return v
                }

                if (p === 'bind') {
                  return (...args: unknown[]) => wrapCounted(s.bind(...args))
                }

                if (
                  p === 'run' ||
                  p === 'all' ||
                  p === 'raw' ||
                  p === 'first'
                ) {
                  return (...args: unknown[]) => {
                    calls++

                    return (v as (...a: unknown[]) => unknown).apply(s, args)
                  }
                }

                return (v as (...a: unknown[]) => unknown).bind(s)
              }
            })
          }
        }

        if (prop === 'batch') {
          return (stmts: D1PreparedStatement[]) => {
            calls++

            return target.batch(stmts.map(unwrap))
          }
        }

        const v = Reflect.get(target, prop) as unknown

        return typeof v === 'function'
          ? (v as (...a: unknown[]) => unknown).bind(target)
          : v
      }
    })

    const real = new WeakMap<object, D1PreparedStatement>()

    function unwrap(s: D1PreparedStatement): D1PreparedStatement {
      return real.get(s) ?? s
    }

    function wrapCounted(s: D1PreparedStatement): D1PreparedStatement {
      const p = new Proxy(s, {
        get(t, prop) {
          const v = Reflect.get(t, prop) as unknown

          if (typeof v !== 'function') {
            return v
          }

          if (
            prop === 'run' ||
            prop === 'all' ||
            prop === 'raw' ||
            prop === 'first'
          ) {
            return (...args: unknown[]) => {
              calls++

              return (v as (...a: unknown[]) => unknown).apply(t, args)
            }
          }

          return (v as (...a: unknown[]) => unknown).bind(t)
        }
      })

      real.set(p, s)

      return p
    }

    for (const maxD1Queries of [1, 3, 5, 8]) {
      calls = 0
      await runCleanup(
        { ...env, DB: db },
        afterGrace(),
        budget({ maxD1Queries, limits: { r2KeysPerCall: 1 } })
      )
      expect(calls).toBeLessThanOrEqual(maxD1Queries)
      expect(calls).toBeGreaterThan(0) // the counting proxy really sees the calls
    }

    // Repeated runs with a tiny budget eventually drain the queue (resumable).
    for (
      let i = 0;
      i < 10 && (await count('SELECT COUNT(*) AS n FROM r2_deletions')) > 0;
      i++
    ) {
      await runCleanup(
        env,
        afterGrace(),
        budget({ maxD1Queries: 8, limits: { r2KeysPerCall: 1 } })
      )
    }

    expect(await count('SELECT COUNT(*) AS n FROM r2_deletions')).toBe(0)

    for (const k of keys) {
      expect(await r2Exists(k)).toBe(false)
    }
  })

  it("runs from the Worker's scheduled() handler", async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    try {
      const now = Date.now()
      await insertFolder({ expiresAt: now - 1000 })

      const worker = (await import('../../src/worker/index'))
        .default as ExportedHandler<Env>

      const controller = createScheduledController({
        scheduledTime: now,
        cron: '17 * * * *'
      })

      const ctx = createExecutionContext()
      await worker.scheduled!(controller, env, ctx)
      await waitOnExecutionContext(ctx)
      expect(await count('SELECT COUNT(*) AS n FROM folders')).toBe(0)
      expect(await count('SELECT COUNT(*) AS n FROM folder_purges')).toBe(1)
    } finally {
      log.mockRestore()
    }
  })
})
