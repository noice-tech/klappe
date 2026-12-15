import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import type {
  FolderListDto,
  FolderSummaryDto,
  ShareViewDto
} from '../../src/shared/api'
import {
  api,
  bytes,
  createFolder,
  errorCode,
  jsonOf,
  login,
  uploadFile
} from './api-support'

const DAY = 86_400_000

/** The vitest runtime has no ASSETS binding (assets come from the Vite build), so navigations run
 * against the worker module with a stub shell. */
const SHELL_HTML = '<!doctype html><title>Klappe</title>'

const assetsStub = {
  fetch: async (input: RequestInfo | URL) => {
    const url = new URL(input instanceof Request ? input.url : String(input))

    return url.pathname === '/'
      ? new Response(SHELL_HTML, {
          headers: { 'content-type': 'text/html; charset=utf-8' }
        })
      : new Response('asset', { headers: { 'content-type': 'text/plain' } })
  },
  connect() {
    throw new Error('not supported')
  }
} as unknown as Fetcher

async function nav(path: string, headers: Record<string, string> = {}) {
  const { default: worker } = await import('../../src/worker/index')

  const ctx = {
    waitUntil() {},
    passThroughOnException() {},
    props: {}
  } as unknown as ExecutionContext

  return worker.fetch(
    new Request(`https://klappe.test${path}`, {
      headers: {
        accept: 'text/html',
        'sec-fetch-mode': 'navigate',
        ...headers
      },
      redirect: 'manual'
    }),
    { ...env, ASSETS: assetsStub },
    ctx
  )
}

describe('folders (owner)', () => {
  it('creates folders with defaults, custom expiry and slug handling', async () => {
    const cookie = await login()
    const before = Date.now()
    const f = await createFolder(cookie, '  Projekt Größe ')
    expect(f.name).toBe('Projekt Größe')
    expect(f.slug).toBe('projekt-groesse')
    expect(f.code).toMatch(/^[a-km-np-z2-9]{12}$/)
    expect(f.sharePath).toBe(`/projekt-groesse-${f.code}`)
    expect(f.expiresAt! - before).toBeGreaterThanOrEqual(30 * DAY)
    expect(f.expiresAt! - before).toBeLessThan(30 * DAY + 60_000)
    expect(f).toMatchObject({
      expired: false,
      quotaBytes: 500_000_000_000,
      usedBytes: 0,
      fileCount: 0,
      incompleteCount: 0
    })

    const never = await createFolder(cookie, 'No Slug', {
      expiry: { kind: 'never' },
      showSlug: false,
      quotaBytes: 1234
    })

    expect(never).toMatchObject({
      expiresAt: null,
      showSlug: false,
      quotaBytes: 1234,
      sharePath: `/${never.code}`
    })

    const at = Date.now() + 5 * DAY

    const dated = await createFolder(cookie, 'Dated', {
      expiry: { kind: 'date', at }
    })

    expect(dated.expiresAt).toBe(at)

    const post = (body: unknown) =>
      api('/api/admin/folders', {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify(body)
      })

    for (const bad of [
      { name: '' },
      { name: 'x'.repeat(201) },
      { name: 'a', expiry: { kind: 'date', at: 1 } },
      { name: 'a', expiry: { kind: 'days', days: 0 } },
      { name: 'a', quotaBytes: -1 }
    ]) {
      const res = await post(bad)
      expect(res.status).toBe(400)
      expect(await errorCode(res)).toBe('BAD_REQUEST')
    }

    expect((await post('not json' as unknown as object)).status).toBe(400)
  })

  it('lists, reads, patches, regenerates and deletes', async () => {
    const cookie = await login()
    const f = await createFolder(cookie, 'Lifecycle')

    const list = await jsonOf<FolderListDto>(
      await api('/api/admin/folders', { headers: { cookie } })
    )

    expect(list.folders.some((x) => x.id === f.id)).toBe(true)

    const got = await jsonOf<FolderSummaryDto>(
      await api(`/api/admin/folders/${f.id}`, { headers: { cookie } })
    )

    expect(got.id).toBe(f.id)
    expect(
      (await api('/api/admin/folders/doesnotexist', { headers: { cookie } }))
        .status
    ).toBe(404)

    const patch = (body: unknown) =>
      api(`/api/admin/folders/${f.id}`, {
        method: 'PATCH',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify(body)
      })

    const renamed = await jsonOf<FolderSummaryDto>(
      await patch({
        name: 'Renamed Folder',
        expiry: { kind: 'days', days: 7 },
        quotaBytes: 999
      })
    )

    expect(renamed).toMatchObject({
      name: 'Renamed Folder',
      slug: 'renamed-folder',
      quotaBytes: 999
    })
    expect((await patch({ showSlug: 'yes' })).status).toBe(400)

    // The owner may end a transfer at once with a past date (PATCH only).
    const ended = await jsonOf<FolderSummaryDto>(
      await patch({ expiry: { kind: 'date', at: Date.now() - 1000 } })
    )

    expect(ended.expired).toBe(true)
    await patch({ expiry: { kind: 'never' } })

    const oldCode = f.code

    const regen = await jsonOf<FolderSummaryDto>(
      await api(`/api/admin/folders/${f.id}/regenerate-code`, {
        method: 'POST',
        headers: { cookie }
      })
    )

    expect(regen.code).not.toBe(oldCode)
    const oldLink = await api(`/api/s/${oldCode}`)
    expect(oldLink.status).toBe(404)
    expect(await errorCode(oldLink)).toBe('LINK_INVALID')
    expect((await api(`/api/s/${regen.code}`)).status).toBe(200)

    expect(
      (
        await api(`/api/admin/folders/${f.id}`, {
          method: 'DELETE',
          headers: { cookie }
        })
      ).status
    ).toBe(204)
    expect(
      (
        await api(`/api/admin/folders/${f.id}`, {
          method: 'DELETE',
          headers: { cookie }
        })
      ).status
    ).toBe(404)

    const purges = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM folder_purges WHERE folder_id = ?'
    )
      .bind(f.id)
      .first<{ n: number }>()

    expect(purges!.n).toBe(1)
  })

  it('folder delete queues one prefix purge instead of per-file rows', async () => {
    const cookie = await login()
    const f = await createFolder(cookie, 'Purge Me')
    await uploadFile(f.code, 'a.bin', bytes(100, 1))
    await uploadFile(f.code, 'b.bin', bytes(100, 2))

    const before = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM r2_deletions'
    ).first<{ n: number }>()

    expect(
      (
        await api(`/api/admin/folders/${f.id}`, {
          method: 'DELETE',
          headers: { cookie }
        })
      ).status
    ).toBe(204)

    const after = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM r2_deletions'
    ).first<{ n: number }>()

    expect(after!.n).toBe(before!.n)
    expect(
      (await env.DB.prepare(
        'SELECT COUNT(*) AS n FROM files WHERE folder_id = ?'
      )
        .bind(f.id)
        .first<{ n: number }>())!.n
    ).toBe(0)
  })

  it('owner file delete is scoped to the folder', async () => {
    const cookie = await login()
    const a = await createFolder(cookie, 'Del A')
    const b = await createFolder(cookie, 'Del B')
    const file = await uploadFile(a.code, 'x.bin', bytes(50, 3))

    const wrong = await api(`/api/admin/folders/${b.id}/files/${file.id}`, {
      method: 'DELETE',
      headers: { cookie }
    })

    expect(wrong.status).toBe(404)
    expect(await errorCode(wrong)).toBe('FILE_NOT_FOUND')
    expect(
      (
        await api(`/api/admin/folders/${a.id}/files/${file.id}`, {
          method: 'DELETE',
          headers: { cookie }
        })
      ).status
    ).toBe(204)
    const view = await jsonOf<ShareViewDto>(await api(`/api/s/${a.code}`))
    expect(view.files).toEqual([])
    expect(view.folder.usedBytes).toBe(0)
  })
})

describe('share access', () => {
  it('returns the share view; owners also get ownerFolderId', async () => {
    const cookie = await login()
    const f = await createFolder(cookie, 'View')
    await uploadFile(f.code, 'b/z.bin', bytes(10, 1))
    await uploadFile(f.code, 'B/a.bin', bytes(10, 2))
    await uploadFile(f.code, 'a.bin', bytes(10, 3))
    const guest = await jsonOf<ShareViewDto>(await api(`/api/s/${f.code}`))
    expect(guest.isOwner).toBe(false)
    expect(guest.ownerFolderId).toBeUndefined()
    expect(guest.files.map((x) => x.path)).toEqual([
      'B/a.bin',
      'a.bin',
      'b/z.bin'
    ])
    expect(guest.files[0]!.downloadUrl).toBe(
      `/api/s/${f.code}/files/${guest.files[0]!.id}`
    )
    expect(guest.folder).toMatchObject({
      name: 'View',
      fileCount: 3,
      usedBytes: 30
    })
    expect(guest.limits.zipMaxFilesPerArchive).toBe(900)

    const owner = await jsonOf<ShareViewDto>(
      await api(`/api/s/${f.code}`, { headers: { cookie } })
    )

    expect(owner.isOwner).toBe(true)
    expect(owner.ownerFolderId).toBe(f.id)
  })

  it('enforces expiry on every access, also for the owner', async () => {
    const cookie = await login()
    const f = await createFolder(cookie, 'Expiring')
    const file = await uploadFile(f.code, 'x.bin', bytes(10, 9))
    await env.DB.prepare('UPDATE folders SET expires_at = ? WHERE id = ?')
      .bind(Date.now() - 1000, f.id)
      .run()

    for (const path of [
      `/api/s/${f.code}`,
      `/api/s/${f.code}/files/${file.id}`,
      `/api/s/${f.code}/zip`
    ]) {
      const res = await api(path, {
        headers: { cookie, 'cf-connecting-ip': '192.0.2.200' }
      })

      expect(res.status).toBe(404)
      expect(await errorCode(res)).toBe('LINK_INVALID')
    }

    const list = await jsonOf<FolderListDto>(
      await api('/api/admin/folders', { headers: { cookie } })
    )

    expect(list.folders.find((x) => x.id === f.id)!.expired).toBe(true)
  })

  it('rate-limits failed link lookups per client key', async () => {
    const ip = '192.0.2.77'

    for (let i = 0; i < 30; i++) {
      const res = await api('/api/s/aaaaaaaaaaaa', {
        headers: { 'cf-connecting-ip': ip }
      })

      expect(res.status).toBe(404)
      await res.arrayBuffer()
    }

    const limited = await api('/api/s/aaaaaaaaaaaa', {
      headers: { 'cf-connecting-ip': ip }
    })

    expect(limited.status).toBe(429)
    expect(await errorCode(limited)).toBe('RATE_LIMITED')
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)

    const nav429 = await nav('/whatever-aaaaaaaaaaab', {
      'cf-connecting-ip': ip
    })

    expect(nav429.status).toBe(429)
    await nav429.arrayBuffer()
  })

  it('guests are scoped to their folder (cross-transfer access)', async () => {
    const cookie = await login()
    const a = await createFolder(cookie, 'Scope A')
    const b = await createFolder(cookie, 'Scope B')
    const file = await uploadFile(a.code, 'secret.bin', bytes(20, 4))
    const res = await api(`/api/s/${b.code}/files/${file.id}`)
    expect(res.status).toBe(404)
    expect(await errorCode(res)).toBe('FILE_NOT_FOUND')
  })
})

describe('navigation and shell', () => {
  it('redirects a wrong slug to the canonical share path and keeps the query', async () => {
    const cookie = await login()
    const f = await createFolder(cookie, 'Canonical Name')
    const res = await nav(`/wrong-slug-${f.code}?x=1`)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toBe(`${f.sharePath}?x=1`)
    const bare = await nav(`/${f.code}`)
    expect(bare.status).toBe(302)
    const ok = await nav(f.sharePath)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('x-frame-options')).toBe('DENY')
    expect(ok.headers.get('x-klappe-shell')).toBeNull()
    expect(ok.headers.get('content-security-policy')).toContain(
      "script-src 'self' 'wasm-unsafe-eval'"
    )
    expect(await ok.text()).toBe(SHELL_HTML)
  })

  it('serves the shell with 404 for unknown links and other paths', async () => {
    const unknown = await nav('/some-slug-zzzzzzzzzzzz', {
      'cf-connecting-ip': '192.0.2.90'
    })

    expect(unknown.status).toBe(404)
    await unknown.arrayBuffer()
    const other = await nav('/not/a/share')
    expect(other.status).toBe(404)
    await other.arrayBuffer()

    for (const p of ['/', '/admin', '/admin/settings']) {
      const res = await nav(p)
      expect(res.status).toBe(200)
      await res.arrayBuffer()
    }

    // Non-navigation requests go straight to the assets (no sandbox CSP: they are not API responses).
    const { default: worker } = await import('../../src/worker/index')

    const ctx = {
      waitUntil() {},
      passThroughOnException() {},
      props: {}
    } as unknown as ExecutionContext

    const asset = await worker.fetch(
      new Request('https://klappe.test/favicon.svg'),
      { ...env, ASSETS: assetsStub },
      ctx
    )

    expect(await asset.text()).toBe('asset')
    expect(asset.headers.get('x-content-type-options')).toBe('nosniff')
    expect(asset.headers.get('content-security-policy')).toBeNull()
  })
})
