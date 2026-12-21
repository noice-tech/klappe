/**
 * Folders inside a transfer folder: creating, renaming, moving and deleting them, moving files, what they
 * refuse, what happens to uploads in progress, and the ZIP of a folder and of a subfolder.
 */
import { env } from 'cloudflare:test'
import { expect, it } from 'vitest'
import type {
  FolderSummaryDto,
  ShareViewDto,
  ZipManifestDto
} from '../../src/shared/api'
import {
  MAX_FILES_PER_DELETE,
  MiB,
  UPLOAD_ACTIVE_MS
} from '../../src/shared/constants'
import { foldPath } from '../../src/shared/paths'
import { readZip } from '../e2e/helpers/zip'
import {
  bytes,
  bytesOf,
  call,
  crc32,
  expectError,
  init,
  login,
  putPart,
  settle,
  upload
} from './client'

async function setup(name: string) {
  const cookie = await login()

  const { code, id } = (
    await call('/api/admin/folders', {
      method: 'POST',
      cookie,
      json: { name, anyoneWithLink: true }
    })
  ).body as FolderSummaryDto

  const post =
    (path: string, owner = true) =>
    (json: unknown) =>
      call(`/api/s/${code}/${path}`, {
        method: 'POST',
        cookie: owner ? cookie : undefined,
        json
      })

  const view = async () =>
    (await call(`/api/s/${code}`, { cookie })).body as ShareViewDto

  return {
    cookie,
    code,
    id,
    view,
    mkdir: (path: string) => post('dirs', false)({ path }),
    move: async (from: string, to: string) => {
      await settle()

      return post('dirs/move')({ from, to })
    },
    moveAtOnce: (from: string, to: string) => post('dirs/move')({ from, to }),
    moveFiles: (ids: string[], to: string) => post('files/move')({ ids, to }),
    rmdir: (path: string, ids: string[] = []) =>
      post('dirs/delete')({ path, ids }),
    deleteFiles: (ids: string[], dir?: string) =>
      post('files/delete')({ ids, dir }),
    /** File paths, then folders that exist without files, with a slash. */
    tree: async () => {
      const v = await view()

      return [...v.files.map((f) => f.path), ...v.dirs.map((d) => `${d}/`)]
    },
    zip: async (prefix = '') => {
      const manifest = (
        await call(`/api/s/${code}/zip?prefix=${encodeURIComponent(prefix)}`)
      ).body as ZipManifestDto

      const archive = manifest.archives[0]!
      const body = await bytesOf(archive.url)
      expect(body.bytes.length).toBe(archive.size)

      return {
        archive,
        manifest,
        names: readZip(Buffer.from(body.bytes)).entries.map((e) => e.name)
      }
    },
    guest: {
      move: post('dirs/move', false),
      moveFiles: post('files/move', false),
      rmdir: post('dirs/delete', false)
    }
  }
}

/** path_fold must always be what foldPath makes of the path, also for "Ä" and "İ". */
async function expectFolds() {
  for (const table of ['files', 'uploads', 'folder_dirs']) {
    const rows = await env.DB.prepare(
      `SELECT path, path_fold FROM ${table}`
    ).raw<[string, string]>()

    for (const [path, fold] of rows) {
      expect(fold).toBe(foldPath(path))
    }
  }
}

it('folders: created, renamed, moved and deleted with their files', async () => {
  const f = await setup('Project')
  expect((await f.mkdir('Rushes/Day 1')).status).toBe(204)
  expect((await f.mkdir('ÄÖ İ')).status).toBe(204)
  expectError(await f.mkdir('rushes'), 409, 'NAME_TAKEN')
  expectError(await f.mkdir('äö İ'), 409, 'NAME_TAKEN')

  for (const path of ['', 'a//b', '../x', 'a\\b', 'x'.repeat(256)]) {
    expectError(await f.mkdir(path), 400, 'INVALID_PATH')
  }

  const a = (await upload(f.code, 'Rushes/Day 1/A.mov', bytes(100, 1))).file
  const retake = bytes(120, 2)
  const a2 = (await upload(f.code, 'Rushes/Day 1/A.mov', retake)).file
  expect(a2.path).toBe('Rushes/Day 1/A (2).mov')
  const u = (await upload(f.code, 'äö İ/Ton Ü.wav', bytes(50, 3))).file
  const top = (await upload(f.code, 'notes.txt', bytes(10, 4))).file

  expectError(await f.mkdir('notes.txt/x'), 409, 'NAME_TAKEN')
  expect((await upload(f.code, 'Rushes', bytes(9, 5))).file.path).toBe(
    'Rushes (2)'
  )

  expectError(await f.move('Rushes', 'ÄÖ İ'), 409, 'NAME_TAKEN')
  expectError(await f.move('Rushes', 'NOTES.txt'), 409, 'NAME_TAKEN')
  expectError(await f.move('Rushes', 'rushes/x'), 400, 'DIR_INTO_ITSELF')
  expectError(await f.move('Rushes/Day 1', 'Rushes'), 409, 'NAME_TAKEN')
  expectError(await f.move('Gone', 'Other'), 404, 'DIR_NOT_FOUND')
  expectError(await f.move('Rushes', 'Gone/Rushes'), 404, 'DIR_NOT_FOUND')
  expectError(await f.move('Rushes', 'a/../b'), 400, 'INVALID_PATH')

  const before = await f.tree()

  for (const refused of [
    await f.guest.move({ from: 'Rushes', to: 'Mine' }),
    await f.guest.moveFiles({ ids: [top.id], to: 'Rushes' }),
    await f.guest.rmdir({ path: 'Rushes', ids: [a.id] })
  ]) {
    expectError(refused, 403, 'FORBIDDEN')
  }

  expect(await f.tree()).toEqual(before)

  const zipBefore = (await f.zip()).archive
  expect((await f.move('Rushes', 'RUSHES')).status).toBe(204)
  expect((await f.move('ÄÖ İ', 'Ton ẞ')).status).toBe(204)
  expect((await f.move('RUSHES/Day 1', 'Ton ẞ/Tag 1')).status).toBe(204)
  expect(await f.tree()).toEqual([
    'Rushes (2)',
    'Ton ẞ/Tag 1/A (2).mov',
    'Ton ẞ/Tag 1/A.mov',
    'Ton ẞ/Ton Ü.wav',
    'notes.txt',
    'RUSHES/',
    'Ton ẞ/',
    'Ton ẞ/Tag 1/'
  ])
  await expectFolds()
  expectError(await call(zipBefore.url), 412, 'ZIP_CHANGED')
  expect((await f.zip()).archive.etag).not.toBe(zipBefore.etag)

  expect(
    (await upload(f.code, 'Ton ẞ/Tag 1/A.mov', retake)).file,
    'dropped again in the renamed folder'
  ).toMatchObject({ id: a2.id, renamedFrom: 'Ton ẞ/Tag 1/A.mov' })

  const other = (await upload(f.code, 'notes/A.mov', bytes(5, 6))).file
  expectError(await f.moveFiles([other.id, a.id], ''), 409, 'NAME_TAKEN')
  expectError(await f.moveFiles([other.id], 'TON ẞ/tag 1'), 409, 'NAME_TAKEN')
  expectError(await f.moveFiles([other.id], 'Gone'), 404, 'DIR_NOT_FOUND')
  expect((await f.moveFiles([a.id, a2.id, u.id], 'Ton ẞ')).status).toBe(204)
  expect((await f.moveFiles([other.id, top.id], 'RUSHES')).status).toBe(204)
  expect(await f.tree()).toEqual([
    'RUSHES/A.mov',
    'RUSHES/notes.txt',
    'Rushes (2)',
    'Ton ẞ/A (2).mov',
    'Ton ẞ/A.mov',
    'Ton ẞ/Ton Ü.wav',
    'RUSHES/',
    'Ton ẞ/',
    'Ton ẞ/Tag 1/',
    'notes/'
  ])
  await expectFolds()

  const whole = await f.zip()
  expect(whole.manifest.fileCount).toBe(6)
  expect(whole.archive.fileCount).toBe(6)
  expect(whole.names.slice(6)).toEqual(['Ton ẞ/Tag 1/', 'notes/'])
  const sub = await f.zip('Ton ẞ')
  expect(sub.archive.filename).toBe('Ton ẞ.zip')
  expect(sub.names).toEqual([
    'Ton ẞ/A (2).mov',
    'Ton ẞ/A.mov',
    'Ton ẞ/Ton Ü.wav',
    'Ton ẞ/Tag 1/'
  ])
  expect((await f.zip('notes')).names).toEqual(['notes/'])

  expect((await f.deleteFiles([other.id, top.id])).status).toBe(204)
  expect(await f.tree()).toContain('RUSHES/')

  const card = (await upload(f.code, 'Card/CLIP/1.mov', bytes(7, 7))).file
  expect((await f.deleteFiles([card.id], 'Card')).status).toBe(204)
  const card2 = (await upload(f.code, 'Card/CLIP/1.mov', bytes(7, 7))).file
  expect((await f.deleteFiles([card2.id])).status).toBe(204)
  expect((await f.view()).dirs).toContain('Card/CLIP')

  const kept = await f.rmdir('Ton ẞ', [a.id, a2.id])
  expect(kept.body).toEqual({ remaining: 1 })
  expect(await f.tree()).toContain('Ton ẞ/Ton Ü.wav')
  expect((await f.rmdir('Ton ẞ', [u.id])).body).toEqual({ remaining: 0 })
  expect((await f.rmdir('Card')).body).toEqual({ remaining: 0 })
  expect((await f.rmdir('RUSHES')).body).toEqual({ remaining: 0 })
  expect(await f.tree()).toEqual(['Rushes (2)', 'notes/'])
  expect((await f.view()).folder.usedBytes).toBe(9)

  expect(
    await env.DB.prepare('SELECT COUNT(*) AS n FROM r2_deletions').first('n'),
    'every deleted file is queued'
  ).toBe(7)

  expect((await f.mkdir('Only/Empty/Deep')).status).toBe(204)
  expect((await f.zip('Only')).names).toEqual(['Only/Empty/Deep/'])

  const deep = Array.from({ length: 63 }, (_, i) => `d${i}`).join('/')
  expect((await f.mkdir(deep)).status).toBe(204)
  expect((await f.mkdir('Long')).status).toBe(204)
  expectError(await f.move('d0', 'Long/d0'), 400, 'INVALID_PATH')
  expectError(await f.mkdir(`${deep}/e`), 400, 'INVALID_PATH')

  expect(
    (
      await call(`/api/admin/folders/${f.id}`, {
        method: 'DELETE',
        cookie: f.cookie
      })
    ).status
  ).toBe(204)
  expect(
    await env.DB.prepare('SELECT COUNT(*) AS n FROM folder_dirs').first('n')
  ).toBe(0)
})

it('uploads in a folder: it cannot change while they run, unfinished ones move along', async () => {
  const f = await setup('Busy')
  const size = 17 * MiB
  const data = bytes(size, 1)
  const path = 'Card/CLIP/B.mov'
  const s = (await init(f.code, path, size)).body.upload
  await upload(f.code, 'Card/a.mov', bytes(10, 2))
  const [a] = (await f.view()).files

  /** Between two files of an upload there is no session, so a file that just arrived counts as well. */
  await upload(f.code, 'Many/1.xml', bytes(5, 3))
  expectError(await f.moveAtOnce('Many', 'Viele'), 409, 'DIR_BUSY')
  const { file: second } = await upload(f.code, 'Many/2.xml', bytes(5, 4))
  expect(second.path).toBe('Many/2.xml')
  expect((await f.move('Many', 'Viele')).status).toBe(204)
  expect(await f.tree()).toEqual(['Card/a.mov', 'Viele/1.xml', 'Viele/2.xml'])
  expect(
    (
      await f.rmdir(
        'Viele',
        (
          await f.view()
        ).files
          .filter((x) => x.path.startsWith('Viele/'))
          .map((x) => x.id)
      )
    ).body,
    'deleting needs no wait'
  ).toEqual({ remaining: 0 })

  expectError(await f.move('Card', 'Karte'), 409, 'DIR_BUSY')
  expectError(await f.rmdir('Card', [a!.id]), 409, 'DIR_BUSY')
  expect((await f.view()).files).toHaveLength(1)
  expect((await f.mkdir('Card/CLIP')).status, 'only uploads in it').toBe(204)
  expect((await putPart(f.code, s, data, 1)).status).toBe(200)

  const idle = () =>
    env.DB.prepare('UPDATE uploads SET updated_at = ?')
      .bind(Date.now() - UPLOAD_ACTIVE_MS - 1)
      .run()

  await idle()
  expect((await f.move('Card', 'Karte')).status).toBe(204)
  await expectFolds()
  expect((await f.view()).incompleteUploads).toMatchObject([
    { id: s.id, path: 'Karte/CLIP/B.mov', clientPath: 'Karte/CLIP/B.mov' }
  ])

  /** Found by the new path, and by its id from a page that only knows the old one. */
  for (const [clientPath, id] of [
    ['Karte/CLIP/B.mov', undefined],
    [path, s.id]
  ] as const) {
    const r = await init(f.code, clientPath, size, undefined, undefined, id)
    expect(r.body.upload).toMatchObject({
      id: s.id,
      clientPath: 'Karte/CLIP/B.mov',
      renamed: false,
      parts: [{ partNumber: 1 }]
    })
  }

  const again = (await init(f.code, path, size, undefined, undefined, s.id))
    .body.upload

  const other = (await init(f.code, 'x.mov', 5, 1, undefined, s.id)).body.upload
  expect(other.id, 'another file does not take it over').not.toBe(s.id)
  await call(`/api/s/${f.code}/uploads/${other.id}`, { method: 'DELETE' })
  await putPart(f.code, again, data, 2)
  await idle()

  const [done] = await Promise.all([
    call(`/api/s/${f.code}/uploads/${s.id}/complete`, {
      method: 'POST',
      json: { crc32: crc32(data) }
    }),
    f.move('Karte', 'Fertig')
  ])

  expect(done.status).toBe(200)
  const { files, incompleteUploads, dirs } = await f.view()
  expect(incompleteUploads).toEqual([])
  expect(files.map((x) => [x.path, x.size])).toEqual([
    ['Fertig/CLIP/B.mov', size],
    ['Fertig/a.mov', 10]
  ])
  expect(dirs).toEqual(['Fertig/CLIP'])
  expect((await bytesOf(files[0]!.downloadUrl)).bytes).toEqual(data)
  expect(
    (await init(f.code, path, size, undefined, undefined, s.id)).body,
    'the answer to the last request got lost'
  ).toMatchObject({ action: 'skip', file: { path: 'Fertig/CLIP/B.mov' } })

  await init(f.code, 'Fertig/C.mov', size)
  await idle()
  expect(
    (
      await f.rmdir(
        'Fertig',
        files.map((x) => x.id)
      )
    ).body
  ).toEqual({ remaining: 0 })
  expect(await f.view()).toMatchObject({
    files: [],
    dirs: [],
    incompleteUploads: [],
    folder: { reservedBytes: 0, usedBytes: 0 }
  })
})

it('large folders: one rename moves thousands of files, deleting takes several requests', async () => {
  const f = await setup('Large')
  await env.DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 5000)
     INSERT INTO files (id, folder_id, path, path_fold, size, crc32, last_modified, r2_key, created_at)
     SELECT 'aaaaaaaaaaaaaaaa' || replace(replace(printf('%04d', i), '0', 'x'), '1', 'y'),
       ?1, 'Ä/' || (i % 50) || '/CLIP ' || i, 'ä/' || (i % 50) || '/clip ' || i, 1, 0, 0, 'large/' || i, 0 FROM n`
  )
    .bind(f.id)
    .run()

  const started = Date.now()
  expect((await f.move('Ä', 'Öffentlich')).status).toBe(204)
  expect(Date.now() - started).toBeLessThan(5000)
  await expectFolds()
  const ids = (await f.view()).files.map((x) => x.id)
  expect((await f.view()).files[0]!.path).toBe('Öffentlich/0/CLIP 100')

  for (let i = 0; i < ids.length; i += MAX_FILES_PER_DELETE) {
    const chunk = ids.slice(i, i + MAX_FILES_PER_DELETE)
    expect((await f.rmdir('Öffentlich', chunk)).body).toEqual({
      remaining: ids.length - i - chunk.length
    })
  }

  expect(await f.tree()).toEqual([])
})
