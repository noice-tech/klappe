/**
 * The team: Jasmin is invited, works with every folder but not with the team or the settings, and is removed
 * while her folders, files and unfinished uploads stay. There is always an owner, also when two of them act
 * at once, and the first owner can leave without OWNER_PASSWORD or OWNER_EMAIL bringing them back. Nobody gets
 * into the team with a link to a folder.
 */
import { env } from 'cloudflare:test'
import { betterAuth } from 'better-auth/minimal'
import { afterEach, beforeEach, expect, it } from 'vitest'
import type {
  CommentDto,
  CommentListDto,
  FolderSummaryDto,
  InviteResultDto,
  ShareViewDto,
  TeamInviteResultDto,
  TeamPersonDto,
  UploadProgressDto
} from '../../src/shared/api'
import { INVITE_TTL_MS, MiB } from '../../src/shared/constants'
import type { Role } from '../../src/shared/roles'
import { authOptions } from '../../src/worker/lib/auth'
import {
  BASE,
  bytes,
  call,
  expectError,
  init,
  login,
  PASSWORD,
  putPart,
  upload,
  type Call
} from './client'

const original = { ...env }
const sent: { to: string; text: string; subject: string }[] = []
let ips = 0
let owner = ''

/** Sign-ins are rate limited per address. */
const nextIp = () => `192.0.2.${++ips}`

function setUpEmail() {
  env.EMAIL_FROM = 'klappe@example.com'
  env.EMAIL = {
    send: async (message: unknown) => {
      sent.push(message as (typeof sent)[number])

      return { messageId: '1' }
    }
  }
}

const request =
  (method: string) => (path: string, cookie?: string, json?: unknown) =>
    call(path, { method, cookie, json })

const get = request('GET')
const post = request('POST')
const patch = request('PATCH')
const del = request('DELETE')

beforeEach(async () => {
  sent.length = 0
  owner = await login()
  await post('/api/auth/update-user', owner, { name: 'Mara Vogel' })
  await request('PUT')('/api/admin/settings', owner, {
    displayName: 'Jade Films'
  })
})

afterEach(() => {
  Object.assign(env, {
    EMAIL: original.EMAIL,
    EMAIL_FROM: original.EMAIL_FROM,
    OWNER_EMAIL: original.OWNER_EMAIL,
    OWNER_PASSWORD: original.OWNER_PASSWORD
  })
})

const ok = <T>(r: Call): T => {
  expect(r.status, JSON.stringify(r.body)).toBeLessThan(300)

  return r.body as T
}

const newFolder = async (
  cookie: string,
  name: string,
  anyoneWithLink = false
) =>
  ok<FolderSummaryDto>(
    await post('/api/admin/folders', cookie, { name, anyoneWithLink })
  )

const folderNamed = async (name: string) =>
  ok<{ folders: FolderSummaryDto[] }>(
    await get('/api/admin/folders', owner)
  ).folders.find((f) => f.name === name)!

const team = async (cookie = owner) =>
  ok<{ people: TeamPersonDto[] }>(await get('/api/admin/team', cookie)).people

const personAt = async (email: string, cookie = owner) =>
  (await team(cookie)).find((p) => p.email === email)

const invite = async (name: string, role: Role, cookie = owner) =>
  ok<TeamInviteResultDto>(
    await post('/api/admin/team', cookie, {
      email: `${name.toLowerCase()}@example.com`,
      name,
      role
    })
  )

const share = async (folder: FolderSummaryDto, email: string, cookie = owner) =>
  ok<InviteResultDto>(
    await post(`/api/admin/folders/${folder.id}/access`, cookie, {
      email,
      name: email.split('@')[0],
      role: 'upload'
    })
  )

const tokenIn = (link: string) =>
  new URLSearchParams(new URL(link, BASE).hash.slice(1)).get('token')!

const mailed = () => /https:\S+/.exec(sent.at(-1)!.text)![0]

const accept = (link: string, cookie?: string) =>
  call('/api/auth/accept-invite', {
    method: 'POST',
    cookie,
    ip: nextIp(),
    json: { token: tokenIn(link) }
  })

const sessionOf = (r: Call) =>
  r.headers
    .getSetCookie()
    .find((c) => c.includes('session_token=') && !/Max-Age=0/i.test(c))
    ?.split(';')[0]

async function join(link: string): Promise<string> {
  const r = await accept(link)
  ok(r)

  return sessionOf(r)!
}

const me = async (cookie: string) =>
  (await get('/api/session', cookie)).body.user as {
    id: string
    role: Role
  } | null

const view = async (code: string, cookie?: string) =>
  ok<ShareViewDto>(await get(`/api/s/${code}`, cookie))

const setRole = (id: string, role: Role, cookie = owner) =>
  patch(`/api/admin/team/${id}`, cookie, { role })

/** Everything only an owner may do. */
const ownerRoutes = (cookie: string | undefined, id: string) => [
  get('/api/admin/team', cookie),
  post('/api/admin/team', cookie, {
    email: 'x@example.com',
    name: 'X',
    role: 'owner'
  }),
  patch(`/api/admin/team/${id}`, cookie, { role: 'owner' }),
  del(`/api/admin/team/${id}`, cookie),
  post(`/api/admin/team/${id}/invite`, cookie, {}),
  del(`/api/admin/team/${id}/invite`, cookie),
  get('/api/admin/settings', cookie),
  request('PUT')('/api/admin/settings', cookie, {
    features: { passwordSignIn: true }
  }),
  request('PUT')('/api/admin/settings/logo', cookie),
  del('/api/admin/settings/logo', cookie),
  get('/api/admin/storage-cost', cookie)
]

it('a team member is invited, works with every folder, and is removed', async () => {
  setUpEmail()
  const spot = await newFolder(owner, 'Spot')
  expect(spot).toMatchObject({ createdBy: 'Mara Vogel', updated: null })

  const invited = await invite('Jasmin', 'member')
  const first = mailed()
  expect(first).toContain('for=team')
  expect(sent[0]!.subject).toBe('Join the team of Jade Films')
  expect(sent[0]!.text).not.toContain('Mara')
  expect(invited).toMatchObject({
    delivery: 'email',
    path: null,
    person: {
      email: 'jasmin@example.com',
      role: 'guest',
      pending: true,
      invite: { role: 'member', expired: false }
    }
  })

  const { userId } = invited.person
  const stored = await env.DB.prepare('SELECT * FROM team_invites').all()
  expect(JSON.stringify(stored.results)).not.toContain(tokenIn(first))

  ok(await post(`/api/admin/team/${userId}/invite`, owner, {}))
  expectErrorCode(await accept(first), 'INVALID_TOKEN')
  const second = mailed()
  const both = await Promise.all([accept(second), accept(second)])
  expect(both.map((r) => r.status).sort()).toEqual([200, 400])
  const won = both.find((r) => r.status === 200)!
  expect(won.body).toEqual({ path: '/admin' })
  const jasmin = sessionOf(won)!
  expect(await me(jasmin)).toMatchObject({ id: userId, role: 'member' })
  expect(await personAt('jasmin@example.com')).toMatchObject({
    role: 'member',
    pending: false,
    invite: null,
    canSendLink: false
  })
  expectError(
    await post('/api/admin/team', owner, {
      email: 'jasmin@example.com',
      name: 'J',
      role: 'owner'
    }),
    409,
    'ALREADY_ON_TEAM'
  )

  for (const r of await Promise.all(ownerRoutes(jasmin, userId))) {
    expectError(r, 403, 'FORBIDDEN')
  }

  for (const r of await Promise.all(ownerRoutes(undefined, userId))) {
    expectError(r, 401, 'UNAUTHORIZED')
  }

  expect(ok(await get('/api/admin/folder-defaults', jasmin))).toEqual({
    defaultExpiryDays: 30,
    defaultQuotaBytes: spot.quotaBytes,
    anyoneWithLink: true
  })

  /** She works in somebody else's folder and in her own. */
  expect(
    ok(await patch(`/api/admin/folders/${spot.id}`, jasmin, { name: 'Spot 2' }))
  ).toMatchObject({
    createdBy: 'Mara Vogel',
    updated: { name: 'Jasmin' }
  })
  const hers = await newFolder(jasmin, 'Dailies', true)
  expect(hers.createdBy).toBe('Jasmin')
  ok(await post(`/api/admin/folders/${hers.id}/regenerate-code`, jasmin))
  const { code } = await folderNamed('Dailies')
  await upload(code, 'mara.mov', bytes(10), undefined, owner)
  const gone = await upload(code, 'x.mov', bytes(20), undefined, owner)
  ok(await post(`/api/s/${code}/files/delete`, jasmin, { ids: [gone.file.id] }))

  const { file } = await upload(
    code,
    'jasmin.mov',
    bytes(30),
    undefined,
    jasmin
  )

  await upload(code, 'link.mov', bytes(40))

  /** Guests are hers to invite, the team is not. */
  await share(hers, 'anna@example.com', jasmin)
  const anna = await join(mailed())
  await upload(code, 'anna.mov', bytes(50), undefined, anna)

  for (const role of ['member', 'owner', 'guest']) {
    expectError(
      await post(`/api/admin/folders/${hers.id}/access`, jasmin, {
        email: 'zoe@example.com',
        name: 'Zoe',
        role
      }),
      400,
      'BAD_REQUEST'
    )
  }

  /** Comments: she writes her own, and may delete anybody's but not edit them. */
  const comments = `/api/s/${code}/files/${file.id}/comments`

  const comment = async (cookie: string, timecodeMs: number) =>
    ok<CommentDto>(await post(comments, cookie, { timecodeMs, body: 'Cut' }))

  const { id: annas } = await comment(anna, 1)
  expect((await comment(anna, 2)).author.name).toBe('anna')
  expect((await comment(jasmin, 3)).author).toEqual({
    kind: 'team',
    name: 'Jasmin',
    you: true
  })
  expectError(
    await patch(`${comments}/${annas}`, jasmin, { body: 'x' }),
    403,
    'FORBIDDEN'
  )
  ok(await del(`${comments}/${annas}`, jasmin))

  const authors = async (cookie?: string) =>
    ok<CommentListDto>(await get(comments, cookie)).comments.map(
      (c) => c.author
    )

  const big = bytes(17 * MiB, 3)

  const started = (await init(code, 'big.mov', big.length, 1, jasmin)).body
    .upload

  ok(await putPart(code, started, big, 1, { cookie: jasmin }))

  ok(await del(`/api/admin/team/${userId}`, owner))
  expect(await me(jasmin)).toBeNull()
  expectError(await get('/api/admin/folders', jasmin), 401, 'UNAUTHORIZED')
  const mails = sent.length
  ok(
    await call('/api/auth/sign-in/magic-link', {
      method: 'POST',
      ip: nextIp(),
      json: { email: 'jasmin@example.com' }
    })
  )
  expect(sent).toHaveLength(mails)
  expectError(await del(`/api/admin/team/${userId}`, owner), 404, 'NOT_FOUND')

  expect(await folderNamed('Dailies')).toMatchObject({
    createdBy: null,
    updated: { name: null },
    fileCount: 4
  })
  expect(await folderNamed('Spot 2')).toMatchObject({
    createdBy: 'Mara Vogel',
    updated: { name: null }
  })

  const names = (v: ShareViewDto) =>
    Object.fromEntries(v.files.map((f) => [f.path, f.uploader]))

  expect(names(await view(code, owner))).toEqual({
    'mara.mov': { kind: 'team', name: 'Mara Vogel', you: true },
    'jasmin.mov': { kind: 'team', name: null, you: false, former: true },
    'link.mov': { kind: 'link', name: null, you: false },
    'anna.mov': { kind: 'guest', name: 'anna', you: false }
  })
  expect(names(await view(code, anna))).toMatchObject({
    'mara.mov': { kind: 'team', name: 'Jade Films', you: false },
    'jasmin.mov': { kind: 'team', name: 'Jade Films', you: false }
  })
  expect(JSON.stringify(await view(code, anna))).not.toContain('former')

  expect((await authors(owner))[1]).toEqual({
    kind: 'team',
    name: null,
    you: false,
    former: true
  })

  for (const cookie of [anna, undefined]) {
    expect((await authors(cookie))[1]).toEqual({
      kind: 'team',
      name: 'Jade Films',
      you: false
    })
  }

  const inProgress = async (cookie: string) =>
    ok<UploadProgressDto>(
      await post(`/api/s/${code}/progress`, cookie, { waitingFor: [] })
    ).uploads

  expect(await inProgress(owner)).toMatchObject([
    { path: 'big.mov', uploader: { kind: 'team', name: null, former: true } }
  ])
  expect((await inProgress(anna))[0]!.uploader).toEqual({
    kind: 'team',
    name: 'Jade Films',
    you: false
  })

  /** Only the team can finish what she started. */
  expect((await view(code)).incompleteUploads).toEqual([])
  expect((await view(code, anna)).incompleteUploads).toEqual([])
  const stranger = (await init(code, 'big.mov', big.length, 1)).body.upload
  expect(stranger.id).not.toBe(started.id)
  expectError(await putPart(code, started, big, 2), 404, 'UPLOAD_NOT_FOUND')

  ok(await del(`/api/s/${code}/uploads/${stranger.id}`, owner))

  const resumed = (await init(code, 'big.mov', big.length, 1, owner)).body
    .upload

  expect(resumed).toMatchObject({ id: started.id, parts: [{ partNumber: 1 }] })

  /** A removed guest is not mistaken for somebody with the link. */
  const annaId = (await personAt('anna@example.com'))!.userId
  ok(await del(`/api/admin/team/${annaId}`, owner))
  expect(names(await view(code, owner))['anna.mov']).toEqual({
    kind: 'guest',
    name: null,
    you: false,
    former: true
  })
  expect((await authors(owner))[0]).toMatchObject({
    kind: 'guest',
    name: null,
    former: true
  })
})

function expectErrorCode(r: Call, code: string) {
  expect(r.body?.code ?? r.body?.error?.code).toBe(code)
}

it('roles change at once, invites end with them, and one owner always stays', async () => {
  setUpEmail()
  const folder = await newFolder(owner, 'Shared')
  const ownerId = (await me(owner))!.id
  expectError(await setRole(ownerId, 'member'), 409, 'LAST_OWNER')
  expectError(await del(`/api/admin/team/${ownerId}`, owner), 409, 'LAST_OWNER')
  expect(await me(owner)).toMatchObject({ role: 'owner' })

  /** A guest is promoted when she accepts, not before, and loses nothing until then. */
  await share(folder, 'bea@example.com')
  const guest = await join(mailed())
  const { person } = await invite('Bea', 'owner')
  expect(person).toMatchObject({ role: 'guest', pending: false, name: 'bea' })
  expectError(await setRole(person.userId, 'owner'), 404, 'NOT_FOUND')
  expect(await me(guest)).toMatchObject({ role: 'guest' })
  const bea = await join(mailed())
  expect(await me(bea)).toMatchObject({ id: person.userId, role: 'owner' })
  expect(
    ok<{ people: unknown[] }>(
      await get(`/api/admin/folders/${folder.id}/access`, owner)
    ).people
  ).toEqual([])

  /** An owner who is demoted takes the invites they sent with them. */
  await invite('Cem', 'owner', bea)
  const fromBea = mailed()
  ok(await setRole(person.userId, 'member'))
  expectErrorCode(await accept(fromBea), 'INVALID_TOKEN')
  expect(await personAt('cem@example.com')).toMatchObject({ invite: null })
  expectError(await get('/api/admin/team', bea), 403, 'FORBIDDEN')
  ok(await get('/api/admin/folders', bea))

  ok(await setRole(person.userId, 'guest'))
  expectError(await get('/api/admin/folders', bea), 403, 'FORBIDDEN')
  expectError(await get(`/api/s/${folder.code}`, bea), 403, 'NO_ACCESS')
  expect((await get('/api/shared-folders', bea)).body.folders).toEqual([])

  /** Withdrawn and expired invites; an account made only for the invite goes with it. */
  const dana = (await invite('Dana', 'member')).person.userId
  ok(await del(`/api/admin/team/${dana}/invite`, owner))
  expectErrorCode(await accept(mailed()), 'INVALID_TOKEN')
  expect(await personAt('dana@example.com')).toBeUndefined()
  await invite('Bea', 'owner')
  await env.DB.prepare('UPDATE team_invites SET expires_at = expires_at - ?')
    .bind(INVITE_TTL_MS)
    .run()
  expectErrorCode(await accept(mailed()), 'INVALID_TOKEN')
  expect(await personAt('bea@example.com')).toMatchObject({
    role: 'guest',
    invite: { role: 'owner', expired: true }
  })
  ok(await post(`/api/admin/team/${person.userId}/invite`, owner, {}))
  const again = await join(mailed())

  /** Both owners act on each other in the same moment, in every combination. */
  const owners = async () =>
    (
      await env.DB.prepare("SELECT id FROM user WHERE role = 'owner'").all<{
        id: string
      }>()
    ).results.map((r) => r.id)

  expect(await owners()).toHaveLength(2)

  const raced = await Promise.all([
    setRole(person.userId, 'guest', owner),
    setRole(ownerId, 'guest', again)
  ])

  expect(raced.filter((r) => r.status === 200)).toHaveLength(1)
  expect(await owners()).toHaveLength(1)

  await env.DB.prepare("UPDATE user SET role = 'owner'").run()

  for (const sql of [
    "UPDATE user SET role = 'member'",
    "DELETE FROM user WHERE role = 'owner'"
  ]) {
    await expect(env.DB.prepare(sql).run()).rejects.toThrow('KLAPPE_LAST_OWNER')
  }

  await env.DB.prepare("UPDATE user SET role = 'member' WHERE id <> ?")
    .bind(ownerId)
    .run()

  const { internalAdapter } = await betterAuth(
    authOptions(env.BETTER_AUTH_SECRET!)
  ).$context

  await expect(
    internalAdapter.updateUser(ownerId, { role: 'member' })
  ).rejects.toThrow()
  await expect(internalAdapter.deleteUser(ownerId)).rejects.toThrow()
  expect(await owners()).toEqual([ownerId])
})

it('without email: links work once, and links to folders never lead into the team', async () => {
  const folder = await newFolder(owner, 'By hand')
  const jan = await invite('Jan', 'member')
  expect(jan).toMatchObject({ delivery: 'link', emailFailed: false })
  const member = await join(jan.path!)
  expect(await me(member)).toMatchObject({ role: 'member' })

  /** Jan opens the account of somebody who is about to become an owner. */
  const kim = await invite('Kim', 'owner')
  const copied = await share(folder, 'kim@example.com', member)

  const unused = await share(
    await newFolder(member, 'Second'),
    'kim@example.com',
    member
  )

  const hijacked = await join(copied.path!)
  expect(await me(hijacked)).toMatchObject({ role: 'guest' })
  const kimCookie = await join(kim.path!)
  expect(await me(kimCookie)).toMatchObject({ role: 'owner' })
  expect(await me(hijacked)).toBeNull()
  expectErrorCode(await accept(unused.path!), 'INVALID_TOKEN')

  /** A link from a team member signs in to a new account only, one from an owner also again. */
  const lea = await share(folder, 'lea@example.com', member)
  await join(lea.path!)
  expect(await share(folder, 'lea@example.com', member)).toMatchObject({
    delivery: 'folder',
    path: folder.sharePath
  })
  expect(
    await me(await join((await share(folder, 'lea@example.com')).path!))
  ).toMatchObject({ role: 'guest' })

  const third = await newFolder(owner, 'Third')
  const max = await share(folder, 'max@example.com', member)
  const other = await share(third, 'max@example.com', member)
  await join(max.path!)
  expect(sessionOf(await accept(other.path!))).toBeUndefined()

  /** Without email, only an owner can let somebody on the team back in. */
  const janId = (await me(member))!.id
  expect(await personAt('jan@example.com')).toMatchObject({ canSendLink: true })

  const back = ok<TeamInviteResultDto>(
    await post(`/api/admin/team/${janId}/invite`, owner, {})
  )

  expect(await me(await join(back.path!))).toMatchObject({
    id: janId,
    role: 'member'
  })
  expect(await me(member)).toMatchObject({ role: 'member' })

  /** Such a link is worth nothing once the role changed. */
  const stale = ok<TeamInviteResultDto>(
    await post(`/api/admin/team/${janId}/invite`, owner, {})
  )

  ok(await setRole(janId, 'guest'))
  expectErrorCode(await accept(stale.path!), 'INVALID_TOKEN')
})

it('without email: links somebody copied for guests end when they leave or lose their role', async () => {
  await env.DB.prepare(
    "UPDATE user SET role = 'guest' WHERE id <> 'owner'"
  ).run()
  const folder = await newFolder(owner, 'Copied')
  const second = await newFolder(owner, 'Copied 2')
  const finn = await join((await invite('Finley', 'owner')).path!)
  const finnId = (await me(finn))!.id
  const nora = await share(folder, 'nora@example.com')
  const guest = await join(nora.path!)

  const demoted = await share(folder, 'nora@example.com', finn)
  expect(demoted.delivery).toBe('link')
  ok(await setRole(finnId, 'member'))
  expectErrorCode(await accept(demoted.path!), 'INVALID_TOKEN')
  ok(await setRole(finnId, 'owner'))

  const used = await share(folder, 'nora@example.com', finn)
  const fresh = await share(second, 'otis@example.com', finn)
  const kept = await share(second, 'nora@example.com')
  ok(await del(`/api/admin/team/${finnId}`, owner))

  for (const { path } of [used, fresh]) {
    const r = await accept(path!)
    expectErrorCode(r, 'INVALID_TOKEN')
    expect(sessionOf(r)).toBeUndefined()
  }

  /** The guests keep their access, and the links of others still work. */
  ok(await get(`/api/s/${folder.code}`, guest))
  expect(await me(await join(kept.path!))).toMatchObject({ role: 'guest' })
  const again = await share(second, 'otis@example.com')
  expect(await me(await join(again.path!))).toMatchObject({ role: 'guest' })
})

/** Last: it uses up the OWNER_PASSWORD the others sign in with. */
it('the first owner leaves: neither OWNER_PASSWORD nor OWNER_EMAIL brings them back', async () => {
  setUpEmail()
  await env.DB.prepare(
    "UPDATE user SET role = 'guest' WHERE id <> 'owner'"
  ).run()
  const folder = await newFolder(owner, 'First')
  await invite('Finn', 'owner')
  const finn = await join(mailed())
  const finnId = (await me(finn))!.id

  const signIn = (password: string) =>
    call('/api/auth/sign-in/owner-password', {
      method: 'POST',
      ip: nextIp(),
      json: { password }
    })

  /** A demotion that fails keeps the password. */
  ok(await setRole(finnId, 'member'))
  expectError(await setRole('owner', 'guest'), 409, 'LAST_OWNER')
  ok(await signIn(PASSWORD))
  ok(await setRole(finnId, 'owner'))

  env.OWNER_EMAIL = 'mara@example.com'
  await login()
  ok(await setRole('owner', 'member', finn))
  expect(await me(owner)).toMatchObject({ id: 'owner', role: 'member' })
  expect(await signIn(PASSWORD)).toMatchObject({
    status: 403,
    body: { code: 'OWNER_PASSWORD_RETIRED' }
  })
  expect((await signIn('wrong password')).status).toBe(401)

  env.OWNER_EMAIL = 'new@example.com'
  await call('/api/auth/sign-in/magic-link', {
    method: 'POST',
    ip: nextIp(),
    json: { email: 'new@example.com' }
  })
  expect(await personAt('mara@example.com', finn)).toMatchObject({
    role: 'member'
  })

  ok(await del('/api/admin/team/owner', finn))
  expect(await me(owner)).toBeNull()
  expectErrorCode(await signIn(PASSWORD), 'OWNER_PASSWORD_RETIRED')
  expect((await team(finn)).filter((p) => p.role === 'owner')).toMatchObject([
    { userId: finnId, you: true }
  ])
  expect((await view(folder.code, finn)).viewer.kind).toBe('team')

  /** Whoever can open the Cloudflare account still gets in. */
  env.OWNER_PASSWORD = 'a new owner password'
  const recovered = await signIn('a new owner password')
  ok(recovered)
  expect(await me(sessionOf(recovered)!)).toMatchObject({ id: finnId })
  expect((await signIn(PASSWORD)).status).toBe(401)

  /** It is Finn's now and ends with his role, so that it never opens the account of the next owner. */
  await invite('Gus', 'owner', finn)
  const gus = await join(mailed())
  const gusId = (await me(gus))!.id
  expect(
    (await team(gus)).filter((p) => p.ownerPassword).map((p) => p.userId)
  ).toEqual([finnId])
  ok(await setRole(gusId, 'member', finn))
  ok(await signIn('a new owner password'))
  ok(await setRole(gusId, 'owner', finn))
  ok(await del(`/api/admin/team/${finnId}`, gus))
  expect(await me(finn)).toBeNull()
  expectErrorCode(
    await signIn('a new owner password'),
    'OWNER_PASSWORD_RETIRED'
  )
  env.OWNER_PASSWORD = 'and another one'
  expect(await me(sessionOf(await signIn('and another one'))!)).toMatchObject({
    id: gusId
  })
})
