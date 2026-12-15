/**
 * The hourly cleanup over the life of an instance: expired folders, idle uploads, the R2 deletion
 * queue with its grace period, and the per-run budgets that keep it inside the Free plan.
 */
import {
  createExecutionContext,
  createScheduledController,
  env,
  waitOnExecutionContext
} from 'cloudflare:test'
import { expect, it, vi } from 'vitest'
import type { FolderSummaryDto } from '../../src/shared/api'
import {
  MiB,
  R2_DELETION_GRACE_MS,
  UPLOAD_IDLE_TTL_MS
} from '../../src/shared/constants'
import { runCleanup, DEFAULT_CLEANUP_BUDGET } from '../../src/worker/cleanup'
import type { Env } from '../../src/worker/env'
import { bytes, bytesOf, call, init, login, putPart, upload } from './client'

const HOUR = 3_600_000
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const count = async (sql: string, ...params: unknown[]) =>
  (await env.DB.prepare(sql)
    .bind(...params)
    .first<number>('n')) ?? 0

const keysUnder = async (prefix: string) =>
  (await env.FILES.list({ prefix })).objects.map((o) => o.key)

async function multipartOpen(key: string, uploadId: string) {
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

async function newFolder(cookie: string, name: string) {
  return (
    await call('/api/admin/folders', {
      method: 'POST',
      cookie,
      json: { name, expiry: { kind: 'never' } }
    })
  ).body as FolderSummaryDto
}

it('cleanup: an instance over a week of use', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const cookie = await login()
  const t0 = Date.now()

  const done = await newFolder(cookie, 'Finished job')
  await upload(done.code, 'a.mov', bytes(2000, 1))
  await upload(done.code, 'b.mov', bytes(3000, 2))

  const live = await newFolder(cookie, 'Ongoing job')
  const keep = await upload(live.code, 'keep.mov', bytes(1000, 3))
  const gone = await upload(live.code, 'gone.mov', bytes(1000, 4))

  const idle = (await init(live.code, 'idle.mov', 17 * MiB)).body.upload
  expect((await putPart(live.code, idle, bytes(17 * MiB, 5), 2)).status).toBe(
    200
  )

  const idleRow = await env.DB.prepare(
    'SELECT r2_key, r2_upload_id FROM uploads WHERE id = ?'
  )
    .bind(idle.id)
    .first<{ r2_key: string; r2_upload_id: string }>()

  await env.DB.prepare('UPDATE uploads SET updated_at = ? WHERE id = ?')
    .bind(t0 - UPLOAD_IDLE_TTL_MS - HOUR, idle.id)
    .run()

  const active = (await init(live.code, 'active.mov', 500)).body.upload

  await call(`/api/admin/folders/${live.id}/files/${gone.file.id}`, {
    method: 'DELETE',
    cookie
  })

  const logo = (body: Uint8Array) =>
    call('/api/admin/settings/logo', {
      method: 'PUT',
      cookie,
      headers: { 'content-type': 'image/png' },
      body
    })

  await logo(PNG)
  const currentLogo = await logo(Uint8Array.from([...PNG, 1]))
  expect(currentLogo.status).toBe(200)
  expect(await keysUnder('branding/')).toHaveLength(2)

  await env.DB.prepare('UPDATE folders SET expires_at = ? WHERE id = ?')
    .bind(t0 - 1, done.id)
    .run()

  let report = await runCleanup(env, t0 + 60_000)
  expect(report).toMatchObject({
    expiredFoldersDeleted: 1,
    staleUploadsAborted: 1,
    r2ObjectsDeleted: 0,
    budgetExhausted: false
  })
  expect((await call(`/api/s/${done.code}`)).status).toBe(404)
  expect(await keysUnder(`f/${done.id}/`)).toHaveLength(2)
  expect(
    await count('SELECT count(*) AS n FROM uploads WHERE id = ?', idle.id)
  ).toBe(0)
  expect(
    await count('SELECT count(*) AS n FROM uploads WHERE id = ?', active.id)
  ).toBe(1)

  report = await runCleanup(env, t0 + R2_DELETION_GRACE_MS + HOUR)
  expect(report.r2ObjectsDeleted).toBeGreaterThanOrEqual(4)
  expect(report.r2MultipartAborted).toBe(1)
  expect(report.budgetExhausted).toBe(false)
  expect(await keysUnder(`f/${done.id}/`)).toEqual([])

  const keepKey = await env.DB.prepare(
    'SELECT r2_key AS k FROM files WHERE id = ?'
  )
    .bind(keep.file.id)
    .first<string>('k')

  expect(await keysUnder(`f/${live.id}/`)).toEqual([keepKey])
  expect(await multipartOpen(idleRow!.r2_key, idleRow!.r2_upload_id)).toBe(
    false
  )
  expect(await keysUnder('branding/')).toHaveLength(1)
  expect(await count('SELECT count(*) AS n FROM r2_deletions')).toBe(0)
  expect(await count('SELECT count(*) AS n FROM folder_purges')).toBe(0)

  expect((await bytesOf(keep.file.downloadUrl)).status).toBe(200)
  expect((await putPart(live.code, active, bytes(500, 6), 1)).status).toBe(200)
  expect((await call('/api/branding')).body.logoUrl).toBe(
    currentLogo.body.logoUrl
  )

  report = await runCleanup(env, t0 + 2 * R2_DELETION_GRACE_MS + 2 * HOUR)
  expect(report).toMatchObject({
    expiredFoldersDeleted: 0,
    staleUploadsAborted: 0,
    r2ObjectsDeleted: 0,
    r2Failures: 0
  })
})

it('cleanup: a big expired folder is emptied over several budgeted runs, from the cron trigger', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  const cookie = await login()
  const big = await newFolder(cookie, 'Huge job')
  const now = Date.now()

  const stmts = Array.from({ length: 60 }, (_, i) => {
    const key = `f/${big.id}/file${i}`

    return [
      env.FILES.put(key, 'x'),
      env.DB.prepare(
        `INSERT INTO files (id, folder_id, path, path_fold, size, crc32, last_modified, r2_key, uploaded_by_owner, created_at)
         VALUES (?, ?, ?, ?, 1, 0, 0, ?, 0, ?)`
      ).bind(`file${i}`, big.id, `clip${i}.mov`, `clip${i}.mov`, key, now)
    ] as const
  })

  await Promise.all(stmts.map(([p]) => p))
  await env.DB.batch(stmts.map(([, s]) => s))
  await env.DB.prepare('UPDATE folders SET expires_at = ? WHERE id = ?')
    .bind(now - 1, big.id)
    .run()

  const limits = {
    expiredFolderFilesPerRun: 25,
    maxR2ObjectsPerRun: 25,
    r2KeysPerCall: 10
  }

  const runs = []

  for (
    let i = 0;
    i < 10 &&
    (await count('SELECT count(*) AS n FROM folders WHERE id = ?', big.id));
    i++
  ) {
    runs.push(
      await runCleanup(env, now + i * HOUR, {
        ...DEFAULT_CLEANUP_BUDGET,
        limits
      })
    )
  }

  expect(runs.map((r) => r.expiredFolderFilesDeleted)).toEqual([25, 25, 0])
  expect(runs.at(-1)!.expiredFoldersDeleted).toBe(1)

  const worker = (await import('../../src/worker/index'))
    .default as ExportedHandler<Env>

  const later = now + R2_DELETION_GRACE_MS + 10 * HOUR

  for (let i = 0; i < 6 && (await keysUnder(`f/${big.id}/`)).length > 0; i++) {
    const ctx = createExecutionContext()
    await worker.scheduled!(
      createScheduledController({
        scheduledTime: later + i * HOUR,
        cron: '17 * * * *'
      }),
      env,
      ctx
    )
    await waitOnExecutionContext(ctx)
  }

  expect(await keysUnder(`f/${big.id}/`)).toEqual([])
  expect(await count('SELECT count(*) AS n FROM folder_purges')).toBe(0)

  expect(
    await runCleanup(env, later, { maxD1Queries: 0, maxR2Calls: 0 })
  ).toMatchObject({ budgetExhausted: true })
})
