/**
 * Emails about new files: who hears of which upload and under which name, one email per batch, failures and
 * retries, everything that stops an email, and unsubscribing without signing in.
 */
import {
  createExecutionContext,
  createScheduledController,
  env,
  waitOnExecutionContext
} from 'cloudflare:test'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type {
  FolderSummaryDto,
  InviteResultDto,
  TeamInviteResultDto
} from '../../src/shared/api'
import { MiB } from '../../src/shared/constants'
import type { Env } from '../../src/worker/env'
import { NOTIFICATIONS_CRON } from '../../src/worker/lib/notifications'
import { unsubscribeToken } from '../../src/worker/lib/unsubscribe'
import {
  BASE,
  bytes,
  call,
  expectError,
  init,
  login,
  putPart,
  settle,
  upload
} from './client'

interface Mail {
  to: string
  from: { email: string; name: string }
  subject: string
  text: string
  html: string
  headers: Record<string, string>
}

const MINUTE = 60_000
const original = { ...env }
const sent: Mail[] = []
let refuse: (to: string) => string | null = () => null
let owner = ''
let ips = 0

beforeEach(async () => {
  sent.length = 0
  refuse = () => null
  vi.spyOn(console, 'log').mockImplementation(() => {})
  env.EMAIL_FROM = 'klappe@example.com'
  env.OWNER_EMAIL = 'mara@example.com'
  env.EMAIL = {
    send: async (message: unknown) => {
      const mail = message as Mail
      const code = refuse(mail.to)

      if (code) {
        throw Object.assign(new Error(code), { code })
      }

      sent.push(mail)

      return { messageId: '1' }
    }
  }
  owner = await login()
  await call('/api/auth/update-user', {
    method: 'POST',
    cookie: owner,
    json: { name: 'Mara Vogel' }
  })
  await call('/api/admin/settings', {
    method: 'PUT',
    cookie: owner,
    json: { displayName: 'Jade Films', features: { notifications: true } }
  })
})

afterEach(() => {
  env.EMAIL_FROM = original.EMAIL_FROM
  env.OWNER_EMAIL = original.OWNER_EMAIL
  env.EMAIL = original.EMAIL
  vi.restoreAllMocks()
})

/** The cron, `minutes` from now. Returns the emails it sent. */
async function cron(minutes = 6): Promise<Mail[]> {
  const before = sent.length
  const ctx = createExecutionContext()

  const worker = (await import('../../src/worker/index'))
    .default as ExportedHandler<Env>

  await worker.scheduled!(
    createScheduledController({
      scheduledTime: Date.now() + minutes * MINUTE,
      cron: NOTIFICATIONS_CRON
    }),
    env,
    ctx
  )
  await waitOnExecutionContext(ctx)

  return sent.slice(before)
}

const to = (mails: Mail[]) => mails.map((m) => m.to).sort()

async function newFolder(name: string, anyoneWithLink = false) {
  return (
    await call('/api/admin/folders', {
      method: 'POST',
      cookie: owner,
      json: { name, anyoneWithLink }
    })
  ).body as FolderSummaryDto
}

/** Invites somebody and signs them in. */
async function join(folder: FolderSummaryDto, name: string, locale = 'en') {
  const r = await call(`/api/admin/folders/${folder.id}/access`, {
    method: 'POST',
    cookie: owner,
    json: {
      email: `${name.toLowerCase()}@example.com`,
      name,
      role: 'upload',
      locale
    }
  })

  const { person } = r.body as InviteResultDto

  return { id: person.userId, cookie: await acceptMailed() }
}

/** Invites somebody to the team and signs them in. */
async function joinTeam(name: string) {
  const r = await call('/api/admin/team', {
    method: 'POST',
    cookie: owner,
    json: { email: `${name.toLowerCase()}@example.com`, name, role: 'member' }
  })

  const { person } = r.body as TeamInviteResultDto

  return { id: person.userId, cookie: await acceptMailed() }
}

/** Accepts the invite that was emailed last. Returns the session cookie. */
async function acceptMailed(): Promise<string> {
  const token = new URLSearchParams(
    new URL(/https:\S+/.exec(sent.at(-1)!.text)![0]).hash.slice(1)
  ).get('token')

  const accepted = await call('/api/auth/accept-invite', {
    method: 'POST',
    ip: `192.0.2.${++ips}`,
    json: { token }
  })

  return accepted.headers
    .getSetCookie()
    .find((c) => c.includes('session_token='))!
    .split(';')[0]!
}

const prefs = (cookie: string, code?: string) =>
  call(code ? `/api/s/${code}/notifications` : '/api/notifications', { cookie })

const setPref = (cookie: string, enabled: boolean | null, code?: string) =>
  call(code ? `/api/s/${code}/notifications` : '/api/notifications', {
    method: 'PUT',
    cookie,
    json: { enabled }
  })

const rows = async (table: string) =>
  (await env.DB.prepare(`SELECT * FROM ${table}`).all()).results

it('both sides hear of new files once, under the names they may know', async () => {
  const spot = await newFolder('Spot <b>& Co</b>')
  const anna = await join(spot, 'Anna')
  const ben = await join(spot, 'Ben', 'de')

  const tim = await joinTeam('Tim')
  expect((await prefs(tim.cookie)).body.enabled).toBe(false)
  expect((await prefs(owner)).body).toEqual({
    unavailable: null,
    enabled: true
  })

  const first = await upload(
    spot.code,
    '0 <i>.mov',
    bytes(900),
    undefined,
    anna.cookie
  )

  for (let i = 1; i <= 22; i++) {
    await upload(
      spot.code,
      `takes/${String(i).padStart(2, '0')}.mov`,
      bytes(100, i),
      undefined,
      anna.cookie
    )
  }

  await upload(spot.code, 'deleted.mov', bytes(5), undefined, anna.cookie)

  const gone = (await call(`/api/s/${spot.code}`, { cookie: owner })).body.files
    .filter((f: { path: string }) => f.path === 'deleted.mov')
    .map((f: { id: string }) => f.id)

  await call(`/api/s/${spot.code}/files/delete`, {
    method: 'POST',
    cookie: anna.cookie,
    json: { ids: gone }
  })
  expect(await rows('notification_batches')).toHaveLength(1)

  /** An upload that still runs holds the email back. */
  const big = bytes(17 * MiB, 3)

  const running = (await init(spot.code, 'big.mov', big.length, 1, anna.cookie))
    .body.upload

  await putPart(spot.code, running, big, 1, { cookie: anna.cookie })
  expect(await cron(1)).toEqual([])
  expect(await cron(6)).toEqual([])
  await call(`/api/s/${spot.code}/uploads/${running.id}`, {
    method: 'DELETE',
    cookie: anna.cookie
  })
  await settle()
  expect(
    (
      await call(`/api/s/${spot.code}/dirs/move`, {
        method: 'POST',
        cookie: owner,
        json: { from: 'takes', to: 'Day 1' }
      })
    ).status
  ).toBe(204)

  const [mails, parallel] = await Promise.all([cron(), cron()])
  const both = [...mails, ...parallel.filter((m) => !mails.includes(m))]
  expect(to(both)).toEqual(['ben@example.com', 'mara@example.com'])
  expect(await cron(60)).toEqual([])
  expect(await rows('notification_batches')).toEqual([])

  const forMara = both.find((m) => m.to === 'mara@example.com')!
  expect(forMara.subject).toBe('Spot <b>& Co</b>: Anna uploaded 23 files')
  expect(forMara.text).toContain(`${BASE}${spot.sharePath}\n`)
  expect(forMara.text).toContain('Total size: 3.1 kB')
  expect(forMara.text).toContain('- Day 1/19.mov\n- and 3 more')
  expect(forMara.text).not.toMatch(/takes|deleted|Day 1\/20/)
  expect(forMara.html).toContain('Spot &lt;b&gt;&amp; Co&lt;/b&gt;')
  expect(forMara.html).not.toMatch(/<i>|<b>/)
  expect(forMara.from).toEqual({
    email: 'klappe@example.com',
    name: 'Jade Films'
  })

  const forBen = both.find((m) => m.to === 'ben@example.com')!
  expect(forBen.subject).toBe(
    'Spot <b>& Co</b>: Anna hat 23 Dateien hochgeladen'
  )
  expect(forBen.text).toContain('und 3 weitere')

  /** A colleague switches it on. Guests never learn who on the team it was. */
  await setPref(tim.cookie, true)
  await upload(spot.code, 'cut.mov', bytes(10), undefined, owner)
  const fromTeam = await cron()
  expect(to(fromTeam)).toEqual([
    'anna@example.com',
    'ben@example.com',
    'tim@example.com'
  ])

  for (const mail of fromTeam) {
    if (mail.to === 'tim@example.com') {
      expect(mail.subject).toContain('Mara Vogel uploaded 1 file')
      continue
    }

    expect(JSON.stringify(mail)).not.toMatch(/mara|vogel|"owner"|tim/i)
  }

  expect(fromTeam.find((m) => m.to.startsWith('anna'))!.subject).toContain(
    'Jade Films sent 1 file'
  )

  /** Sending the same file again is no news. */
  expect(
    (await upload(spot.code, '0 <i>.mov', bytes(900), undefined, anna.cookie))
      .file.id
  ).toBe(first.file.id)
  expect(await cron()).toEqual([])
  await setPref(tim.cookie, false, spot.code)

  /** Removing people takes their settings and the emails about their uploads with it, and nothing else. */
  const remove = (id: string) =>
    call(`/api/admin/team/${id}`, { method: 'DELETE', cookie: owner })

  await upload(spot.code, 'tim.mov', bytes(11), undefined, tim.cookie)
  await upload(spot.code, 'ben.mov', bytes(12), undefined, ben.cookie)
  expect(await rows('notification_batches')).toHaveLength(2)
  expect((await remove(tim.id)).status).toBe(204)
  expect((await remove(anna.id)).status).toBe(204)
  expect(
    (await rows('notification_prefs')).filter((p) => p.user_id === tim.id)
  ).toEqual([])
  const afterRemoval = await cron()
  expect(to(afterRemoval)).toEqual(['mara@example.com'])
  expect(afterRemoval[0]!.text).toContain('- ben.mov\n')
  expect(afterRemoval[0]!.text).not.toContain('tim.mov')

  /** Someone with the link: only the team hears of it, and the typed name is marked. */
  const open = await newFolder('Open', true)
  await join(open, 'Cleo')

  const started = await call(`/api/s/${open.code}/uploads`, {
    method: 'POST',
    json: {
      clientPath: 'x.txt',
      size: 3,
      lastModified: 1,
      uploaderName: 'Jade <b>Films</b>'
    }
  })

  await putPart(open.code, started.body.upload, bytes(3), 1)
  const fromLink = await cron()
  expect(to(fromLink)).toEqual(['mara@example.com'])
  expect(fromLink[0]!.subject).toBe(
    'Open: Someone with the link uploaded 1 file'
  )
  expect(fromLink[0]!.text).toContain(
    'They typed in the name “Jade <b>Films</b>”. It is not verified.'
  )
  expect(fromLink[0]!.html).not.toContain('<b>')
  expectError(await prefs('', open.code), 403, 'FORBIDDEN')
})

it('a failed email is tried again alone, and nothing is sent once it is no longer wanted', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const folder = await newFolder('Retry')
  const dora = await join(folder, 'Dora')
  const emil = await join(folder, 'Emil')
  const finn = await join(folder, 'Finn')
  const cut = () => upload(folder.code, 'cut.mov', bytes(10), ++ips, owner)

  await cut()
  refuse = (address) =>
    address.startsWith('emil')
      ? 'E_INTERNAL_SERVER_ERROR'
      : address.startsWith('finn')
        ? 'E_RECIPIENT_PLAN_RESTRICTED'
        : null
  expect(to(await cron())).toEqual(['dora@example.com'])

  /** Files that arrive meanwhile start a batch of their own. */
  await upload(folder.code, 'second.mov', bytes(20), 1, owner)
  refuse = () => null
  expect(await cron(7)).toHaveLength(3)
  const again = await cron(12)
  expect(to(again)).toEqual(['emil@example.com'])
  expect(again[0]!.text).not.toContain('second.mov')
  expect(await rows('notification_batches')).toEqual([])

  /** A run that dies after claiming the batch loses nothing. */
  await cut()
  const { DB } = env
  let fail = true
  env.DB = new Proxy(DB, {
    get(target, key) {
      if (key === 'batch' && fail) {
        fail = false

        return () => Promise.reject(new Error('D1 is gone'))
      }

      const value = Reflect.get(target, key) as unknown

      return typeof value === 'function' ? value.bind(target) : value
    }
  })
  expect(await cron()).toEqual([])
  env.DB = DB
  expect(await cron(7)).toEqual([])
  expect(await cron(12)).toHaveLength(3)

  /** The account's setting, and a folder's own setting that wins over it. */
  expect((await setPref(dora.cookie, false)).body.enabled).toBe(false)
  await setPref(dora.cookie, false)
  await setPref(emil.cookie, false, folder.code)
  expect((await prefs(emil.cookie, folder.code)).body).toEqual({
    unavailable: null,
    enabled: true,
    folder: false
  })
  expect(
    (await rows('notification_prefs')).filter((p) => p.user_id === dora.id)
  ).toHaveLength(1)
  await cut()
  expect(to(await cron())).toEqual(['finn@example.com'])
  await setPref(dora.cookie, true, folder.code)
  await setPref(emil.cookie, null, folder.code)
  await cut()

  /** Finn's access ends between the upload and the email. */
  await call(`/api/admin/folders/${folder.id}/access/${finn.id}`, {
    method: 'DELETE',
    cookie: owner
  })

  const unsubscribeFrom = await cron()
  expect(to(unsubscribeFrom)).toEqual(['dora@example.com', 'emil@example.com'])
  expectError(await prefs(finn.cookie, folder.code), 403, 'NO_ACCESS')

  /** One click, from the mail provider: no cookie, any origin, a form as the body. */
  const mail = unsubscribeFrom.find((m) => m.to === 'dora@example.com')!
  expect(mail.headers['List-Unsubscribe-Post']).toBe(
    'List-Unsubscribe=One-Click'
  )
  const oneClick = /^<(https:[^>]+)>$/.exec(mail.headers['List-Unsubscribe']!)!
  const url = new URL(oneClick[1]!)
  const token = url.searchParams.get('token')!
  expect(mail.text).toContain(`${BASE}/unsubscribe#token=${token}`)

  const post = (t: string, origin = 'https://mail.example') =>
    call(`/api/unsubscribe?token=${encodeURIComponent(t)}`, {
      method: 'POST',
      headers: {
        origin,
        'content-type': 'application/x-www-form-urlencoded'
      },
      body: 'List-Unsubscribe=One-Click'
    })

  const opened = await call(url.pathname + url.search, { redirect: 'manual' })
  expect(opened.status).toBe(302)
  expect(opened.headers.get('location')).toBe(`/unsubscribe#token=${token}`)
  expect((await prefs(dora.cookie, folder.code)).body.folder).toBe(true)

  const secret = env.BETTER_AUTH_SECRET!
  const [user, , signature] = token.split('.')

  for (const forged of [
    '',
    'x',
    `${emil.id}.${folder.id}.${signature}`,
    `${user}.${folder.id}.`,
    unsubscribeToken(`${secret}x`, { userId: user!, folderId: folder.id })
  ]) {
    expectError(await post(forged), 400, 'INVALID_TOKEN')
  }

  expect((await post(token)).status).toBe(200)
  expect((await post(token)).status).toBe(200)
  expect((await prefs(dora.cookie, folder.code)).body.folder).toBe(false)
  expect((await prefs(emil.cookie, folder.code)).body.folder).toBe(null)
  expectError(
    await call('/api/notifications', {
      method: 'PUT',
      headers: { cookie: dora.cookie, origin: 'https://mail.example' },
      json: { enabled: true }
    }),
    403,
    'FORBIDDEN_ORIGIN'
  )
  expectError(await prefs(''), 401, 'UNAUTHORIZED')

  /** Expired folder, feature off, no email: uploads work, nothing is sent, now or later. */
  await cut()
  await env.DB.prepare('UPDATE folders SET expires_at = ? WHERE id = ?')
    .bind(Date.now() + MINUTE, folder.id)
    .run()
  expect(await cron()).toEqual([])
  expect(await rows('notification_batches')).toEqual([])
  await env.DB.prepare('UPDATE folders SET expires_at = NULL').run()

  const feature = (on: boolean) =>
    call('/api/admin/settings', {
      method: 'PUT',
      cookie: owner,
      json: { features: { notifications: on } }
    })

  await cut()
  await feature(false)
  expect((await prefs(owner)).body.unavailable).toBe('SWITCHED_OFF')
  expect(await cron()).toEqual([])
  await cut()
  await feature(true)
  expect(await cron()).toEqual([])
  env.EMAIL = undefined
  await cut()
  expect(await rows('notification_batches')).toEqual([])
  expect((await prefs(emil.cookie, folder.code)).body.unavailable).toBe(
    'NO_EMAIL'
  )
  env.EMAIL = original.EMAIL

  /** The settings go with the folder, and old links stay harmless. */
  await call(`/api/admin/folders/${folder.id}`, {
    method: 'DELETE',
    cookie: owner
  })
  expect(
    (await rows('notification_prefs')).filter((p) => p.folder_id === folder.id)
  ).toEqual([])
  expect((await post(token)).status).toBe(200)
})
