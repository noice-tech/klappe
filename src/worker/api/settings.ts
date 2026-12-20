/**
 * Branding (public) and owner settings incl. logo.
 */
import { eq, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { FolderDefaultsDto, StorageCostDto } from '../../shared/api'
import {
  EXPIRES_SOON_MS,
  LOGO_CONTENT_TYPES,
  MAX_LOGO_BYTES,
  monthlyStorageUsd
} from '../../shared/constants'
import { newId } from '../../shared/ids'
import { settingsUpdateSchema } from '../../shared/schemas'
import {
  folders,
  loadSettings,
  r2Keys,
  settings,
  toBranding,
  type Db
} from '../db'
import type { Env, OwnerEnv } from '../env'
import { ownerOnly, teamOnly } from '../lib/access'
import { ApiError } from '../lib/errors'
import { featureActive, featureList } from '../lib/features'
import { valid } from '../lib/validate'

type LogoType = (typeof LOGO_CONTENT_TYPES)[number]

const MAGIC: Record<LogoType, (b: Uint8Array) => boolean> = {
  'image/png': (b) =>
    [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every(
      (x, i) => b[i] === x
    ),
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/webp': (b) =>
    new TextDecoder().decode(b.subarray(0, 4)) === 'RIFF' &&
    new TextDecoder().decode(b.subarray(8, 12)) === 'WEBP'
}

const logoTooLarge = () =>
  new ApiError(413, 'LOGO_TOO_LARGE', 'Logo is too large')

async function settingsDto(env: Env, db: Db) {
  const [s, [usage]] = await Promise.all([
    loadSettings(db),
    db
      .select({
        usedBytes: sql<number>`COALESCE(SUM(${folders.usedBytes}), 0)`,
        reservedBytes: sql<number>`COALESCE(SUM(${folders.reservedBytes}), 0)`,
        folderCount: sql<number>`COUNT(*)`
      })
      .from(folders)
  ])

  return {
    ...toBranding(s),
    defaultExpiryDays: s.defaultExpiryDays,
    defaultQuotaBytes: s.defaultQuotaBytes,
    instanceCapBytes: s.instanceCapBytes,
    zipTimezone: s.zipTimezone,
    features: featureList(env, s),
    usage: usage!
  }
}

async function storageCost(db: Db, now: number): Promise<StorageCostDto> {
  const bytes = sql`${folders.usedBytes} + ${folders.reservedBytes}`

  const [row] = await db
    .select({
      total: sql<number>`COALESCE(SUM(${bytes}), 0)`,
      expiring: sql<number>`COALESCE(SUM(CASE WHEN ${folders.expiresAt} <= ${now + EXPIRES_SOON_MS} THEN ${bytes} END), 0)`
    })
    .from(folders)

  const { total, expiring } = row!

  return {
    totalBytes: total,
    monthlyUsd: monthlyStorageUsd(total, now),
    afterExpiryUsd: monthlyStorageUsd(total - expiring, now)
  }
}

/** Replace the logo key, queueing the old object for the cron's delete (one atomic batch). */
async function setLogo(
  d1: D1Database,
  now: number,
  key: string | null,
  type: string | null
) {
  await d1.batch([
    d1
      .prepare(
        'INSERT INTO r2_deletions (r2_key, created_at) SELECT logo_r2_key, ? FROM settings WHERE id = 1 AND logo_r2_key IS NOT NULL'
      )
      .bind(now),
    d1
      .prepare(
        'UPDATE settings SET logo_r2_key = ?, logo_content_type = ?, updated_at = ? WHERE id = 1'
      )
      .bind(key, type, now)
  ])
}

export const settingsRoutes = new Hono<OwnerEnv>()
  .get('/branding', async (c) =>
    c.json(toBranding(await loadSettings(c.var.db)))
  )
  .get('/branding/logo', async (c) => {
    const s = await loadSettings(c.var.db)
    const obj = s.logoR2Key ? await c.env.FILES.get(s.logoR2Key) : null

    if (!obj) {
      throw new ApiError(404, 'NOT_FOUND', 'No logo')
    }

    return c.body(obj.body, 200, {
      'content-type': s.logoContentType ?? 'application/octet-stream',
      'content-length': String(obj.size),
      'cache-control': 'public, max-age=31536000, immutable'
    })
  })
  .use('/admin/settings', ownerOnly)
  .use('/admin/settings/*', ownerOnly)
  .get('/admin/folder-defaults', teamOnly, (c) => {
    const { defaultExpiryDays, defaultQuotaBytes } = c.var.settings

    return c.json<FolderDefaultsDto>({
      defaultExpiryDays,
      defaultQuotaBytes,
      anyoneWithLink: featureActive(c.env, c.var.settings, 'anyoneWithLink')
    })
  })
  .get('/admin/storage-cost', ownerOnly, async (c) =>
    c.json(await storageCost(c.var.db, c.var.now))
  )
  .get('/admin/settings', async (c) =>
    c.json(await settingsDto(c.env, c.var.db))
  )
  .put('/admin/settings', valid('json', settingsUpdateSchema), async (c) => {
    const { features, ...body } = c.req.valid('json')

    if (features || Object.values(body).some((v) => v !== undefined)) {
      await c.var.db
        .update(settings)
        .set({
          ...body,
          ...(features && {
            features: sql`json_patch(${settings.features}, ${JSON.stringify(features)})`
          }),
          updatedAt: c.var.now
        })
        .where(eq(settings.id, 1))
    }

    return c.json(await settingsDto(c.env, c.var.db))
  })
  .put(
    '/admin/settings/logo',
    bodyLimit({
      maxSize: MAX_LOGO_BYTES,
      onError: () => {
        throw logoTooLarge()
      }
    }),
    async (c) => {
      const type = (c.req.header('content-type') ?? '')
        .split(';')[0]!
        .trim()
        .toLowerCase()

      const bytes = new Uint8Array(await c.req.arrayBuffer())

      if (!(type in MAGIC) || !MAGIC[type as LogoType](bytes)) {
        throw new ApiError(
          415,
          'LOGO_INVALID',
          'Logo must be a PNG, JPEG or WebP image'
        )
      }

      const key = r2Keys.logo(newId())
      await c.env.FILES.put(key, bytes, { httpMetadata: { contentType: type } })
      await setLogo(c.env.DB, c.var.now, key, type)

      return c.json(await settingsDto(c.env, c.var.db))
    }
  )
  .delete('/admin/settings/logo', async (c) => {
    await setLogo(c.env.DB, c.var.now, null, null)

    return c.json(await settingsDto(c.env, c.var.db))
  })
