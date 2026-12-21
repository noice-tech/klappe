/**
 * The owner's workflow: sign-in, settings and logo, folders and their links, sign-out.
 */
import { env } from 'cloudflare:test'
import { expect, it } from 'vitest'
import type { FolderSummaryDto } from '../../src/shared/api'
import { monthlyStorageUsd } from '../../src/shared/constants'
import { bytesOf, call, expectError, login, PASSWORD } from './client'

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13
])

it('owner: sign in, configure branding, manage folders, sign out', async () => {
  expect((await call('/api/health')).body).toEqual({ ok: true })
  expect((await call('/api/session')).body).toEqual({
    user: null,
    authConfigured: true,
    ownerPasswordSet: true
  })
  expectError(await call('/api/admin/folders'), 401, 'UNAUTHORIZED')
  expectError(await call('/api/admin/settings'), 401, 'UNAUTHORIZED')
  expectError(await call('/api/admin/storage-cost'), 401, 'UNAUTHORIZED')

  const health = await call('/api/health')
  expect(health.headers.get('cache-control')).toBe('no-store')
  expect(health.headers.get('content-security-policy')).toContain(
    "default-src 'none'"
  )
  expect(health.headers.get('x-frame-options')).toBe('DENY')

  expect(
    (
      await call('/api/auth/sign-in/owner-password', {
        method: 'POST',
        json: {}
      })
    ).status
  ).toBe(400)
  expect(
    await call('/api/auth/sign-in/owner-password', {
      method: 'POST',
      json: { password: 'nope' }
    })
  ).toMatchObject({ status: 401, body: { code: 'INVALID_PASSWORD' } })

  const forged = await call('/api/auth/sign-in/owner-password', {
    method: 'POST',
    headers: {
      origin: 'https://evil.example',
      'content-type': 'application/x-www-form-urlencoded'
    },
    body: `password=${PASSWORD}`
  })

  expect(forged.status).toBe(403)

  const foreignJson = await call('/api/auth/sign-in/owner-password', {
    method: 'POST',
    headers: { origin: 'https://evil.example' },
    json: { password: PASSWORD }
  })

  expectError(foreignJson, 403, 'FORBIDDEN_ORIGIN')

  const cookie = await login()
  expect((await call('/api/session', { cookie })).body.user).toEqual({
    id: 'owner',
    name: 'Owner',
    email: null,
    role: 'owner'
  })

  const settings = await call('/api/admin/settings', { cookie })
  expect(settings.body).toMatchObject({
    displayName: '',
    defaultQuotaBytes: 500_000_000_000,
    usage: { usedBytes: 0, folderCount: 0 }
  })

  const updated = await call('/api/admin/settings', {
    method: 'PUT',
    cookie,
    json: {
      displayName: 'Nordlicht Film',
      accentColor: '#1D4ED8',
      defaultExpiryDays: 14,
      zipTimezone: 'Europe/Berlin'
    }
  })

  expect(updated.status).toBe(200)
  expect(updated.body).toMatchObject({
    displayName: 'Nordlicht Film',
    accentColor: '#1d4ed8',
    defaultExpiryDays: 14
  })
  expectError(
    await call('/api/admin/settings', {
      method: 'PUT',
      cookie,
      json: { zipTimezone: 'Mars/Olympus' }
    }),
    400,
    'BAD_REQUEST'
  )
  expectError(
    await call('/api/admin/settings', {
      method: 'PUT',
      cookie,
      json: { accentColor: 'red' }
    }),
    400,
    'BAD_REQUEST'
  )

  const putLogo = (body: Uint8Array, type = 'image/png') =>
    call('/api/admin/settings/logo', {
      method: 'PUT',
      cookie,
      headers: { 'content-type': type },
      body
    })

  expectError(
    await putLogo(new TextEncoder().encode('not a png')),
    415,
    'LOGO_INVALID'
  )
  expectError(await putLogo(new Uint8Array(600 * 1024)), 413, 'LOGO_TOO_LARGE')

  const withLogo = await putLogo(PNG)
  expect(withLogo.status).toBe(200)
  const logoUrl: string = withLogo.body.logoUrl
  expect(logoUrl).toMatch(/^\/api\/branding\/logo\?v=[a-z0-9]+$/)
  expect((await call('/api/branding')).body).toEqual({
    displayName: 'Nordlicht Film',
    accentColor: '#1d4ed8',
    logoUrl
  })

  const logo = await bytesOf(logoUrl)
  expect(logo.status).toBe(200)
  expect(logo.headers.get('content-type')).toBe('image/png')
  expect(logo.bytes).toEqual(PNG)

  expect(
    (await call('/api/admin/settings/logo', { method: 'DELETE', cookie })).body
      .logoUrl
  ).toBeNull()
  expect((await bytesOf('/api/branding/logo')).status).toBe(404)
  expect(
    await env.DB.prepare('SELECT count(*) AS n FROM r2_deletions').first('n')
  ).toBeGreaterThan(0)

  const created = await call('/api/admin/folders', {
    method: 'POST',
    cookie,
    json: { name: 'Café Spot — Final', anyoneWithLink: true }
  })

  expect(created.status).toBe(201)
  const a = created.body as FolderSummaryDto
  expect(a).toMatchObject({
    name: 'Café Spot — Final',
    slug: 'cafe-spot-final',
    showSlug: true,
    expired: false
  })
  expect(a.sharePath).toBe(`/cafe-spot-final-${a.code}`)
  expect(a.expiresAt! - a.createdAt).toBe(14 * 86_400_000)

  const b = (
    await call('/api/admin/folders', {
      method: 'POST',
      cookie,
      json: {
        name: 'Raw dailies',
        showSlug: false,
        expiry: { kind: 'never' },
        quotaBytes: 1000
      }
    })
  ).body as FolderSummaryDto

  expect(b).toMatchObject({
    expiresAt: null,
    quotaBytes: 1000,
    sharePath: `/${b.code}`
  })

  expectError(
    await call('/api/admin/folders', {
      method: 'POST',
      cookie,
      json: { name: '' }
    }),
    400,
    'BAD_REQUEST'
  )
  expectError(
    await call('/api/admin/folders', {
      method: 'POST',
      cookie,
      json: { name: 'x', expiry: { kind: 'date', date: 1 } }
    }),
    400,
    'BAD_REQUEST'
  )

  expect((await call(`/api/s/${a.code}`)).body).toMatchObject({
    folder: { name: 'Café Spot — Final' },
    branding: { displayName: 'Nordlicht Film' },
    viewer: { kind: 'link', canUpload: true },
    files: []
  })
  expect((await call(`/api/s/${a.code}`, { cookie })).body).toMatchObject({
    viewer: { kind: 'team', canUpload: true },
    manage: { folderId: a.id, anyoneWithLink: true }
  })

  const stale = await bytesOf(`/old-name-${a.code}?x=1`, {
    redirect: 'manual',
    headers: { accept: 'text/html' }
  })

  expect(stale.status).toBe(302)
  expect(stale.headers.get('location')).toBe(`${a.sharePath}?x=1`)

  const patched = await call(`/api/admin/folders/${a.id}`, {
    method: 'PATCH',
    cookie,
    json: { name: 'Café Spot v2', expiry: { kind: 'days', days: 3 } }
  })

  expect(patched.body).toMatchObject({
    name: 'Café Spot v2',
    slug: 'cafe-spot-v2'
  })

  const regenerated = (
    await call(`/api/admin/folders/${a.id}/regenerate-code`, {
      method: 'POST',
      cookie
    })
  ).body as FolderSummaryDto

  expect(regenerated.code).not.toBe(a.code)
  expectError(await call(`/api/s/${a.code}`), 404, 'LINK_INVALID')
  expect((await call(`/api/s/${regenerated.code}`)).status).toBe(200)

  await env.DB.prepare('UPDATE folders SET expires_at = 1 WHERE id = ?')
    .bind(a.id)
    .run()
  expectError(await call(`/api/s/${regenerated.code}`), 404, 'LINK_INVALID')
  expect(
    (await call(`/api/admin/folders/${a.id}`, { cookie })).body.expired
  ).toBe(true)

  const list = (await call('/api/admin/folders', { cookie })).body
    .folders as FolderSummaryDto[]

  expect(list.map((f) => f.id).sort()).toEqual([a.id, b.id].sort())

  /** b: 100 GB stored + 11 GB reserved; a (expired): 50 GB stored. */
  await env.DB.batch([
    env.DB.prepare(
      'UPDATE folders SET used_bytes = 100e9, reserved_bytes = 11e9 WHERE id = ?'
    ).bind(b.id),
    env.DB.prepare('UPDATE folders SET used_bytes = 50e9 WHERE id = ?').bind(
      a.id
    )
  ])
  const cost = (await call('/api/admin/storage-cost', { cookie })).body
  expect(cost).toEqual({
    totalBytes: 161e9,
    monthlyUsd: monthlyStorageUsd(161e9, Date.now()),
    afterExpiryUsd: monthlyStorageUsd(111e9, Date.now())
  })

  const sized = (await call('/api/admin/folders', { cookie })).body
    .folders as FolderSummaryDto[]

  expect(sized.reduce((sum, f) => sum + f.usedBytes + f.reservedBytes, 0)).toBe(
    cost.totalBytes
  )

  expect(
    (await call(`/api/admin/folders/${b.id}`, { method: 'DELETE', cookie }))
      .status
  ).toBe(204)
  expectError(
    await call(`/api/admin/folders/${b.id}`, { cookie }),
    404,
    'NOT_FOUND'
  )
  expectError(await call(`/api/s/${b.code}`), 404, 'LINK_INVALID')

  const out = await call('/api/auth/sign-out', {
    method: 'POST',
    cookie,
    json: {}
  })

  expect(out.status).toBe(200)
  expect(out.headers.get('set-cookie')).toMatch(/Max-Age=0/)
  expectError(await call('/api/admin/folders', { cookie }), 401, 'UNAUTHORIZED')
})

it('owner: password guessing is rate limited per IP', async () => {
  const codes: string[] = []

  for (let i = 0; i < 12; i++) {
    const r = await call('/api/auth/sign-in/owner-password', {
      method: 'POST',
      ip: '203.0.113.9',
      json: { password: `guess-${i}` }
    })

    codes.push(r.body.code ?? r.body.error.code)
  }

  expect(codes.slice(0, 10).every((c) => c === 'INVALID_PASSWORD')).toBe(true)
  expect(codes.at(-1)).toBe('RATE_LIMITED')

  expect(
    (
      await call('/api/auth/sign-in/owner-password', {
        method: 'POST',
        ip: '203.0.113.10',
        json: { password: PASSWORD }
      })
    ).status
  ).toBe(200)
})
