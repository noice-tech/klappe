import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import type { BrandingDto, SessionDto, SettingsDto } from '../../src/shared/api'
import { normalizeClientKey } from '../../src/worker/lib/ratelimit'
import { api, errorCode, jsonOf, login, PASSWORD } from './api-support'

function loginReq(
  password: string,
  ip: string,
  extra: Record<string, string> = {}
) {
  return api('/api/owner/login', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'cf-connecting-ip': ip,
      ...extra
    },
    body: JSON.stringify({ password })
  })
}

describe('owner auth', () => {
  it('refuses an oversized chunked JSON body (no Content-Length) without buffering it', async () => {
    const chunk = new Uint8Array(16 * 1024).fill(0x20)
    let sent = 0

    const body = new ReadableStream<Uint8Array>({
      pull(ctrl) {
        if (sent >= 4 * 1024 * 1024) {
          return ctrl.close()
        }

        sent += chunk.byteLength
        ctrl.enqueue(chunk)
      }
    })

    const res = await api('/api/owner/login', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'cf-connecting-ip': '203.0.113.99'
      },
      body
    })

    expect(res.status).toBe(413)
    expect(await errorCode(res)).toBe('PAYLOAD_TOO_LARGE')
    expect(sent).toBeLessThan(4 * 1024 * 1024)
  })

  it('logs in, sets a strict HttpOnly cookie, and reports the session', async () => {
    const res = await loginReq(PASSWORD, '203.0.113.10')
    expect(res.status).toBe(204)
    const sc = res.headers.get('set-cookie')!
    expect(sc).toMatch(/^klappe_owner=v1\.\d+\.\d+\.\d+\.[A-Za-z0-9_-]{43};/)
    expect(sc).toContain('HttpOnly')
    expect(sc).toContain('SameSite=Strict')
    expect(sc).toContain('Secure')
    expect(sc).toContain('Max-Age=2592000')
    const cookie = sc.split(';')[0]!

    const s = await jsonOf<SessionDto>(
      await api('/api/owner/session', { headers: { cookie } })
    )

    expect(s).toEqual({ authenticated: true, loginAvailable: true })
    const anon = await jsonOf<SessionDto>(await api('/api/owner/session'))
    expect(anon).toEqual({ authenticated: false, loginAvailable: true })
  })

  it('rejects a wrong password and missing body fields', async () => {
    const res = await loginReq('nope', '203.0.113.11')
    expect(res.status).toBe(401)
    expect(await errorCode(res)).toBe('INVALID_PASSWORD')

    const bad = await api('/api/owner/login', {
      method: 'POST',
      body: '{}',
      headers: { 'cf-connecting-ip': '203.0.113.11' }
    })

    expect(bad.status).toBe(400)
    expect(await errorCode(bad)).toBe('BAD_REQUEST')
  })

  it('rejects a tampered or expired cookie and an old session epoch', async () => {
    const cookie = await login('203.0.113.12')

    const tampered = cookie.replace(
      /\.(\d+)\.(\d+)\./,
      (_m, iat: string, exp: string) => `.${iat}.${Number(exp) + 1000}.`
    )

    expect(
      (await api('/api/admin/settings', { headers: { cookie: tampered } }))
        .status
    ).toBe(401)
    const badSig = cookie.slice(0, -2) + (cookie.endsWith('AA') ? 'BB' : 'AA')
    expect(
      (await api('/api/admin/settings', { headers: { cookie: badSig } })).status
    ).toBe(401)
    expect(
      (await api('/api/admin/settings', { headers: { cookie } })).status
    ).toBe(200)
    await env.DB.prepare(
      'UPDATE settings SET session_epoch = session_epoch + 1 WHERE id = 1'
    ).run()

    try {
      const res = await api('/api/admin/settings', { headers: { cookie } })
      expect(res.status).toBe(401)
      expect(await errorCode(res)).toBe('UNAUTHORIZED')
    } finally {
      await env.DB.prepare(
        'UPDATE settings SET session_epoch = session_epoch - 1 WHERE id = 1'
      ).run()
    }
  })

  it('logout clears the cookie', async () => {
    const res = await api('/api/owner/logout', { method: 'POST' })
    expect(res.status).toBe(204)
    expect(res.headers.get('set-cookie')).toMatch(/^klappe_owner=;.*Max-Age=0/)
  })

  it('rate-limits login attempts per client key, counting before the password check', async () => {
    const ip = '203.0.113.50'

    const results = await Promise.all(
      Array.from({ length: 14 }, () => loginReq('wrong', ip))
    )

    const statuses = results.map((r) => r.status)
    expect(statuses.filter((s) => s === 401).length).toBe(10)
    expect(statuses.filter((s) => s === 429).length).toBe(4)
    const limited = results.find((r) => r.status === 429)!
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    // Even the right password is refused while limited.
    const right = await loginReq(PASSWORD, ip)
    expect(right.status).toBe(429)
    expect(await errorCode(right)).toBe('RATE_LIMITED')
    // Another key is unaffected.
    expect((await loginReq(PASSWORD, '203.0.113.51')).status).toBe(204)
  })

  it('keys IPv6 clients by their /64', async () => {
    expect(normalizeClientKey('2001:db8:1:2:aaaa::1')).toBe('2001:db8:1:2::/64')
    expect(normalizeClientKey('2001:0db8:0001:0002:ffff:0:0:9')).toBe(
      '2001:db8:1:2::/64'
    )
    expect(normalizeClientKey('::ffff:192.0.2.1')).toBe('192.0.2.1')
    expect(normalizeClientKey(undefined)).toBe('local')

    const a = Array.from({ length: 10 }, (_, i) =>
      loginReq('wrong', `2001:db8:77:1::${i + 1}`)
    )

    await Promise.all(a)
    const res = await loginReq(PASSWORD, '2001:db8:77:1:ffff:ffff:ffff:ffff')
    expect(res.status).toBe(429)
  })

  it('the global failure counter only tightens the per-key limit; a fresh key can still log in', async () => {
    const now = Date.now()
    await env.DB.prepare(
      "INSERT OR REPLACE INTO rate_limits (key, window_start, count) VALUES ('login-global', ?, 500)"
    )
      .bind(now)
      .run()

    try {
      for (let i = 0; i < 3; i++) {
        expect((await loginReq('wrong', '203.0.113.60')).status).toBe(401)
      }

      expect((await loginReq('wrong', '203.0.113.60')).status).toBe(429)
      expect((await loginReq(PASSWORD, '203.0.113.61')).status).toBe(204)
    } finally {
      await env.DB.prepare(
        "DELETE FROM rate_limits WHERE key = 'login-global'"
      ).run()
    }
  })

  it('refuses cross-origin state-changing requests, including login', async () => {
    const foreign = await loginReq(PASSWORD, '203.0.113.70', {
      origin: 'https://evil.example'
    })

    expect(foreign.status).toBe(403)
    expect(await errorCode(foreign)).toBe('FORBIDDEN_ORIGIN')

    const nullOrigin = await loginReq(PASSWORD, '203.0.113.70', {
      origin: 'null'
    })

    expect(nullOrigin.status).toBe(403)

    const same = await loginReq(PASSWORD, '203.0.113.70', {
      origin: 'https://klappe.test'
    })

    expect(same.status).toBe(204)
  })

  it('requires the owner session on admin routes', async () => {
    const res = await api('/api/admin/folders')
    expect(res.status).toBe(401)
    expect(await errorCode(res)).toBe('UNAUTHORIZED')
  })
})

describe('settings and branding', () => {
  it('updates settings with validation and exposes branding publicly', async () => {
    const cookie = await login('203.0.113.80')

    const put = (body: unknown) =>
      api('/api/admin/settings', {
        method: 'PUT',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify(body)
      })

    const bad = await put({ accentColor: 'red' })
    expect(bad.status).toBe(400)
    expect(
      ((await bad.json()) as { error: { details: { field: string } } }).error
        .details.field
    ).toBe('accentColor')
    expect((await put({ zipTimezone: 'Mars/Olympus' })).status).toBe(400)
    expect((await put({ defaultExpiryDays: 0 })).status).toBe(400)

    const ok = await put({
      studioName: '  Nordlicht Film ',
      accentColor: '#AABBCC',
      defaultExpiryDays: null,
      zipTimezone: 'UTC'
    })

    expect(ok.status).toBe(200)
    const s = await jsonOf<SettingsDto>(ok)
    expect(s).toMatchObject({
      studioName: 'Nordlicht Film',
      accentColor: '#aabbcc',
      defaultExpiryDays: null,
      zipTimezone: 'UTC',
      logoUrl: null
    })
    expect(s.usage).toHaveProperty('folderCount')
    const b = await jsonOf<BrandingDto>(await api('/api/branding'))
    expect(b).toEqual({
      studioName: 'Nordlicht Film',
      accentColor: '#aabbcc',
      logoUrl: null
    })
    await put({ defaultExpiryDays: 30, accentColor: '#b4532a', studioName: '' })
  })

  it('accepts PNG logos, rejects SVG and mismatched bytes, and queues the old logo', async () => {
    const cookie = await login('203.0.113.81')

    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4
    ])

    const putLogo = (body: Uint8Array | string, type: string) =>
      api('/api/admin/settings/logo', {
        method: 'PUT',
        headers: { cookie, 'content-type': type },
        body
      })

    const svg = await putLogo(
      "<svg xmlns='http://www.w3.org/2000/svg'/>",
      'image/svg+xml'
    )

    expect(svg.status).toBe(415)
    expect(await errorCode(svg)).toBe('LOGO_INVALID')
    expect((await putLogo(new Uint8Array([1, 2, 3]), 'image/png')).status).toBe(
      415
    )
    const big = await putLogo(new Uint8Array(512 * 1024 + 1), 'image/png')
    expect(big.status).toBe(413)
    expect(await errorCode(big)).toBe('LOGO_TOO_LARGE')

    const first = await jsonOf<SettingsDto>(await putLogo(png, 'image/png'))
    expect(first.logoUrl).toMatch(/^\/api\/branding\/logo\?v=[a-z2-9]{20}$/)
    const logo = await api(first.logoUrl!)
    expect(logo.status).toBe(200)
    expect(logo.headers.get('content-type')).toBe('image/png')
    expect(logo.headers.get('cache-control')).toBe(
      'public, max-age=31536000, immutable'
    )
    expect(logo.headers.get('content-security-policy')).toContain('sandbox')
    expect(new Uint8Array(await logo.arrayBuffer())).toEqual(png)

    const second = await jsonOf<SettingsDto>(await putLogo(png, 'image/png'))
    expect(second.logoUrl).not.toBe(first.logoUrl)
    const oldKey = `branding/logo-${first.logoUrl!.split('=')[1]}`

    const queued = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM r2_deletions WHERE r2_key = ?'
    )
      .bind(oldKey)
      .first<{ n: number }>()

    expect(queued!.n).toBe(1)

    const del = await jsonOf<SettingsDto>(
      await api('/api/admin/settings/logo', {
        method: 'DELETE',
        headers: { cookie }
      })
    )

    expect(del.logoUrl).toBeNull()
    expect((await api('/api/branding/logo')).status).toBe(404)
  })
})

describe('global behaviour', () => {
  it('sets security headers on API responses and 404s unknown API routes', async () => {
    const res = await api('/api/nope')
    expect(res.status).toBe(404)
    expect(await errorCode(res)).toBe('NOT_FOUND')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('referrer-policy')).toBe('no-referrer')
    expect(res.headers.get('x-frame-options')).toBe('DENY')
    expect(res.headers.get('content-security-policy')).toBe(
      "default-src 'none'; sandbox; frame-ancestors 'none'"
    )
    expect(res.headers.get('content-type')).toBe(
      'application/json; charset=utf-8'
    )
    expect(res.headers.get('cache-control')).toBe('no-store')
  })

  it('reports login as disabled without a password', async () => {
    const { default: worker } = await import('../../src/worker/index')

    const ctx = {
      waitUntil() {},
      passThroughOnException() {},
      props: {}
    } as unknown as ExecutionContext

    const noPw = { ...env, OWNER_PASSWORD: '' }

    const res = await worker.fetch(
      new Request('https://klappe.test/api/owner/login', {
        method: 'POST',
        body: JSON.stringify({ password: 'x' })
      }),
      noPw,
      ctx
    )

    expect(res.status).toBe(503)
    expect(await errorCode(res)).toBe('LOGIN_DISABLED')

    const s = await worker.fetch(
      new Request('https://klappe.test/api/owner/session'),
      noPw,
      ctx
    )

    expect(await s.json()).toEqual({
      authenticated: false,
      loginAvailable: false
    })
  })
})
