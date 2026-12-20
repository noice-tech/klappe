/**
 * Accounts on a fresh instance with email: first sign-in by link, password, sessions, features, and what
 * a guest or a stranger cannot do. Then the same Worker without BETTER_AUTH_SECRET.
 */
import {
  SELF,
  createExecutionContext,
  env,
  waitOnExecutionContext
} from 'cloudflare:test'
import { testUtils } from 'better-auth/plugins'
import { betterAuth } from 'better-auth/minimal'
import { afterEach, expect, it, vi } from 'vitest'
import { hashPassword, verifyPassword } from '../../src/worker/lib/password'
import { authOptions } from '../../src/worker/lib/auth'
import {
  BASE,
  bytes,
  bytesOf,
  call,
  expectError,
  login,
  PASSWORD,
  upload,
  type Call
} from './client'

const OWNER = 'mara@example.com'
const original = { ...env }
const sent: { to: string; text: string; subject: string; html: string }[] = []

function setUpEmail() {
  sent.length = 0
  env.OWNER_EMAIL = OWNER
  env.EMAIL_FROM = 'klappe@example.com'
  env.EMAIL = {
    send: async (message: unknown) => {
      sent.push(message as (typeof sent)[number])

      return { messageId: '1' }
    }
  }
}

afterEach(() => {
  env.OWNER_EMAIL = original.OWNER_EMAIL
  env.EMAIL_FROM = original.EMAIL_FROM
  env.EMAIL = original.EMAIL
})

const post = (path: string, json: unknown, cookie?: string, ip?: string) =>
  call(`/api/auth${path}`, { method: 'POST', json, cookie, ip })

const cookieOf = (r: Call) => r.headers.get('set-cookie')!.split(';')[0]!

const users = async () =>
  (await env.DB.prepare('SELECT id, email, role FROM user ORDER BY id').all())
    .results

const setFeatures = (cookie: string, features: Record<string, boolean>) =>
  call('/api/admin/settings', { method: 'PUT', cookie, json: { features } })

async function requestLink(email: string, ip: string, body = {}) {
  const r = await post('/sign-in/magic-link', { email, ...body }, undefined, ip)
  expect(r).toMatchObject({ status: 200, body: { status: true } })

  return r
}

const lastLink = () => new URL(/https:\S+/.exec(sent.at(-1)!.text)![0])

const tokenOf = (link: URL) =>
  new URLSearchParams(link.hash.slice(1)).get('token')!

it('accounts: sign in by link, set a password, end sessions, refuse everything else', async () => {
  setUpEmail()
  expect(await users()).toEqual([])
  expect((await call('/api/sign-in-methods')).body).toEqual({
    passwordSignIn: false,
    magicLink: true
  })

  const known = await Promise.all([
    requestLink(OWNER, '203.0.113.1', { callbackURL: '/admin' }),
    requestLink('Mara@example.com', '203.0.113.2', {
      metadata: { locale: 'de' }
    })
  ])

  await vi.waitFor(() => expect(sent).toHaveLength(2))
  expect(await users()).toEqual([{ id: 'owner', email: OWNER, role: 'owner' }])
  expect(sent.map((m) => m.to)).toEqual([OWNER, OWNER])
  expect(sent.map((m) => m.subject).sort()).toEqual([
    'Ihr Anmeldelink für Klappe',
    'Your sign-in link for Klappe'
  ])

  const unknown = await requestLink('nobody@example.com', '203.0.113.3')
  expect(unknown.body).toEqual(known[0]!.body)
  expect([...unknown.headers.keys()].sort()).toEqual(
    [...known[0]!.headers.keys()].sort()
  )

  await requestLink(OWNER, '203.0.113.4', { callbackURL: '/admin' })
  await vi.waitFor(() => expect(sent).toHaveLength(3))
  const link = lastLink()
  expect(link.origin + link.pathname + link.search).toBe(
    `${BASE}/sign-in/link?next=%2Fadmin`
  )
  const token = tokenOf(link)

  expect(
    JSON.stringify(
      (await env.DB.prepare('SELECT * FROM verification').all()).results
    )
  ).not.toContain(token)
  expect(
    (
      await post('/sign-in/magic-link', {
        email: OWNER,
        callbackURL: 'https://evil.example/'
      })
    ).status
  ).toBe(403)

  for (const method of ['GET', 'HEAD']) {
    expect(
      (await call(`/api/auth/magic-link/verify?token=${token}`, { method }))
        .status
    ).toBe(404)
  }

  expectError(
    await call('/api/auth/magic-link/verify', {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
      json: { token }
    }),
    403,
    'FORBIDDEN_ORIGIN'
  )

  const verified = await post('/magic-link/verify', { token })
  expect(verified.status).toBe(200)
  const setCookie = verified.headers.get('set-cookie')!
  expect(setCookie).toMatch(/^__Secure-klappe\.session_token=/)
  expect(setCookie).toMatch(/Max-Age=31536000/)
  expect(setCookie).toMatch(/HttpOnly/)
  expect(setCookie).toMatch(/Secure/)
  expect(setCookie).toMatch(/SameSite=Strict/i)
  const owner = cookieOf(verified)
  expectError(await post('/magic-link/verify', { token }), 400, 'INVALID_TOKEN')

  const newPassword = 'correct horse battery'
  expectError(
    await post('/set-password', { newPassword }, owner),
    403,
    'FEATURE_DISABLED'
  )
  expectError(
    await post('/sign-in/email', { email: OWNER, password: newPassword }),
    403,
    'FEATURE_DISABLED'
  )

  const on = await setFeatures(owner, { passwordSignIn: true })
  expect(on.body.features).toEqual([
    {
      id: 'anyoneWithLink',
      enabled: true,
      requires: [],
      unavailableReason: null
    },
    {
      id: 'passwordSignIn',
      enabled: true,
      requires: ['workersPaid'],
      unavailableReason: null
    },
    {
      id: 'magicLink',
      enabled: true,
      requires: ['emailBinding'],
      unavailableReason: null
    },
    {
      id: 'notifications',
      enabled: true,
      requires: ['emailBinding'],
      unavailableReason: null
    }
  ])
  expectError(
    await setFeatures(owner, { somethingElse: true }),
    400,
    'BAD_REQUEST'
  )

  expect((await post('/set-password', { newPassword })).status).toBe(401)
  expect((await post('/set-password', { newPassword }, owner)).status).toBe(200)
  expect(
    await post('/set-password', { newPassword: 'another one!' }, owner)
  ).toMatchObject({ status: 400, body: { code: 'PASSWORD_ALREADY_SET' } })

  const byPassword = await post('/sign-in/email', {
    email: OWNER,
    password: newPassword
  })

  expect(byPassword.status).toBe(200)

  const accounts = await call('/api/auth/list-accounts', { cookie: owner })
  expect(accounts.body).toMatchObject([{ providerId: 'credential' }])
  expect(accounts.body[0]).not.toHaveProperty('password')
  expect((await call('/api/auth/list-accounts')).status).toBe(401)

  const wrong = await Promise.all(
    [OWNER, 'nobody@example.com'].map((email) =>
      post('/sign-in/email', { email, password: 'wrong password' })
    )
  )

  expect(wrong[0]!.status).toBe(401)
  expect(wrong[0]!.body).toEqual(wrong[1]!.body)

  await post('/update-user', { name: '  Mara ' }, owner)
  expect((await call('/api/session', { cookie: owner })).body.user).toEqual({
    id: 'owner',
    name: 'Mara',
    email: OWNER,
    role: 'owner'
  })

  await env.DB.prepare('UPDATE session SET expires_at = ?, created_at = ?')
    .bind(Date.now() + 30 * 86_400_000, Date.now() - 335 * 86_400_000)
    .run()
  expect(
    (await call('/api/admin/settings', { cookie: owner })).headers.get(
      'set-cookie'
    )
  ).toBeNull()
  expect(
    (await call('/api/session', { cookie: owner })).headers.get('set-cookie')
  ).toMatch(/Max-Age=31536000/)
  expect(
    (await call('/api/auth/list-sessions', { cookie: owner })).body
  ).toHaveLength(2)

  const burst: string[] = []

  for (let i = 0; i < 12; i++) {
    const r = await post(
      '/magic-link/verify',
      { token: `guess-${i}` },
      undefined,
      '192.0.2.9'
    )

    burst.push(r.body.error.code)
  }

  expect(burst.slice(0, 10).every((c) => c === 'INVALID_TOKEN')).toBe(true)
  expect(burst.at(-1)).toBe('RATE_LIMITED')

  await setFeatures(owner, { magicLink: false })
  expectError(
    await post('/sign-in/magic-link', { email: OWNER }),
    403,
    'FEATURE_DISABLED'
  )

  /** Somebody else knows the password and is signed in: the owner password locks them out. */
  const replace = (ownerPassword: string, next: string, cookie?: string) =>
    post('/replace-password', { ownerPassword, newPassword: next }, cookie)

  const replaced = 'a password only I know'
  expect((await replace(PASSWORD, replaced)).status).toBe(401)
  expect(await replace('wrong', replaced, owner)).toMatchObject({
    status: 401,
    body: { code: 'INVALID_PASSWORD' }
  })
  expect(await replace(PASSWORD, 'short', owner)).toMatchObject({
    status: 400,
    body: { code: 'PASSWORD_TOO_SHORT' }
  })
  const recovered = await replace(PASSWORD, replaced, owner)
  expect(recovered.status).toBe(200)

  for (const cookie of [owner, cookieOf(byPassword)]) {
    expect((await call('/api/session', { cookie })).body.user).toBeNull()
  }

  const signIn = (password: string) =>
    post('/sign-in/email', { email: OWNER, password }, undefined, '192.0.2.10')

  expect((await signIn(newPassword)).status).toBe(401)
  const again = await signIn(replaced)
  expect(again.status).toBe(200)

  const current = cookieOf(recovered)
  expect((await post('/revoke-sessions', {}, current)).status).toBe(200)

  for (const cookie of [current, cookieOf(again)]) {
    expect((await call('/api/session', { cookie })).body.user).toBeNull()
    expectError(
      await call('/api/admin/folders', { cookie }),
      401,
      'UNAUTHORIZED'
    )
  }

  expect(sent.every((m) => m.to === OWNER)).toBe(true)
  expect(sent).toHaveLength(3)
})

it('accounts: a guest gains nothing, and unlisted endpoints do not exist', async () => {
  const ownerCookie = await login()

  const folder = (
    await call('/api/admin/folders', {
      method: 'POST',
      cookie: ownerCookie,
      json: { name: 'Spot' }
    })
  ).body

  const auth = betterAuth({
    ...authOptions(env.BETTER_AUTH_SECRET!),
    plugins: [...authOptions(env.BETTER_AUTH_SECRET!).plugins, testUtils()]
  })

  const { test } = await auth.$context

  const savedGuest = test.createUser({
    email: 'anna@example.com',
    name: 'Anna'
  })

  await test.saveUser(savedGuest)
  const guest = await test.login({ userId: savedGuest.id })
  const cookie = guest.headers.get('cookie')!

  expect((await call('/api/session', { cookie })).body.user).toEqual({
    id: savedGuest.id,
    name: 'Anna',
    email: 'anna@example.com',
    role: 'guest'
  })
  expectError(await call('/api/admin/folders', { cookie }), 403, 'FORBIDDEN')
  expectError(await call('/api/admin/settings', { cookie }), 403, 'FORBIDDEN')

  for (const [method, path] of [
    ['POST', '/sign-up/email'],
    ['POST', '/change-email'],
    ['POST', '/delete-user'],
    ['POST', '/link-social'],
    ['POST', '/sign-in/social'],
    ['POST', '/request-password-reset'],
    ['POST', '/reset-password'],
    ['POST', '/update-session'],
    ['POST', '/admin/set-role'],
    ['POST', '/admin/create-user'],
    ['POST', '/admin/update-user'],
    ['POST', '/admin/impersonate-user'],
    ['POST', '/admin/set-user-password'],
    ['GET', '/admin/list-users'],
    ['POST', '//admin/set-role'],
    ['POST', '/sign-in/../admin/set-role'],
    ['POST', '/%61dmin/set-role']
  ] as const) {
    expectError(
      await call(`/api/auth${path}`, {
        method,
        cookie: ownerCookie,
        ...(method === 'POST' && { json: { userId: savedGuest.id } })
      }),
      404,
      'NOT_FOUND'
    )
  }

  for (const body of [
    { role: 'owner' },
    { name: 'Anna', role: 'owner' },
    { name: 'Anna', email: OWNER },
    { name: 'Anna', emailVerified: false },
    { name: ' ' }
  ]) {
    expect((await post('/update-user', body, cookie)).status).toBe(400)
  }

  await setFeatures(ownerCookie, { passwordSignIn: true })
  expect(
    await post(
      '/replace-password',
      { ownerPassword: PASSWORD, newPassword: 'another one!' },
      cookie
    )
  ).toMatchObject({ status: 403, body: { code: 'FORBIDDEN' } })

  const asGuest = { headers: guest.headers }
  await expect(
    auth.api.setRole({
      ...asGuest,
      body: { userId: savedGuest.id, role: 'owner' }
    })
  ).rejects.toMatchObject({ statusCode: 403 })
  await expect(
    auth.api.createUser({
      body: { email: 'x@example.com', name: 'X', role: 'owner' }
    })
  ).rejects.toMatchObject({ statusCode: 403 })

  const { internalAdapter } = await auth.$context
  await expect(
    internalAdapter.updateUser(savedGuest.id, { role: 'owner' })
  ).rejects.toMatchObject({ statusCode: 403 })

  await auth.api.setRole({
    headers: new Headers({ cookie: ownerCookie }),
    body: { userId: savedGuest.id, role: 'member' }
  })
  expect((await call('/api/admin/folders', { cookie })).status).toBe(200)
  expectError(await call('/api/admin/settings', { cookie }), 403, 'FORBIDDEN')
  expect(
    (await call(`/api/s/${folder.code}`, { cookie })).body.viewer.kind
  ).toBe('team')

  const plain = await SELF.fetch(
    'http://klappe.test/api/auth/sign-in/owner-password?a=1',
    {
      method: 'POST',
      redirect: 'manual',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ password: PASSWORD })
    }
  )

  expect(plain.status).toBe(308)
  expect(plain.headers.get('set-cookie')).toBeNull()
  expect(plain.headers.get('location')).toBe(
    `${BASE}/api/auth/sign-in/owner-password?a=1`
  )

  const huge = await call('/api/auth/sign-in/owner-password', {
    method: 'POST',
    headers: { 'content-type': 'text/plain' },
    body: 'x'.repeat(70 * 1024)
  })

  expectError(huge, 413, 'PAYLOAD_TOO_LARGE')
  expect(huge.headers.get('cache-control')).toBe('no-store')

  const listed = await call('/api/auth/get-session', { cookie })
  expect(listed.headers.get('cache-control')).toContain('no-store')
  expect(listed.headers.get('x-frame-options')).toBe('DENY')

  const hash = await hashPassword('pässwort')
  expect(hash).toMatch(/^[0-9a-f]{32}:[0-9a-f]{128}$/)
  expect(await verifyPassword({ hash, password: 'pässwort' })).toBe(true)
  expect(await verifyPassword({ hash, password: 'passwort' })).toBe(false)
})

it('accounts: without email or a secret, links keep working and sign-in explains itself', async () => {
  const cookie = await login()

  const folder = (
    await call('/api/admin/folders', {
      method: 'POST',
      cookie,
      json: { name: 'Links', anyoneWithLink: true }
    })
  ).body

  expect((await call('/api/sign-in-methods')).body.magicLink).toBe(false)
  expect(
    (await setFeatures(cookie, { magicLink: true })).body.features[2]
  ).toMatchObject({ enabled: true, unavailableReason: 'EMAIL_FROM_MISSING' })
  expectError(
    await post('/sign-in/magic-link', { email: OWNER }),
    403,
    'FEATURE_DISABLED'
  )

  const secret = env.BETTER_AUTH_SECRET

  for (const value of [undefined, 'too-short']) {
    env.BETTER_AUTH_SECRET = value
    vi.resetModules()

    try {
      const worker = (await import('../../src/worker')).default

      const fetch = async (path: string, init: RequestInit = {}) => {
        const ctx = createExecutionContext()

        const res = await worker.fetch(
          new Request(BASE + path, {
            ...init,
            headers: { cookie, ...init.headers }
          }),
          env,
          ctx
        )

        await waitOnExecutionContext(ctx)

        return res
      }

      expect(await (await fetch('/api/session')).json()).toEqual({
        user: null,
        authConfigured: false,
        ownerPasswordSet: true
      })

      for (const [path, init] of [
        ['/api/admin/folders', {}],
        [
          '/api/auth/sign-in/owner-password',
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ password: 'test-owner-password' })
          }
        ]
      ] as const) {
        const res = await fetch(path, init)
        expect(res.status).toBe(503)
        expect(await res.json()).toMatchObject({
          error: { code: 'AUTH_NOT_CONFIGURED' }
        })
      }

      const view = await fetch(`/api/s/${folder.code}`)
      expect(view.status).toBe(200)
      expect(await view.json()).toMatchObject({ viewer: { kind: 'link' } })
    } finally {
      env.BETTER_AUTH_SECRET = secret
      vi.resetModules()
    }
  }

  const { file } = await upload(folder.code, 'a.mov', bytes(500))
  expect((await bytesOf(file.downloadUrl)).bytes).toEqual(bytes(500))
})

it('accounts: a visitor without a session cookie costs no queries for sign-in', async () => {
  const cookie = await login()

  const folder = (
    await call('/api/admin/folders', {
      method: 'POST',
      cookie,
      json: { name: 'Quiet', anyoneWithLink: true }
    })
  ).body

  const worker = (await import('../../src/worker')).default
  const queries: string[] = []

  const DB = new Proxy(env.DB, {
    get(target, prop) {
      const value = Reflect.get(target, prop)

      return typeof value !== 'function'
        ? value
        : (...args: unknown[]) => {
            if (prop === 'prepare') {
              queries.push(String(args[0]))
            }

            return value.apply(target, args)
          }
    }
  })

  for (const path of [`/api/s/${folder.code}`, '/api/session']) {
    const ctx = createExecutionContext()

    const res = await worker.fetch(
      new Request(BASE + path),
      { ...env, DB },
      ctx
    )

    await waitOnExecutionContext(ctx)
    expect(res.status).toBe(200)
  }

  expect(queries.map((q) => /(?:from|update) "(\w+)"/.exec(q)?.[1])).toEqual([
    'folders',
    'files',
    'folder_dirs',
    'uploads'
  ])
})
