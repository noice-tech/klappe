/**
 * Sharing folders with people: Anna's story from the invite to losing access, what guests and people with
 * the link may never learn about the team, every way an invite link must not work, and folders whose link
 * is open or closed, and the folders inside a shared folder, which open for the same people.
 */
import { env } from 'cloudflare:test'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type {
  FileDto,
  FolderAccessDto,
  FolderSummaryDto,
  InviteResultDto,
  ShareViewDto,
  UploadProgressDto
} from '../../src/shared/api'
import { INVITE_TTL_MS, MiB } from '../../src/shared/constants'
import { auth } from '../../src/worker/lib/auth'
import {
  BASE,
  bytes,
  bytesOf,
  call,
  expectError,
  init,
  login,
  putPart,
  settle,
  upload,
  type Call
} from './client'

const original = { ...env }
const sent: { to: string; text: string; subject: string; html: string }[] = []
let refuseEmail = false
let ips = 0

/** Sign-ins are rate limited per address. */
const nextIp = () => `192.0.2.${++ips}`

function setUpEmail() {
  env.EMAIL_FROM = 'klappe@example.com'
  env.EMAIL = {
    send: async (message: unknown) => {
      if (refuseEmail) {
        throw new Error('destination address is not a verified address')
      }

      sent.push(message as (typeof sent)[number])

      return { messageId: '1' }
    }
  }
}

let owner = ''

beforeEach(async () => {
  sent.length = 0
  refuseEmail = false
  // EXTERNAL: the test runner has no static assets.
  env.ASSETS = { fetch: async () => new Response('app') } as never
  owner = await login()
  await call('/api/auth/update-user', {
    method: 'POST',
    cookie: owner,
    json: { name: 'Mara Vogel' }
  })
  await saveSettings({ displayName: 'Jade Films' })
})

afterEach(() => {
  env.EMAIL_FROM = original.EMAIL_FROM
  env.EMAIL = original.EMAIL
  env.ASSETS = original.ASSETS
})

const saveSettings = (json: Record<string, unknown>) =>
  call('/api/admin/settings', { method: 'PUT', cookie: owner, json })

async function newFolder(name: string, anyoneWithLink = false) {
  const r = await call('/api/admin/folders', {
    method: 'POST',
    cookie: owner,
    json: { name, anyoneWithLink }
  })

  return r.body as FolderSummaryDto
}

const inviteRaw = (folderId: string, json: Record<string, unknown>) =>
  call(`/api/admin/folders/${folderId}/access`, {
    method: 'POST',
    cookie: owner,
    json
  })

async function invite(
  folder: FolderSummaryDto,
  email: string,
  name: string,
  role: 'view' | 'upload',
  locale = 'en'
) {
  const r = await inviteRaw(folder.id, { email, name, role, locale })
  expect(r.status, JSON.stringify(r.body)).toBe(200)

  return r.body as InviteResultDto
}

const people = async (folder: FolderSummaryDto) =>
  (
    (await call(`/api/admin/folders/${folder.id}/access`, { cookie: owner }))
      .body as FolderAccessDto
  ).people

const removeAccess = (folder: FolderSummaryDto, userId: string) =>
  call(`/api/admin/folders/${folder.id}/access/${userId}`, {
    method: 'DELETE',
    cookie: owner
  })

const tokenIn = (link: string) =>
  new URLSearchParams(new URL(link, BASE).hash.slice(1)).get('token')!

const mailedToken = () => tokenIn(/https:\S+/.exec(sent.at(-1)!.text)![0])

const accept = (token: string, cookie?: string) =>
  call('/api/auth/accept-invite', {
    method: 'POST',
    cookie,
    ip: nextIp(),
    json: { token }
  })

const sessionCookie = (r: Call) =>
  r.headers
    .getSetCookie()
    .find((c) => c.includes('session_token=') && !/Max-Age=0/i.test(c))
    ?.split(';')[0]

async function signInWith(token: string, cookie?: string): Promise<string> {
  const r = await accept(token, cookie)
  expect(r.status, JSON.stringify(r.body)).toBe(200)

  return sessionCookie(r)!
}

const me = async (cookie: string) =>
  (await call('/api/session', { cookie })).body.user

const openFolder = (code: string, cookie?: string) =>
  call(`/api/s/${code}`, { cookie })

const page = (path: string, cookie?: string) =>
  bytesOf(path, {
    redirect: 'manual',
    headers: { accept: 'text/html', ...(cookie && { cookie }) }
  })

const remove = (code: string, ids: string[], cookie?: string) =>
  call(`/api/s/${code}/files/delete`, { method: 'POST', cookie, json: { ids } })

/** Every route that changes the folders inside a shared folder: creating is for uploaders, the rest for the team. */
const dirChanges = (
  code: string,
  path: string,
  ids: string[],
  cookie?: string
) => {
  const post = (route: string, json: unknown) =>
    call(`/api/s/${code}/${route}`, { method: 'POST', cookie, json })

  return {
    create: () => post('dirs', { path: `${path}/New` }),
    team: () => [
      post('dirs/move', { from: path, to: 'Renamed' }),
      post('dirs/move', { from: `${path}/New`, to: 'New' }),
      post('dirs/delete', { path, ids }),
      post('files/move', { ids, to: '' })
    ]
  }
}

const uploaders = (view: ShareViewDto) =>
  Object.fromEntries(view.files.map((f) => [f.path, f.uploader]))

it('sharing: Anna is invited, uploads, sees the right names, and loses her access', async () => {
  setUpEmail()
  const spot = await newFolder('Spot <b>Anna</b>')
  const secret = await newFolder('Secret project')
  expect(spot.anyoneWithLink).toBe(false)

  const invited = await invite(
    spot,
    'Anna@Example.com',
    '  Anna <i>Berg</i>\u202e ',
    'upload'
  )

  expect(invited).toMatchObject({
    delivery: 'email',
    path: null,
    emailFailed: false,
    person: {
      name: 'Anna <i>Berg</i>',
      email: 'anna@example.com',
      role: 'upload',
      pending: true
    }
  })

  const mail = sent[0]!
  expect(mail.to).toBe('anna@example.com')
  expect(mail.subject).toBe(
    'Jade Films shared the folder “Spot <b>Anna</b>” with you'
  )
  expect(mail.html).toContain('Anna &lt;i&gt;Berg&lt;/i&gt;')
  expect(mail.html).not.toMatch(/<i>|<b>/)
  expect(JSON.stringify(mail)).not.toContain('Mara')

  const token = mailedToken()
  const stored = await env.DB.prepare('SELECT * FROM folder_invites').all()
  expect(stored.results).toHaveLength(1)
  expect(JSON.stringify(stored.results)).not.toContain(token)

  expect((await page('/invite')).status).toBe(200)

  for (const method of ['GET', 'HEAD']) {
    expect(
      (await call(`/api/auth/accept-invite?token=${token}`, { method })).status
    ).toBe(404)
  }

  const both = await Promise.all([accept(token), accept(token)])
  expect(both.map((r) => r.status).sort()).toEqual([200, 400])
  expect(both.filter(sessionCookie)).toHaveLength(1)
  const won = both.find((r) => r.status === 200)!
  expect(won.body).toEqual({ path: spot.sharePath })
  const anna = sessionCookie(won)!
  expectErrorCode(await accept(token), 'INVALID_TOKEN')
  expect(await me(anna)).toMatchObject({
    name: 'Anna <i>Berg</i>',
    role: 'guest'
  })
  expect(await people(spot)).toMatchObject([{ pending: false, invite: null }])

  expect(
    (
      await call('/api/auth/update-user', {
        method: 'POST',
        cookie: anna,
        json: { name: 'Anna' }
      })
    ).status
  ).toBe(200)

  const mine = (
    await upload(spot.code, 'anna.mov', bytes(900), undefined, anna)
  ).file

  expect(mine.uploader).toEqual({ kind: 'guest', name: 'Anna', you: true })

  const theirs = (
    await upload(spot.code, 'mara.mov', bytes(800, 2), undefined, owner)
  ).file

  const big = bytes(17 * MiB, 3)

  const started = (await init(spot.code, 'big.mov', big.length, 1, owner)).body
    .upload

  expect(
    (await putPart(spot.code, started, big, 1, { cookie: owner })).status
  ).toBe(200)

  /** Ben joins as a viewer: he learns Anna's name, and nothing about the team. */
  const ben = await (async () => {
    await invite(spot, 'ben@example.com', 'Ben', 'view', 'de')
    expect(sent.at(-1)!.subject).toBe(
      'Jade Films hat den Ordner „Spot <b>Anna</b>“ mit Ihnen geteilt'
    )

    return signInWith(mailedToken())
  })()

  const annaView = (await openFolder(spot.code, anna)).body as ShareViewDto
  expect(annaView.viewer).toEqual({ kind: 'guest', canUpload: true })
  expect(uploaders(annaView)).toEqual({
    'anna.mov': { kind: 'guest', name: 'Anna', you: true },
    'mara.mov': { kind: 'team', name: 'Jade Films', you: false }
  })
  expect(annaView.files.map((f) => f.canDelete)).toEqual([true, false])
  expect(annaView.incompleteUploads).toEqual([])

  const ownerView = (await openFolder(spot.code, owner)).body as ShareViewDto
  expect(uploaders(ownerView)).toEqual({
    'anna.mov': { kind: 'guest', name: 'Anna', you: false },
    'mara.mov': { kind: 'team', name: 'Mara Vogel', you: true }
  })
  expect(ownerView.incompleteUploads).toHaveLength(1)

  const benView = (await openFolder(spot.code, ben)).body as ShareViewDto
  expect(benView.viewer).toEqual({ kind: 'guest', canUpload: false })
  expect(uploaders(benView)['anna.mov']).toEqual({
    kind: 'guest',
    name: 'Anna',
    you: false
  })
  expect(benView.files.some((f) => f.canDelete)).toBe(false)

  /** Everybody sees it in progress, under the name they may know, and without its id. */
  const progressOf = async (cookie: string) =>
    (
      await call(`/api/s/${spot.code}/progress`, {
        method: 'POST',
        cookie,
        json: { waitingFor: [] }
      })
    ).body as UploadProgressDto

  const inProgress = { path: 'big.mov', size: big.length, doneBytes: 16 * MiB }

  for (const cookie of [anna, ben]) {
    const { uploads } = await progressOf(cookie)
    expect(uploads).toMatchObject([
      {
        ...inProgress,
        uploader: { kind: 'team', name: 'Jade Films', you: false }
      }
    ])
    expect(Object.keys(uploads[0]!).sort()).toEqual([
      'doneBytes',
      'path',
      'size',
      'updatedAt',
      'uploader'
    ])
  }

  expect((await progressOf(owner)).uploads).toMatchObject([
    {
      ...inProgress,
      id: started.id,
      uploader: { name: 'Mara Vogel', you: true }
    }
  ])
  expectError(
    await call(`/api/s/${spot.code}/progress`, {
      method: 'POST',
      json: { waitingFor: ['mara.mov'] }
    }),
    401,
    'UNAUTHORIZED'
  )

  /** Somebody else's unfinished upload can be neither found, continued nor cancelled. */
  const twin = (await init(spot.code, 'big.mov', big.length, 1, anna)).body
    .upload

  expect(twin).toMatchObject({ path: 'big (2).mov', parts: [] })
  expect(twin.id).not.toBe(started.id)
  expectError(
    await putPart(spot.code, started, big, 2, { cookie: anna }),
    404,
    'UPLOAD_NOT_FOUND'
  )
  expectError(
    await call(`/api/s/${spot.code}/uploads/${started.id}/complete`, {
      method: 'POST',
      cookie: anna,
      json: { crc32: 1 }
    }),
    404,
    'UPLOAD_NOT_FOUND'
  )

  for (const id of [started.id, twin.id]) {
    await call(`/api/s/${spot.code}/uploads/${id}`, {
      method: 'DELETE',
      cookie: anna
    })
  }

  const left = (await openFolder(spot.code, owner)).body as ShareViewDto
  expect(left.incompleteUploads.map((u) => u.id)).toEqual([started.id])

  expectError(await remove(spot.code, [theirs.id], anna), 403, 'FILE_NOT_YOURS')

  /** Can view: downloads work, every change is refused. */
  expect(
    (await bytesOf(mine.downloadUrl, { headers: { cookie: ben } })).bytes
  ).toEqual(bytes(900))
  expect(
    (await call(`/api/s/${spot.code}/zip`, { cookie: ben })).body.fileCount
  ).toBe(2)

  for (const refused of [
    init(spot.code, 'ben.mov', 5, 1, ben),
    putPart(spot.code, started, big, 2, { cookie: ben }),
    call(`/api/s/${spot.code}/uploads/${started.id}/complete`, {
      method: 'POST',
      cookie: ben,
      json: { crc32: 1 }
    }),
    call(`/api/s/${spot.code}/uploads/${started.id}`, {
      method: 'DELETE',
      cookie: ben
    }),
    remove(spot.code, [mine.id], ben)
  ]) {
    expectError(await refused, 403, 'FORBIDDEN')
  }

  /** Nothing a guest can ask for names the team, its addresses or another folder. */
  const zip = (await call(`/api/s/${spot.code}/zip`, { cookie: anna })).body

  const answers = await Promise.all([
    openFolder(spot.code, anna),
    openFolder(spot.code, ben),
    openFolder(secret.code, anna),
    init(spot.code, 'mara.mov', 800, undefined, anna),
    call('/api/shared-folders', { cookie: anna }),
    call('/api/branding', { cookie: anna }),
    call('/api/session', { cookie: anna }),
    call(`/api/admin/folders/${spot.id}/access`, { cookie: anna }),
    inviteRawAs(anna, spot.id),
    call(`/api/admin/folders/${spot.id}/access/owner`, {
      method: 'DELETE',
      cookie: anna
    }),
    call('/api/admin/folders', { cookie: anna }),
    call('/api/admin/settings', { cookie: anna })
  ])

  expect(answers.map((r) => r.status)).toEqual([
    200, 200, 403, 200, 200, 200, 200, 403, 403, 403, 403, 403
  ])
  expect(answers[3]!.body.action).toBe('skip')
  expect(JSON.stringify([zip, ...answers.map((r) => r.body)])).not.toMatch(
    /Mara|Vogel|"owner"|klappe\.invalid|Secret|secret-project/
  )
  expect(answers[4]!.body.folders).toEqual([
    {
      name: 'Spot <b>Anna</b>',
      sharePath: spot.sharePath,
      role: 'upload',
      expiresAt: spot.expiresAt,
      lastActivityAt: expect.any(Number)
    }
  ])

  await saveSettings({ displayName: '' })
  expect(
    uploaders((await openFolder(spot.code, anna)).body)['mara.mov']
  ).toEqual({ kind: 'team', name: null, you: false })

  /** Taking access away also ends an invite that is still open, and applies at once. */
  const [annaRow] = await people(spot)
  await resend(spot, annaRow!.userId)
  const unused = mailedToken()
  expect((await removeAccess(spot, annaRow!.userId)).status).toBe(204)

  for (const refused of [
    openFolder(spot.code, anna),
    call(mine.downloadUrl, { cookie: anna }),
    call(`${mine.downloadUrl}?preview=1`, { cookie: anna }),
    call(`/api/s/${spot.code}/zip`, { cookie: anna }),
    call(new URL(zip.archives[0].url, BASE).href.slice(BASE.length), {
      cookie: anna
    }),
    init(spot.code, 'again.mov', 5, 1, anna),
    remove(spot.code, [mine.id], anna)
  ]) {
    expectError(await refused, 403, 'NO_ACCESS')
  }

  expectErrorCode(await accept(unused), 'INVALID_TOKEN')
  expectError(await resend(spot, annaRow!.userId), 404, 'NOT_FOUND')
  expect((await call('/api/shared-folders', { cookie: anna })).body).toEqual({
    folders: []
  })
  expect(await me(anna)).toMatchObject({ name: 'Anna' })
  expectError(await call('/api/shared-folders'), 401, 'UNAUTHORIZED')
})

/** Better Auth answers without our `error` wrapper. */
function expectErrorCode(r: Call, code: string) {
  expect({ status: r.status, code: r.body?.code }).toEqual({
    status: 400,
    code
  })
  expect(sessionCookie(r)).toBeUndefined()
}

const inviteRawAs = (cookie: string, folderId: string) =>
  call(`/api/admin/folders/${folderId}/access`, {
    method: 'POST',
    cookie,
    json: { email: 'x@example.com', name: 'X', role: 'upload' }
  })

const resend = (folder: FolderSummaryDto, userId: string) =>
  call(`/api/admin/folders/${folder.id}/access/${userId}/invite`, {
    method: 'POST',
    cookie: owner,
    json: {}
  })

it('sharing: a copied invite link starts an account once and never opens somebody else’s', async () => {
  const one = await newFolder('One')
  const two = await newFolder('Two')

  const first = await invite(one, 'carla@example.com', 'Carla', 'upload')
  expect(first).toMatchObject({
    delivery: 'link',
    path: expect.stringMatching(/^\/invite#token=\w{40}$/),
    emailFailed: false,
    person: { pending: true, invite: { expiresAt: expect.any(Number) } }
  })
  expect(first.person.invite!.expiresAt - Date.now()).toBeGreaterThan(
    INVITE_TTL_MS - 60_000
  )
  const { userId } = first.person

  /** Inviting again changes the role and replaces the link; so does sending it again. */
  const again = await invite(one, 'CARLA@example.com', 'Someone else', 'view')
  expect(again.person).toMatchObject({ userId, name: 'Carla', role: 'view' })
  const newest = (await resend(one, userId)).body as InviteResultDto
  expect(await people(one)).toHaveLength(1)

  for (const old of [first, again]) {
    expectErrorCode(await accept(tokenIn(old.path!)), 'INVALID_TOKEN')
  }

  await env.DB.prepare('UPDATE folder_invites SET expires_at = ?')
    .bind(Date.now() - 1)
    .run()
  expect(await people(one)).toMatchObject([{ pending: true, invite: null }])
  expectErrorCode(await accept(tokenIn(newest.path!)), 'INVALID_TOKEN')

  const usable = (await resend(one, userId)).body as InviteResultDto
  const elsewhere = await invite(two, 'carla@example.com', 'Carla', 'upload')
  expect(elsewhere.delivery).toBe('link')

  /** Somebody else is signed in: the invite ends their session here and starts Carla's. */
  const inviter = await login()
  const carla = await signInWith(tokenIn(usable.path!), inviter)
  expect(await me(carla)).toMatchObject({ id: userId, role: 'guest' })
  expect(await me(inviter)).toBeNull()
  expect((await openFolder(two.code, carla)).status).toBe(200)

  /** Carla's account is in use now. With email she can sign in herself: no copied link can become her. */
  setUpEmail()
  const kept = await accept(tokenIn(elsewhere.path!))
  expect(kept).toMatchObject({
    status: 200,
    body: { path: two.sharePath }
  })
  expect(sessionCookie(kept)).toBeUndefined()

  /** Without email a new link is her only way back in, for as long as nobody has proven the mailbox. */
  env.EMAIL_FROM = original.EMAIL_FROM
  env.EMAIL = original.EMAIL
  await call('/api/auth/sign-out', { method: 'POST', cookie: carla, json: {} })
  const known = await invite(two, 'carla@example.com', 'Carla', 'upload')
  expect(known).toMatchObject({
    delivery: 'link',
    person: { pending: false, invite: { expiresAt: expect.any(Number) } }
  })
  const back = await signInWith(tokenIn(known.path!))
  expect(await me(back)).toMatchObject({ id: userId })
  expectErrorCode(await accept(tokenIn(known.path!)), 'INVALID_TOKEN')

  const unproven = (await resend(two, userId)).body as InviteResultDto
  await env.DB.prepare('UPDATE user SET email_verified = 1 WHERE id = ?')
    .bind(userId)
    .run()
  expect(sessionCookie(await accept(tokenIn(unproven.path!)))).toBeUndefined()
  expect((await resend(two, userId)).body).toMatchObject({
    delivery: 'folder',
    path: two.sharePath,
    person: { pending: false, invite: null }
  })

  /** Once Cloudflare refuses an email, the link comes back, with the same limits. */
  setUpEmail()
  refuseEmail = true
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const dora = await invite(two, 'dora@example.com', 'Dora', 'view')
  expect(dora).toMatchObject({ delivery: 'link', emailFailed: true })
  expect((await resend(two, userId)).body).toMatchObject({
    delivery: 'folder',
    emailFailed: true
  })
  vi.restoreAllMocks()

  /** An emailed link proves the mailbox: it signs in again, and drops what was set up without that proof. */
  const early = await signInWith(tokenIn(dora.path!))
  refuseEmail = false
  expect((await resend(two, dora.person.userId)).body).toMatchObject({
    delivery: 'email',
    path: null
  })
  const proven = await signInWith(mailedToken())
  expect(await me(proven)).toMatchObject({ name: 'Dora' })
  expect(await me(early)).toBeNull()
  await resend(two, dora.person.userId)
  const signedIn = await accept(mailedToken(), proven)
  expect(signedIn.status).toBe(200)
  expect(await me(proven)).toMatchObject({ name: 'Dora' })

  /** The team needs no invite, and gets no link that signs in as one of them. */
  await auth!.api.createUser({
    body: { email: 'jasmin@example.com', name: 'Jasmin', role: 'member' }
  })
  env.OWNER_EMAIL = 'mara@example.com'

  try {
    for (const email of ['jasmin@example.com', 'mara@example.com']) {
      const r = await inviteRaw(two.id, { email, name: 'X', role: 'view' })
      expectError(r, 409, 'ALREADY_ON_TEAM')
      expect(JSON.stringify(r.body)).not.toContain('token')
    }
  } finally {
    delete env.OWNER_EMAIL
  }

  expect(
    (await env.DB.prepare('SELECT name, role FROM user ORDER BY name').all())
      .results
  ).toEqual(
    expect.arrayContaining([
      { name: 'Jasmin', role: 'member' },
      { name: 'Mara Vogel', role: 'owner' }
    ])
  )

  /** Made a team member while an emailed invite was open: that link is no way into a team account. */
  await resend(two, dora.person.userId)
  const asDora = mailedToken()
  await env.DB.prepare("UPDATE user SET role = 'member' WHERE id = ?")
    .bind(dora.person.userId)
    .run()
  expect(sessionCookie(await accept(asDora))).toBeUndefined()

  /** No invite outlives its folder. */
  await invite(one, 'emil@example.com', 'Emil', 'view')
  const toExpired = mailedToken()
  await invite(two, 'emil@example.com', 'Emil', 'view')
  const toDeleted = mailedToken()
  await env.DB.prepare('UPDATE folders SET expires_at = 1 WHERE id = ?')
    .bind(one.id)
    .run()
  await call(`/api/admin/folders/${two.id}`, {
    method: 'DELETE',
    cookie: owner
  })
  expectErrorCode(await accept(toExpired), 'INVALID_TOKEN')
  expectErrorCode(await accept(toDeleted), 'INVALID_TOKEN')

  for (const id of [one.id, two.id]) {
    expectError(
      await inviteRaw(id, { email: 'f@example.com', name: 'F', role: 'view' }),
      404,
      'NOT_FOUND'
    )
  }

  for (const json of [
    { email: 'nope', name: 'F', role: 'view' },
    { email: 'f@example.com', name: ' \u202e ', role: 'view' },
    { email: 'f@example.com', name: 'F', role: 'owner' }
  ]) {
    expectError(await inviteRaw(one.id, json), 400, 'BAD_REQUEST')
  }
})

it('sharing: closed links say nothing, open links work without an account', async () => {
  const closed = await newFolder('Quiet Spot')
  const open = await newFolder('Open Spot', true)

  const setOpen = (folder: FolderSummaryDto, anyoneWithLink: boolean) =>
    call(`/api/admin/folders/${folder.id}`, {
      method: 'PATCH',
      cookie: owner,
      json: { anyoneWithLink }
    })

  const guest = await invite(open, 'gina@example.com', 'Gina', 'view')
  const gina = await signInWith(tokenIn(guest.path!))
  const { file } = await upload(closed.code, 'x.mov', bytes(50), 1, owner)

  /** Closed: the same answer on every route, without a hint about the folder. */
  for (const [cookie, status, code] of [
    [undefined, 401, 'UNAUTHORIZED'],
    [gina, 403, 'NO_ACCESS']
  ] as const) {
    for (const refused of [
      openFolder(closed.code, cookie),
      call(file.downloadUrl, { cookie }),
      call(`${file.downloadUrl}?preview=1`, { cookie, method: 'GET' }),
      call(`/api/s/${closed.code}/zip`, { cookie }),
      call(`/api/s/${closed.code}/zip/1`, { cookie }),
      init(closed.code, 'y.mov', 5, 1, cookie),
      call(`/api/s/${closed.code}/uploads/x/parts/1`, {
        method: 'PUT',
        cookie,
        body: 'x'
      }),
      call(`/api/s/${closed.code}/uploads/x`, { method: 'DELETE', cookie }),
      remove(closed.code, [file.id], cookie),
      dirChanges(closed.code, 'Quiet', [file.id], cookie).create(),
      ...dirChanges(closed.code, 'Quiet', [file.id], cookie).team(),
      call(`/api/s/${closed.code}/zip?prefix=Quiet`, { cookie })
    ]) {
      const r = await refused
      expectError(r, status, code)
      expect(Object.keys(r.body.error).sort()).toEqual(['code', 'message'])
      expect(JSON.stringify(r.body)).not.toMatch(/quiet|spot/i)
    }

    const shell = await page(`/${closed.code}`, cookie)
    expect(shell.status).toBe(200)
    expect(shell.headers.get('location')).toBeNull()
    expect(new TextDecoder().decode(shell.bytes)).not.toMatch(/quiet/i)
  }

  expect((await page(`/${closed.code}`, owner)).headers.get('location')).toBe(
    closed.sharePath
  )
  expect((await page(`/${open.code}`)).headers.get('location')).toBe(
    open.sharePath
  )
  expectError(await openFolder('zzzzzzzzzzzz', gina), 404, 'LINK_INVALID')

  /** Open: a typed name is shown as typed by nobody in particular, and never to more than that. */
  const visit = await openFolder(open.code)
  expect(visit.body.viewer).toEqual({ kind: 'link', canUpload: true })
  expect(visit.body.manage).toBeUndefined()
  const browser = visit.headers.get('set-cookie')!.split(';')[0]!

  const asLink = async (clientPath: string, uploaderName?: string) =>
    call(`/api/s/${open.code}/uploads`, {
      method: 'POST',
      cookie: browser,
      json: { clientPath, size: 5, lastModified: 1, uploaderName }
    })

  expectError(await asLink('a.mov', 'x'.repeat(101)), 400, 'BAD_REQUEST')
  const named = (await asLink('a.mov', ' Mara\u202e\nVogel ')).body.upload

  const a = (await putPart(open.code, named, bytes(5), 1, { cookie: browser }))
    .body.file as FileDto

  expect(a).toMatchObject({
    uploader: { kind: 'link', name: 'Mara Vogel', you: true },
    canDelete: true
  })
  await upload(open.code, 'team.mov', bytes(6), 1, owner)
  const inna = await invite(closed, 'inna@example.com', 'Inna', 'upload')
  const innaCookie = await signInWith(tokenIn(inna.path!))

  /** Inna only has the open link here: the team sees her name, others on the link do not. */
  expect((await openFolder(open.code, innaCookie)).body.viewer.kind).toBe(
    'link'
  )
  await upload(open.code, 'inna.mov', bytes(7), 1, innaCookie)
  expect(uploaders((await openFolder(open.code, owner)).body)).toEqual({
    'a.mov': { kind: 'link', name: 'Mara Vogel', you: false },
    'inna.mov': { kind: 'guest', name: 'Inna', you: false },
    'team.mov': { kind: 'team', name: 'Mara Vogel', you: true }
  })
  const linkView = await openFolder(open.code, browser)
  expect(uploaders(linkView.body)).toEqual({
    'a.mov': { kind: 'link', name: 'Mara Vogel', you: true },
    'inna.mov': { kind: 'guest', name: null, you: false },
    'team.mov': { kind: 'team', name: 'Jade Films', you: false }
  })
  expect(JSON.stringify(linkView.body)).not.toContain('Inna')

  /** Gina can only view, also while the link would let anybody upload, and also what this browser sent. */
  const ginaView = (await openFolder(open.code, `${gina}; ${browser}`)).body
  expect(ginaView.viewer).toEqual({ kind: 'guest', canUpload: false })
  expect(ginaView.files.some((f: FileDto) => f.canDelete)).toBe(false)
  expectError(await init(open.code, 'g.mov', 5, 1, gina), 403, 'FORBIDDEN')
  expectError(
    await remove(open.code, [a.id], `${gina}; ${browser}`),
    403,
    'FORBIDDEN'
  )

  /** The folder's switch and the instance's switch each close the link at once. */
  await setOpen(open, false)
  expectError(await openFolder(open.code, browser), 401, 'UNAUTHORIZED')
  expect((await openFolder(open.code, gina)).status).toBe(200)
  await setOpen(open, true)
  expect((await openFolder(open.code)).status).toBe(200)

  await saveSettings({ features: { anyoneWithLink: false } })
  expectError(await openFolder(open.code), 401, 'UNAUTHORIZED')
  expectError(await openFolder(open.code, innaCookie), 403, 'NO_ACCESS')
  expect((await page(`/${open.code}`)).headers.get('location')).toBeNull()
  expect((await openFolder(open.code, owner)).body.manage.anyoneWithLink).toBe(
    true
  )
  await saveSettings({ features: { anyoneWithLink: true } })
  expect((await remove(open.code, [a.id], browser)).status).toBe(204)
})

it('sharing: folders inside a shared folder open for the same people, with the same rights', async () => {
  const folder = await newFolder('Project')

  const join = async (name: string, role: 'view' | 'upload') => {
    const { path } = await invite(
      folder,
      `${name}.inside@example.com`,
      name,
      role
    )

    return signInWith(tokenIn(path!))
  }

  const ben = await join('Ben', 'view')
  const anna = await join('Anna', 'upload')
  const { code } = folder

  const tree = async (cookie: string) => {
    const { files, dirs } = (await openFolder(code, cookie))
      .body as ShareViewDto

    return { files: files.map((f) => f.path), dirs }
  }

  const { file } = await upload(code, 'Rushes/a.mov', bytes(40), 1, owner)
  const asAnna = dirChanges(code, 'Rushes', [file.id], anna)
  expect((await asAnna.create()).status).toBe(204)
  await upload(code, 'Rushes/New/anna.mov', bytes(50), 1, anna)
  const before = await tree(owner)
  expect(before.files).toEqual(['Rushes/New/anna.mov', 'Rushes/a.mov'])

  /** Ben sees everything in the folders, with the names he may know, and changes nothing. */
  const asBen = dirChanges(code, 'Rushes', [file.id], ben)

  for (const refused of [
    asBen.create(),
    ...asBen.team(),
    init(code, 'Rushes/ben.mov', 5, 1, ben),
    remove(code, [file.id], ben),
    ...asAnna.team()
  ]) {
    expectError(await refused, 403, 'FORBIDDEN')
  }

  expect(await tree(ben)).toEqual(before)
  expect(uploaders((await openFolder(code, ben)).body)).toEqual({
    'Rushes/New/anna.mov': { kind: 'guest', name: 'Anna', you: false },
    'Rushes/a.mov': { kind: 'team', name: 'Jade Films', you: false }
  })
  const zip = await call(`/api/s/${code}/zip?prefix=Rushes`, { cookie: ben })
  expect(zip.body.fileCount).toBe(2)

  /** Team members manage folders like the owner. */
  const { userId, email } = (await people(folder)).find(
    (p) => p.name === 'Ben'
  )!

  const setRole = (role: string) =>
    env.DB.prepare('UPDATE user SET role = ? WHERE id = ?')
      .bind(role, userId)
      .run()

  await setRole('member')

  const move = (from: string, to: string) =>
    call(`/api/s/${code}/dirs/move`, {
      method: 'POST',
      cookie: ben,
      json: { from, to }
    })

  await settle()
  expect((await move('Rushes', 'Material')).status).toBe(204)
  expect((await tree(anna)).files).toEqual([
    'Material/New/anna.mov',
    'Material/a.mov'
  ])
  expect((await openFolder(code, anna)).body.files[0].uploader.you).toBe(true)
  await setRole('guest')
  expectError(await move('Material', 'Rushes'), 403, 'NO_ACCESS')
  await invite(folder, email, 'Ben', 'view')
  expectError(await move('Material', 'Rushes'), 403, 'FORBIDDEN')

  /** Opening the link lets others add folders, but gives Ben no more than he has. */
  await call(`/api/admin/folders/${folder.id}`, {
    method: 'PATCH',
    cookie: owner,
    json: { anyoneWithLink: true }
  })
  const asLink = dirChanges(code, 'Link', [file.id])
  expect((await asLink.create()).status).toBe(204)
  expect((await tree(owner)).dirs).toContain('Link/New')

  for (const refused of [
    ...asLink.team(),
    dirChanges(code, 'Ben', [], ben).create()
  ]) {
    expectError(await refused, 403, 'FORBIDDEN')
  }

  const annaId = (await people(folder)).find((p) => p.name === 'Anna')!.userId
  await call(`/api/admin/folders/${folder.id}`, {
    method: 'PATCH',
    cookie: owner,
    json: { anyoneWithLink: false }
  })
  await removeAccess(folder, annaId)

  for (const refused of [asAnna.create(), ...asAnna.team()]) {
    expectError(await refused, 403, 'NO_ACCESS')
  }
})
