/**
 * Comments on a video, as one story: the owner, a guest who may only view and people who only have the link
 * read and write what they may, nobody learns a name they should not, comments of other folders or with
 * another visibility stay out of reach, and they follow their file and outlive their author's account.
 */
import { env } from 'cloudflare:test'
import { beforeEach, expect, it } from 'vitest'
import type {
  CommentListDto,
  FolderSummaryDto,
  InviteResultDto,
  ShareViewDto
} from '../../src/shared/api'
import { MAX_COMMENT_LENGTH, MAX_TIMECODE_MS } from '../../src/shared/constants'
import { newId } from '../../src/shared/ids'
import { bytes, call, expectError, login, settle, upload } from './client'

let owner = ''
let ips = 0

beforeEach(async () => {
  owner = await login()
  await post('/api/auth/update-user', owner, { name: 'Mara Vogel' })
  await call('/api/admin/settings', {
    method: 'PUT',
    cookie: owner,
    json: { displayName: 'Jade Films' }
  })
})

const post = (path: string, cookie: string | undefined, json: unknown) =>
  call(path, { method: 'POST', cookie, json, ip: `192.0.2.${++ips}` })

const newFolder = async (name: string, anyoneWithLink = false) =>
  (await post('/api/admin/folders', owner, { name, anyoneWithLink }))
    .body as FolderSummaryDto

/** Invites somebody who may only view, and signs them in with the link. */
async function guest(folder: FolderSummaryDto, name: string) {
  const { path, person } = (
    await post(`/api/admin/folders/${folder.id}/access`, owner, {
      email: `${name}@example.com`,
      name,
      role: 'view'
    })
  ).body as InviteResultDto

  const r = await post('/api/auth/accept-invite', undefined, {
    token: path!.split('token=')[1]
  })

  const cookie = r.headers
    .getSetCookie()
    .find((c) => c.includes('session_token='))!
    .split(';')[0]!

  return { cookie, id: person.userId }
}

it('comments: who reads, writes, edits and deletes them, and what they learn', async () => {
  const spot = await newFolder('Spot')
  const other = await newFolder('Other')
  const { file } = await upload(spot.code, 'cut.mp4', bytes(900), 1, owner)

  const second = (await upload(spot.code, 'b.mp4', bytes(90, 2), 1, owner)).file

  const foreign = (await upload(other.code, 'x.mp4', bytes(80, 3), 1, owner))
    .file

  const anna = await guest(spot, 'Anna')
  const ben = await guest(spot, 'Ben')
  const cleo = await guest(other, 'Cleo')

  const url = (id = '', fileId = file.id, code = spot.code) =>
    `/api/s/${code}/files/${fileId}/comments${id && `/${id}`}`

  const read = async (cookie?: string, path = url()) => {
    const r = await call(path, { cookie })
    expect(r.status, JSON.stringify(r.body)).toBe(200)

    return r.body as CommentListDto
  }

  const write = (
    cookie: string | undefined,
    timecodeMs: number,
    body: string,
    path = url()
  ) => post(path, cookie, { timecodeMs, body })

  const edit = (cookie: string | undefined, path: string, body = 'changed') =>
    call(path, { method: 'PATCH', cookie, json: { body } })

  const remove = (cookie: string | undefined, path: string) =>
    call(path, { method: 'DELETE', cookie })

  expect(await read(owner)).toEqual({ comments: [], canComment: true })

  const late = await write(owner, 3_723_000, 'Colour jumps')
  expect(late.status).toBe(201)

  const first = await write(
    anna.cookie,
    0,
    '  <b>Nice</b> start\r\n\r\nMore\u0000 of\tit 👩‍🎨 \n'
  )

  const same = await write(ben.cookie, 3_723_000, 'Yes')

  expect(first.body).toEqual({
    id: expect.any(String),
    timecodeMs: 0,
    body: '<b>Nice</b> start\n\nMore of\tit 👩‍🎨',
    author: { kind: 'guest', name: 'Anna', you: true },
    createdAt: expect.any(Number),
    edited: false,
    canEdit: true,
    canDelete: true
  })

  /** A guest sees the order of the video, other guests by name and the team as one. */
  const forBen = await read(ben.cookie)
  expect(forBen.canComment).toBe(true)
  expect(
    forBen.comments.map((c) => [c.author, c.canEdit, c.canDelete])
  ).toEqual([
    [{ kind: 'guest', name: 'Anna', you: false }, false, false],
    [{ kind: 'team', name: 'Jade Films', you: false }, false, false],
    [{ kind: 'guest', name: 'Ben', you: true }, true, true]
  ])
  expect(JSON.stringify(forBen)).not.toMatch(/Mara|Vogel|"owner"|user_?id/i)

  const forOwner = await read(owner)
  expect(
    forOwner.comments.map((c) => [c.author.name, c.canEdit, c.canDelete])
  ).toEqual([
    ['Anna', false, true],
    ['Mara Vogel', true, true],
    ['Ben', false, true]
  ])

  for (const json of [
    { timecodeMs: -1, body: 'x' },
    { timecodeMs: 1.5, body: 'x' },
    { timecodeMs: MAX_TIMECODE_MS + 1, body: 'x' },
    { timecodeMs: 1, body: ' \n ' },
    { timecodeMs: 1, body: 'x'.repeat(MAX_COMMENT_LENGTH + 1) },
    { body: 'x' }
  ]) {
    expectError(await post(url(), anna.cookie, json), 400, 'BAD_REQUEST')
  }

  /** `visibility` cannot be chosen, and what is not for all is as good as absent, also for the team. */
  expect(
    (
      await post(url('', second.id), owner, {
        timecodeMs: 1,
        body: 'x',
        visibility: 'team'
      })
    ).status
  ).toBe(201)
  expect((await read(anna.cookie, url('', second.id))).comments).toHaveLength(1)

  const hidden = newId()
  await env.DB.prepare(
    `INSERT INTO comments (id, file_id, user_id, written_as, timecode_ms, body, visibility, created_at, updated_at)
     VALUES (?, ?, ?, 'guest', 5, 'internal', 'team', 1, 1)`
  )
    .bind(hidden, file.id, anna.id)
    .run()

  for (const cookie of [owner, anna.cookie]) {
    expect((await read(cookie)).comments).toHaveLength(3)
    expectError(await edit(cookie, url(hidden)), 404, 'COMMENT_NOT_FOUND')
    expectError(await remove(cookie, url(hidden)), 404, 'COMMENT_NOT_FOUND')
  }

  const annasUrl = url(first.body.id)
  const ownersUrl = url(late.body.id)
  expectError(await edit(owner, annasUrl), 403, 'FORBIDDEN')
  expectError(await edit(anna.cookie, ownersUrl), 403, 'FORBIDDEN')
  expectError(await remove(anna.cookie, ownersUrl), 403, 'FORBIDDEN')
  expectError(await remove(anna.cookie, url(same.body.id)), 403, 'FORBIDDEN')

  expect((await edit(anna.cookie, annasUrl, 'Better')).body).toMatchObject({
    body: 'Better',
    timecodeMs: 0,
    edited: true
  })

  /** An id leads nowhere through another file or another folder, not even for the owner. */
  for (const path of [
    url(first.body.id, second.id),
    url(first.body.id, foreign.id, other.code),
    url(first.body.id, file.id, other.code)
  ]) {
    expectError(await edit(owner, path), 404, 'COMMENT_NOT_FOUND')
    expectError(await remove(owner, path), 404, 'COMMENT_NOT_FOUND')
  }

  for (const path of [
    url('', foreign.id),
    url('', file.id, other.code),
    url('', newId())
  ]) {
    expectError(await call(path, { cookie: owner }), 404, 'FILE_NOT_FOUND')
    expectError(await write(owner, 1, 'x', path), 404, 'FILE_NOT_FOUND')
  }

  /** Closed folder: no comments for strangers. Open link: reading only, signed in or not. */
  expectError(await call(url()), 401, 'UNAUTHORIZED')
  expectError(await call(url(), { cookie: cleo.cookie }), 403, 'NO_ACCESS')
  expectError(await write(cleo.cookie, 1, 'x'), 403, 'NO_ACCESS')

  await call(`/api/admin/folders/${spot.id}`, {
    method: 'PATCH',
    cookie: owner,
    json: { anyoneWithLink: true }
  })

  for (const cookie of [undefined, cleo.cookie]) {
    const list = await read(cookie)
    expect(list.canComment).toBe(false)
    expect(
      list.comments.map((c) => [c.author, c.canEdit, c.canDelete])
    ).toEqual([
      [{ kind: 'guest', name: null, you: false }, false, false],
      [{ kind: 'team', name: 'Jade Films', you: false }, false, false],
      [{ kind: 'guest', name: null, you: false }, false, false]
    ])
    expectError(await write(cookie, 1, 'x'), 403, 'FORBIDDEN')
    expectError(await edit(cookie, annasUrl), 403, 'FORBIDDEN')
    expectError(await remove(cookie, annasUrl), 403, 'FORBIDDEN')
  }

  /** Without access any more, Anna cannot change her own comment either. */
  await call(`/api/admin/folders/${spot.id}/access/${anna.id}`, {
    method: 'DELETE',
    cookie: owner
  })
  expectError(await edit(anna.cookie, annasUrl), 403, 'FORBIDDEN')
  expectError(await remove(anna.cookie, annasUrl), 403, 'FORBIDDEN')

  /** Team members delete any comment; the folder view counts what is left. */
  expect((await remove(owner, url(same.body.id))).status).toBe(204)
  expectError(
    await remove(ben.cookie, url(same.body.id)),
    404,
    'COMMENT_NOT_FOUND'
  )

  const view = (await call(`/api/s/${spot.code}`, { cookie: owner }))
    .body as ShareViewDto

  expect(view.files.map((f) => [f.path, f.commentCount])).toEqual([
    ['b.mp4', 1],
    ['cut.mp4', 2]
  ])

  /** Comments move with their file, and stay when their author's account is deleted. */
  await settle()
  await post(`/api/s/${spot.code}/dirs`, owner, { path: 'Final' })
  expect(
    (
      await post(`/api/s/${spot.code}/files/move`, owner, {
        ids: [file.id],
        to: 'Final'
      })
    ).status
  ).toBe(204)
  await call(`/api/admin/team/${anna.id}`, { method: 'DELETE', cookie: owner })
  expect((await read(ben.cookie)).comments).toMatchObject([
    {
      body: 'Better',
      author: { kind: 'guest', name: null, you: false },
      canEdit: false,
      canDelete: false
    },
    { body: 'Colour jumps' }
  ])
  expect((await remove(owner, annasUrl)).status).toBe(204)

  expect(
    (
      await post(`/api/s/${spot.code}/files/delete`, owner, {
        ids: [file.id]
      })
    ).status
  ).toBe(204)
  expect(
    (await env.DB.prepare('SELECT file_id FROM comments').all()).results
  ).toEqual([{ file_id: second.id }])
})
