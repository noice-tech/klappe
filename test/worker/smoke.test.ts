import { env, SELF } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'

describe('scaffold smoke', () => {
  it('serves /api/health', async () => {
    const res = await SELF.fetch('https://klappe.test/api/health')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
  })

  it('answers unimplemented contract routes with 501 JSON', async () => {
    const res = await SELF.fetch('https://klappe.test/api/branding')
    expect([200, 501]).toContain(res.status)

    if (res.status === 501) {
      const body = (await res.json()) as { error: { code: string } }
      expect(body.error.code).toBe('NOT_IMPLEMENTED')
    } else {
      await res.arrayBuffer()
    }
  })

  it('has the migrated schema with the settings row', async () => {
    const row = await env.DB.prepare(
      'SELECT default_quota_bytes, instance_cap_bytes FROM settings WHERE id = 1'
    ).first()

    expect(row).toEqual({
      default_quota_bytes: 500_000_000_000,
      instance_cap_bytes: 2_000_000_000_000
    })
  })

  it('quota trigger rejects over-quota upload reservations', async () => {
    const now = Date.now()
    await env.DB.prepare(
      "INSERT INTO folders (id, code, name, quota_bytes, created_at, last_activity_at) VALUES ('f1', 'abcdefghijkm', 'Test', 1000, ?, ?)"
    )
      .bind(now, now)
      .run()

    const insert = (id: string, path: string, size: number) =>
      env.DB.prepare(
        `INSERT INTO uploads (id, folder_id, path, path_fold, client_path, size, last_modified, part_size, part_count,
          first_part_sha256, last_part_sha256, r2_key, created_at, updated_at)
         VALUES (?, 'f1', ?, ?, ?, ?, 0, 16777216, 1, ?, ?, ?, ?, ?)`
      )
        .bind(
          id,
          path,
          path.toLowerCase(),
          path,
          size,
          'a'.repeat(64),
          'a'.repeat(64),
          `f/f1/${id}`,
          now,
          now
        )
        .run()

    await insert('u1', 'a.mov', 600)
    await expect(insert('u2', 'b.mov', 600)).rejects.toThrow(
      /KLAPPE_QUOTA_FOLDER/
    )

    const f = await env.DB.prepare(
      "SELECT reserved_bytes FROM folders WHERE id = 'f1'"
    ).first<{ reserved_bytes: number }>()

    expect(f?.reserved_bytes).toBe(600)
  })
})
