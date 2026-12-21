/**
 * An instance in use on 0004 moves to accounts: its folders, files and an upload in progress stay as
 * they are and belong to the owner's account, which keeps its identity when OWNER_EMAIL is added later.
 * Links, the browsers that uploaded through them and their unfinished uploads keep working without an
 * account, while new folders start closed.
 */
import { applyD1Migrations, env } from 'cloudflare:test'
import { expect, it } from 'vitest'
import type { FileDto } from '../../src/shared/api'
import { MiB, UPLOADER_COOKIE } from '../../src/shared/constants'
import { sha256Hex } from '../../src/worker/lib/hash'
import {
  bytes,
  call,
  combinedCrc,
  crc32,
  init,
  login,
  PASSWORD,
  putPart
} from './client'

const T0 = 1_750_000_000_000
const OPEN = 'aaaabbbbcccc'
const OTHER = 'ddddeeeeffff'
const SIZE = 17 * MiB
const BROWSER = 'aaaaaaaaaaaaaaaaaaaa'

const rows = async (sql: string) =>
  (await env.DB.prepare(sql).raw()) as unknown[][]

/** Back to an empty database: the setup file has already applied every migration. */
async function reset() {
  await env.DB.prepare('DROP VIEW IF EXISTS folder_checks').run()

  for (const table of [
    'team_invites',
    'notification_prefs',
    'notification_batches',
    'folder_invites',
    'folder_access',
    'comments',
    'upload_parts',
    'uploads',
    'files',
    'folder_dirs',
    'folders',
    'settings',
    'r2_deletions',
    'folder_purges',
    'session',
    'account',
    'verification',
    'user',
    'd1_migrations'
  ]) {
    await env.DB.prepare(`DROP TABLE ${table}`).run()
  }
}

it('upgrade: folders, files and a running upload stay and belong to the owner', async () => {
  await reset()
  const last = env.TEST_MIGRATIONS.findIndex((m) => m.name.startsWith('0005'))
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS.slice(0, last))

  const key = 'f/folder1/upload1'
  const mpu = await env.FILES.createMultipartUpload(key)
  const data = bytes(SIZE, 7)
  const first = data.subarray(0, 16 * MiB)
  const part = await mpu.uploadPart(1, first)

  const browser = await sha256Hex(BROWSER)

  const folder = env.DB.prepare(
    'INSERT INTO folders (id, code, name, quota_bytes, created_at, last_activity_at) VALUES (?, ?, ?, ?, ?, ?)'
  )

  const file = env.DB.prepare(
    `INSERT INTO files (id, folder_id, path, path_fold, size, crc32, last_modified, r2_key, uploaded_by_owner, uploader, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)`
  )

  await env.DB.batch([
    env.DB.prepare(
      "UPDATE settings SET display_name = 'Nordlicht Film', session_epoch = 4"
    ),
    folder.bind('folder1', OPEN, 'Spot', 1e12, T0, T0),
    folder.bind('folder2', OTHER, 'Dailies', 1e12, T0, T0),
    file.bind(
      'f1',
      'folder1',
      'cut.mov',
      'cut.mov',
      1000,
      T0,
      'k1',
      1,
      null,
      T0
    ),
    file.bind('f2', 'folder1', 'a.mov', 'a.mov', 20, T0, 'k2', 0, browser, T0),
    file.bind('f3', 'folder2', 'old.mov', 'old.mov', 3, T0, 'k3', 0, null, T0),
    env.DB.prepare(
      `INSERT INTO uploads (id, folder_id, path, path_fold, client_path, size, last_modified, part_size, part_count, r2_key, r2_upload_id, by_owner, created_at, updated_at)
       VALUES ('upload1', 'folder1', 'b.mov', 'b.mov', 'b.mov', ?, ?, ?, 2, ?, ?, 1, ?, ?)`
    ).bind(SIZE, T0, 16 * MiB, key, mpu.uploadId, T0, T0),
    env.DB.prepare(
      `INSERT INTO uploads (id, folder_id, path, path_fold, client_path, size, last_modified, part_size, part_count, r2_key, by_owner, uploader, created_at, updated_at)
       VALUES ('upload2', 'folder2', 'c.mov', 'c.mov', 'c.mov', 500, ?, ?, 1, 'f/folder2/upload2', 0, ?, ?, ?)`
    ).bind(T0, 16 * MiB, browser, T0, T0),
    env.DB.prepare(
      `INSERT INTO upload_parts (upload_id, part_number, state, size, etag, crc32, completed_at)
       VALUES ('upload1', 1, 'done', ?, ?, ?, ?)`
    ).bind(first.length, part.etag, crc32(first), T0),
    env.DB.prepare(
      "INSERT INTO r2_deletions (r2_key, created_at) VALUES ('gone', ?)"
    ).bind(T0)
  ])

  const counters = () =>
    rows(
      'SELECT id, code, name, used_bytes, reserved_bytes, file_count, created_at, last_activity_at FROM folders ORDER BY id'
    )

  const deletions = () =>
    rows('SELECT r2_key, r2_upload_id, created_at FROM r2_deletions')

  const progress = () =>
    rows(
      'SELECT id, status, done_parts, done_bytes, updated_at FROM uploads ORDER BY id'
    )

  const before = [await counters(), await deletions(), await progress()]
  expect(before[0]![0]).toEqual([
    'folder1',
    OPEN,
    'Spot',
    1020,
    SIZE,
    2,
    T0,
    T0
  ])

  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)
  expect([await counters(), await deletions(), await progress()]).toEqual(
    before
  )
  expect(
    await rows(
      'SELECT id, uploaded_by_user_id, uploaded_as, uploader FROM files ORDER BY id'
    )
  ).toEqual([
    ['f1', 'owner', 'team', null],
    ['f2', null, null, browser],
    ['f3', null, null, null]
  ])
  expect(await rows('SELECT id, uploaded_as FROM uploads ORDER BY id')).toEqual(
    [
      ['upload1', 'team'],
      ['upload2', null]
    ]
  )
  expect(await rows('SELECT created_by_user_id FROM folders')).toEqual([
    ['owner'],
    ['owner']
  ])

  const columns = JSON.stringify(
    await rows(
      "SELECT sql FROM sqlite_master WHERE name IN ('files', 'uploads', 'settings')"
    )
  )

  expect(columns).not.toMatch(/by_owner|session_epoch/)

  expect(await rows('SELECT anyone_with_link FROM folders')).toEqual([[1], [1]])
  expect(await rows('SELECT signed_in FROM user')).toEqual([[1]])

  const uploaderCookie = `${UPLOADER_COOKIE}=${BROWSER}`
  const view = (await call(`/api/s/${OPEN}`, { cookie: uploaderCookie })).body
  expect(view).toMatchObject({ viewer: { kind: 'link', canUpload: true } })
  expect(
    view.files.map((f: FileDto) => [f.path, f.uploader, f.canDelete])
  ).toEqual([
    ['a.mov', { kind: 'link', name: null, you: true }, true],
    ['cut.mov', { kind: 'team', name: 'Nordlicht Film', you: false }, false]
  ])

  const started = (await init(OTHER, 'c.mov', 500, T0)).body.upload
  expect(started.id).toBe('upload2')
  expect(
    (await putPart(OTHER, started, bytes(500), 1)).body.file
  ).toMatchObject({ path: 'c.mov', uploader: { kind: 'link', you: false } })
  const cookie = await login()
  expect(
    (await call(`/api/s/${OPEN}`, { cookie })).body.incompleteUploads
  ).toMatchObject([{ path: 'b.mov', uploader: { kind: 'team', you: true } }])

  const resumed = (await init(OPEN, 'b.mov', SIZE, T0, cookie)).body.upload
  expect(resumed).toMatchObject({ id: 'upload1', path: 'b.mov' })
  expect(resumed.parts).toHaveLength(1)
  const tail = await putPart(OPEN, resumed, data, 2, { cookie })
  expect(tail.status).toBe(200)

  const done = await call(`/api/s/${OPEN}/uploads/upload1/complete`, {
    method: 'POST',
    cookie,
    json: {
      crc32: combinedCrc(
        resumed,
        new Map([
          [1, crc32(first)],
          [2, crc32(data.subarray(16 * MiB))]
        ])
      )
    }
  })

  expect(done.body.file).toMatchObject({
    path: 'b.mov',
    uploader: { kind: 'team', you: true }
  })

  const signIns = await Promise.all(
    ['1', '2', '3'].map((n) =>
      call('/api/auth/sign-in/owner-password', {
        method: 'POST',
        ip: `198.51.100.1${n}`,
        json: { password: PASSWORD }
      })
    )
  )

  expect(signIns.map((r) => r.status)).toEqual([200, 200, 200])
  expect(await rows('SELECT id, email, role FROM user')).toEqual([
    ['owner', 'owner@klappe.invalid', 'owner']
  ])

  expect(
    (await call('/api/admin/folders', { cookie })).body.folders
  ).toHaveLength(2)
  expect(
    (
      await call('/api/admin/folders', {
        method: 'POST',
        cookie,
        json: { name: 'New' }
      })
    ).body.anyoneWithLink
  ).toBe(false)

  env.OWNER_EMAIL = ' Mara@Example.com '

  try {
    await login()
  } finally {
    delete env.OWNER_EMAIL
  }

  expect(await rows('SELECT id, email, email_verified FROM user')).toEqual([
    ['owner', 'mara@example.com', 1]
  ])
  expect((await call('/api/session', { cookie })).body.user).toMatchObject({
    id: 'owner',
    email: 'mara@example.com'
  })
  expect(
    await rows("SELECT id FROM files WHERE uploaded_by_user_id = 'owner'")
  ).toHaveLength(2)
})
