/**
 * Branding (public) and owner settings incl. logo.
 */
import type { Hono } from 'hono'
import { LOGO_CONTENT_TYPES, MAX_LOGO_BYTES } from '../../shared/constants'
import { newId } from '../../shared/ids'
import type { AppEnv } from '../env'
import { r2Keys, type SettingsRow } from '../types'
import { loadSettings, settingsStmt, usageStmt } from '../lib/db'
import { toBranding, toSettings, type UsageRow } from '../lib/dto'
import { ApiError } from '../lib/errors'
import { background, json, readBounded, readJsonObject } from '../lib/http'
import { requireOwner } from '../lib/owner-auth'
import { badField, MAX_EXPIRY_DAYS } from '../lib/validate'

type LogoType = (typeof LOGO_CONTENT_TYPES)[number]

const MAX_STUDIO_NAME = 100

async function settingsDto(db: D1Database) {
  const [s, u] = await db.batch([settingsStmt(db), usageStmt(db)])
  const settings = s!.results[0] as SettingsRow | undefined

  if (!settings) {
    throw new ApiError(500, 'INTERNAL', 'settings row missing')
  }

  return toSettings(settings, u!.results[0] as UsageRow)
}

/** Does `bytes` start with the magic number of `type`? */
export function logoMagicMatches(type: LogoType, bytes: Uint8Array): boolean {
  const at = (i: number) => bytes[i] ?? -1

  switch (type) {
    case 'image/png':
      return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every(
        (b, i) => at(i) === b
      )
    case 'image/jpeg':
      return at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff
    case 'image/webp':
      return (
        at(0) === 0x52 &&
        at(1) === 0x49 &&
        at(2) === 0x46 &&
        at(3) === 0x46 && // RIFF
        at(8) === 0x57 &&
        at(9) === 0x45 &&
        at(10) === 0x42 &&
        at(11) === 0x50 // WEBP
      )
  }
}

function isValidTimeZone(tz: string): boolean {
  if (tz.length === 0 || tz.length > 64) {
    return false
  }

  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })

    return true
  } catch {
    return false
  }
}

export function registerSettingsRoutes(app: Hono<AppEnv>): void {
  app.get('/api/branding', async (c) =>
    json(toBranding(await loadSettings(c.env.DB)))
  )

  app.get('/api/branding/logo', async (c) => {
    const settings = await loadSettings(c.env.DB)

    if (!settings.logo_r2_key) {
      throw new ApiError(404, 'NOT_FOUND', 'No logo')
    }

    const headers: Record<string, string> = {
      'content-type': settings.logo_content_type ?? 'application/octet-stream',
      'cache-control': 'public, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff'
    }

    if (c.req.method === 'HEAD') {
      const head = await c.env.FILES.head(settings.logo_r2_key)

      if (!head) {
        throw new ApiError(404, 'NOT_FOUND', 'No logo')
      }

      return new Response(null, {
        status: 200,
        headers: { ...headers, 'content-length': String(head.size) }
      })
    }

    const obj = await c.env.FILES.get(settings.logo_r2_key)

    if (!obj) {
      throw new ApiError(404, 'NOT_FOUND', 'No logo')
    }

    return new Response(obj.body, { status: 200, headers })
  })

  app.get('/api/admin/settings', async (c) => {
    await requireOwner(c)

    return json(await settingsDto(c.env.DB))
  })

  app.put('/api/admin/settings', async (c) => {
    await requireOwner(c)
    const body = await readJsonObject(c)
    const sets: string[] = []
    const binds: unknown[] = []

    const set = (col: string, v: unknown) => {
      sets.push(`${col} = ?`)
      binds.push(v)
    }

    if (body.studioName !== undefined) {
      if (typeof body.studioName !== 'string') {
        throw badField('studioName')
      }

      const name = body.studioName.trim()

      if (name.length > MAX_STUDIO_NAME) {
        throw badField(
          'studioName',
          'Studio name must be at most 100 characters'
        )
      }

      set('studio_name', name)
    }

    if (body.accentColor !== undefined) {
      if (
        typeof body.accentColor !== 'string' ||
        !/^#[0-9a-f]{6}$/i.test(body.accentColor)
      ) {
        throw badField('accentColor')
      }

      set('accent_color', body.accentColor.toLowerCase())
    }

    if (body.defaultExpiryDays !== undefined) {
      const d = body.defaultExpiryDays

      if (
        d !== null &&
        (typeof d !== 'number' ||
          !Number.isInteger(d) ||
          d < 1 ||
          d > MAX_EXPIRY_DAYS)
      ) {
        throw badField('defaultExpiryDays')
      }

      set('default_expiry_days', d)
    }

    for (const [field, col] of [
      ['defaultQuotaBytes', 'default_quota_bytes'],
      ['instanceCapBytes', 'instance_cap_bytes']
    ] as const) {
      const v = body[field]

      if (v === undefined) {
        continue
      }

      if (typeof v !== 'number' || !Number.isSafeInteger(v) || v <= 0) {
        throw badField(field)
      }

      set(col, v)
    }

    if (body.zipTimezone !== undefined) {
      if (
        typeof body.zipTimezone !== 'string' ||
        !isValidTimeZone(body.zipTimezone)
      ) {
        throw badField('zipTimezone')
      }

      set('zip_timezone', body.zipTimezone)
    }

    if (sets.length > 0) {
      set('updated_at', c.get('now'))
      await c.env.DB.prepare(
        `UPDATE settings SET ${sets.join(', ')} WHERE id = 1`
      )
        .bind(...binds)
        .run()
    }

    return json(await settingsDto(c.env.DB))
  })

  app.put('/api/admin/settings/logo', async (c) => {
    await requireOwner(c)

    const type = (c.req.header('content-type') ?? '')
      .split(';')[0]!
      .trim()
      .toLowerCase()

    if (!(LOGO_CONTENT_TYPES as readonly string[]).includes(type)) {
      throw new ApiError(415, 'LOGO_INVALID', 'Logo must be PNG, JPEG or WebP')
    }

    const declared = Number(c.req.header('content-length') ?? 'NaN')

    if (Number.isFinite(declared) && declared > MAX_LOGO_BYTES) {
      throw new ApiError(413, 'LOGO_TOO_LARGE', 'Logo is too large')
    }

    const bytes = await readBounded(c.req.raw.body, MAX_LOGO_BYTES)

    if (!bytes) {
      throw new ApiError(413, 'LOGO_TOO_LARGE', 'Logo is too large')
    }

    if (!logoMagicMatches(type as LogoType, bytes)) {
      throw new ApiError(
        415,
        'LOGO_INVALID',
        'File content does not match its image type'
      )
    }

    const key = r2Keys.logo(newId())
    await c.env.FILES.put(key, bytes, { httpMetadata: { contentType: type } })
    const now = c.get('now')
    const db = c.env.DB

    // Queue the previous logo (read inside the same transaction, so two racing uploads cannot leak one).
    try {
      await db.batch([
        db
          .prepare(
            'INSERT INTO r2_deletions (r2_key, r2_upload_id, created_at) SELECT logo_r2_key, NULL, ? FROM settings WHERE id = 1 AND logo_r2_key IS NOT NULL'
          )
          .bind(now),
        db
          .prepare(
            'UPDATE settings SET logo_r2_key = ?, logo_content_type = ?, updated_at = ? WHERE id = 1'
          )
          .bind(key, type, now)
      ])
    } catch (e) {
      background(c, c.env.FILES.delete(key))
      throw e
    }

    return json(await settingsDto(db))
  })

  app.delete('/api/admin/settings/logo', async (c) => {
    await requireOwner(c)
    const now = c.get('now')
    const db = c.env.DB
    await db.batch([
      db
        .prepare(
          'INSERT INTO r2_deletions (r2_key, r2_upload_id, created_at) SELECT logo_r2_key, NULL, ? FROM settings WHERE id = 1 AND logo_r2_key IS NOT NULL'
        )
        .bind(now),
      db
        .prepare(
          'UPDATE settings SET logo_r2_key = NULL, logo_content_type = NULL, updated_at = ? WHERE id = 1'
        )
        .bind(now)
    ])

    return json(await settingsDto(db))
  })
}
