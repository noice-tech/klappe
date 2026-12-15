/**
 * Owner folder management: list, create, update, delete, regenerate code.
 */
import type { Hono } from 'hono'
import type { FolderListDto } from '../../shared/api'
import { newCode, newId } from '../../shared/ids'
import { slugify } from '../../shared/slug'
import type { AppEnv } from '../env'
import type { FolderRow } from '../types'
import { FOLDER_SUMMARY_SELECT, isUniqueViolation } from '../lib/db'
import { toFolderSummary } from '../lib/dto'
import { ApiError } from '../lib/errors'
import { background, json, noContent, readJsonObject } from '../lib/http'
import { requireOwner } from '../lib/owner-auth'
import {
  defaultExpiry,
  optBoolean,
  parseExpiry,
  parseFolderName,
  parsePositiveBytes
} from '../lib/validate'

type SummaryRow = FolderRow & { incomplete_count: number }

const CODE_ATTEMPTS = 4 // first try + 3 retries on a UNIQUE collision

function folderNotFound(): ApiError {
  return new ApiError(404, 'NOT_FOUND', 'Folder not found')
}

async function loadSummary(
  db: D1Database,
  folderId: string
): Promise<SummaryRow | null> {
  return db
    .prepare(`${FOLDER_SUMMARY_SELECT} WHERE f.id = ?`)
    .bind(folderId)
    .first<SummaryRow>()
}

export function registerFolderRoutes(app: Hono<AppEnv>): void {
  app.get('/api/admin/folders', async (c) => {
    await requireOwner(c)
    const now = c.get('now')

    const { results } = await c.env.DB.prepare(
      `${FOLDER_SUMMARY_SELECT} ORDER BY f.last_activity_at DESC, f.created_at DESC`
    ).all<SummaryRow>()

    const dto: FolderListDto = {
      folders: results.map((r) => toFolderSummary(r, r.incomplete_count, now))
    }

    return json(dto)
  })

  app.post('/api/admin/folders', async (c) => {
    const settings = await requireOwner(c)
    const now = c.get('now')
    const body = await readJsonObject(c)
    const name = parseFolderName(body.name)

    const expiresAt =
      body.expiry === undefined
        ? defaultExpiry(settings.default_expiry_days, now)
        : parseExpiry(body.expiry, now)

    const showSlug = optBoolean(body, 'showSlug') ?? true

    const quota =
      body.quotaBytes === undefined
        ? settings.default_quota_bytes
        : parsePositiveBytes(body.quotaBytes, 'quotaBytes')

    const slug = slugify(name)

    for (let attempt = 1; ; attempt++) {
      const id = newId()
      const code = newCode()

      try {
        const row = await c.env.DB.prepare(
          `INSERT INTO folders (id, code, name, slug, show_slug, expires_at, quota_bytes, created_at, last_activity_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`
        )
          .bind(
            id,
            code,
            name,
            slug,
            showSlug ? 1 : 0,
            expiresAt,
            quota,
            now,
            now
          )
          .first<FolderRow>()

        if (!row) {
          throw new ApiError(500, 'INTERNAL', 'Folder insert returned nothing')
        }

        return json(toFolderSummary(row, 0, now), 201)
      } catch (e) {
        if (
          attempt < CODE_ATTEMPTS &&
          (isUniqueViolation(e, 'folders', 'code') ||
            isUniqueViolation(e, 'folders', 'id'))
        ) {
          continue
        }

        throw e
      }
    }
  })

  app.get('/api/admin/folders/:folderId', async (c) => {
    await requireOwner(c)
    const row = await loadSummary(c.env.DB, c.req.param('folderId'))

    if (!row) {
      throw folderNotFound()
    }

    return json(toFolderSummary(row, row.incomplete_count, c.get('now')))
  })

  app.patch('/api/admin/folders/:folderId', async (c) => {
    await requireOwner(c)
    const now = c.get('now')
    const folderId = c.req.param('folderId')
    const body = await readJsonObject(c)
    const sets: string[] = []
    const binds: unknown[] = []

    if (body.name !== undefined) {
      const name = parseFolderName(body.name)
      sets.push('name = ?', 'slug = ?')
      binds.push(name, slugify(name))
    }

    const showSlug = optBoolean(body, 'showSlug')

    if (showSlug !== undefined) {
      sets.push('show_slug = ?')
      binds.push(showSlug ? 1 : 0)
    }

    if (body.expiry !== undefined) {
      sets.push('expires_at = ?')
      binds.push(parseExpiry(body.expiry, now, { allowPast: true }))
    }

    if (body.quotaBytes !== undefined) {
      sets.push('quota_bytes = ?')
      binds.push(parsePositiveBytes(body.quotaBytes, 'quotaBytes'))
    }

    const db = c.env.DB

    if (sets.length > 0) {
      const res = await db
        .prepare(`UPDATE folders SET ${sets.join(', ')} WHERE id = ?`)
        .bind(...binds, folderId)
        .run()

      if (res.meta.changes === 0) {
        throw folderNotFound()
      }
    }

    const row = await loadSummary(db, folderId)

    if (!row) {
      throw folderNotFound()
    }

    return json(toFolderSummary(row, row.incomplete_count, now))
  })

  app.delete('/api/admin/folders/:folderId', async (c) => {
    await requireOwner(c)

    // The folders_purge trigger queues the R2 prefix purge; cascades remove files/uploads/parts.
    const res = await c.env.DB.prepare('DELETE FROM folders WHERE id = ?')
      .bind(c.req.param('folderId'))
      .run()

    if (res.meta.changes === 0) {
      throw folderNotFound()
    }

    return noContent()
  })

  app.post('/api/admin/folders/:folderId/regenerate-code', async (c) => {
    await requireOwner(c)
    const folderId = c.req.param('folderId')
    const db = c.env.DB

    for (let attempt = 1; ; attempt++) {
      try {
        const res = await db
          .prepare('UPDATE folders SET code = ? WHERE id = ?')
          .bind(newCode(), folderId)
          .run()

        if (res.meta.changes === 0) {
          throw folderNotFound()
        }

        break
      } catch (e) {
        if (
          attempt < CODE_ATTEMPTS &&
          isUniqueViolation(e, 'folders', 'code')
        ) {
          continue
        }

        throw e
      }
    }

    const row = await loadSummary(db, folderId)

    if (!row) {
      throw folderNotFound()
    }

    return json(toFolderSummary(row, row.incomplete_count, c.get('now')))
  })

  app.delete('/api/admin/folders/:folderId/files/:fileId', async (c) => {
    await requireOwner(c)

    const row = await c.env.DB.prepare(
      'DELETE FROM files WHERE id = ? AND folder_id = ? RETURNING r2_key'
    )
      .bind(c.req.param('fileId'), c.req.param('folderId'))
      .first<{ r2_key: string }>()

    if (!row) {
      throw new ApiError(404, 'FILE_NOT_FOUND', 'File not found')
    }

    // The files_remove trigger queued the object delete; also try it now (the cron repeats it).
    background(c, c.env.FILES.delete(row.r2_key))

    return noContent()
  })
}
