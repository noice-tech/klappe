/**
 * Uploads in progress as somebody else in the folder sees them: from the first part to the finished file,
 * what asking costs in D1 rows, and how the page works out speed and stalled uploads from the answers.
 */
import { env } from 'cloudflare:test'
import { expect, it, vi } from 'vitest'
import type { FolderSummaryDto, UploadProgressDto } from '../../src/shared/api'
import { MiB, UPLOAD_STALLED_MS } from '../../src/shared/constants'
import { track } from '../../src/web/lib/live-upload'
import {
  bytes,
  call,
  combinedCrc,
  crc32,
  expectError,
  init,
  login,
  putPart,
  upload
} from './client'

it('progress: an upload becomes a file, and asking stays cheap in a big folder', async () => {
  const folder = (
    await call('/api/admin/folders', {
      method: 'POST',
      cookie: await login(),
      json: { name: 'Live', expiry: { kind: 'never' }, anyoneWithLink: true }
    })
  ).body as FolderSummaryDto

  const ask = (waitingFor: string[], code = folder.code) =>
    call(`/api/s/${code}/progress`, { method: 'POST', json: { waitingFor } })

  const progress = async (...waitingFor: string[]) => {
    const r = await ask(waitingFor)
    expect(r.status, JSON.stringify(r.body)).toBe(200)

    return r.body as UploadProgressDto
  }

  expect(await progress()).toMatchObject({
    uploads: [],
    finished: [],
    fileCount: 0
  })

  await env.DB.prepare(
    `INSERT INTO files (id, folder_id, path, path_fold, size, crc32, last_modified, r2_key, created_at)
     WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000)
     SELECT 'bulk' || i, ?, 'bulk/' || i, 'bulk/' || i, 1, 0, 0, 'bulk' || i, 1 FROM n`
  )
    .bind(folder.id)
    .run()

  const data = bytes(20 * MiB, 7)
  const s = (await init(folder.code, 'Day 1/Clip.mov', data.length)).body.upload
  const before = Date.now()
  expect((await putPart(folder.code, s, data, 1)).status).toBe(200)

  const running = await progress('Day 1/Clip.mov')
  expect(running.finished).toEqual([])
  expect(running.uploads).toEqual([
    {
      path: 'Day 1/Clip.mov',
      size: data.length,
      doneBytes: 16 * MiB,
      updatedAt: expect.any(Number),
      uploader: { kind: 'link', name: null, you: false }
    }
  ])
  expect(running.uploads[0]!.updatedAt).toBeGreaterThanOrEqual(before)
  expect(running.now).toBeGreaterThanOrEqual(running.uploads[0]!.updatedAt)

  /** The 3,000 files are not read: one page asks 720 times an hour. */
  const batch = vi.spyOn(env.DB, 'batch')
  await progress('Day 1/Clip.mov')
  const results = (await batch.mock.results[0]!.value) as D1Result[]
  const rowsRead = results.reduce((n, r) => n + r.meta.rows_read, 0)
  batch.mockRestore()
  expect(rowsRead).toBeGreaterThan(0)
  expect(rowsRead).toBeLessThan(10)

  expect((await putPart(folder.code, s, data, 2)).status).toBe(200)

  const done = await call(`/api/s/${folder.code}/uploads/${s.id}/complete`, {
    method: 'POST',
    json: {
      crc32: combinedCrc(
        s,
        new Map([
          [1, crc32(data.subarray(0, 16 * MiB))],
          [2, crc32(data.subarray(16 * MiB))]
        ])
      )
    }
  })

  expect(done.status).toBe(200)

  /** Only what was asked for comes back, whatever its spelling; `fileCount` gives the rest away. */
  await upload(folder.code, 'unseen.mov', bytes(10))
  const after = await progress('day 1/clip.mov', 'cancelled.mov')
  expect(after.uploads).toEqual([])
  expect(after.finished.map((f) => f.path)).toEqual(['Day 1/Clip.mov'])
  expect(after.fileCount).toBe(3002)

  expectError(await ask(Array(21).fill('x')), 400, 'BAD_REQUEST')
  expectError(await ask([], 'aaaaaaaaaaaa'), 404, 'LINK_INVALID')
})

it('progress: speed from completed parts, stalled by the server clock', () => {
  const at = 1_000_000

  const dto = (updatedAt: number, doneBytes: number) => ({
    path: 'a.mov',
    size: 100 * MiB,
    doneBytes,
    updatedAt,
    uploader: { kind: 'team' as const, name: null, you: false }
  })

  const first = track(dto(at, 16 * MiB), at + 1000, undefined)
  expect(first).toMatchObject({ moving: false, bytesPerSecond: null })

  /** Parts that finish together say nothing about the speed. */
  const burst = track(dto(at + 900, 32 * MiB), at + 5000, first)
  expect(burst).toMatchObject({ moving: true, bytesPerSecond: null })

  const steady = track(dto(at + 16_000, 48 * MiB), at + 17_000, burst)
  expect(steady.bytesPerSecond).toBe(2 * MiB)

  const waiting = track(
    dto(at + 16_000, 48 * MiB),
    at + 16_000 + UPLOAD_STALLED_MS,
    steady
  )

  expect(waiting).toMatchObject({ stalled: true, bytesPerSecond: 2 * MiB })

  /** Continued after a break, or started over: the time in between must not count. */
  for (const bytesNow of [48 * MiB, 0]) {
    expect(
      track(dto(at + 9_000_000, bytesNow), at + 9_000_100, waiting)
    ).toMatchObject({ stalled: false, moving: true, bytesPerSecond: null })
  }
})
