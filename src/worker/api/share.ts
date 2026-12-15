/**
 * Share view (`GET /api/s/:code`) and ZIP route mounting.
 */
import type { Hono } from 'hono'
import type { ShareViewDto } from '../../shared/api'
import {
  MAX_FILE_BYTES,
  MAX_REQUEST_BODY_BYTES,
  ZIP_MAX_FILES_PER_ARCHIVE
} from '../../shared/constants'
import { sharePath } from '../../shared/slug'
import type { AppEnv } from '../env'
import { handleZipDownload, handleZipManifest } from '../zip'
import { loadSettings } from '../lib/db'
import {
  fileFromRaw,
  FILE_RAW_COLUMNS,
  incompleteFromRaw,
  INCOMPLETE_RAW_COLUMNS,
  toBranding
} from '../lib/dto'
import { ApiError } from '../lib/errors'
import { json } from '../lib/http'
import { requireShare } from '../lib/share-access'

export function registerShareRoutes(app: Hono<AppEnv>): void {
  app.get('/api/s/:code', async (c) => {
    const { share, settings: maybeSettings } = await requireShare(c, {
      needSettings: true
    })

    const db = c.env.DB
    const folder = share.folder

    const [settings, files, uploads] = await Promise.all([
      maybeSettings ?? loadSettings(db),
      // EXTERNAL: SQLite BINARY collation on UTF-8 text is UTF-8 byte order, so ORDER BY path needs no JS sort.
      db
        .prepare(
          `SELECT ${FILE_RAW_COLUMNS} FROM files WHERE folder_id = ? ORDER BY path`
        )
        .bind(folder.id)
        .raw(),
      db
        .prepare(
          `SELECT ${INCOMPLETE_RAW_COLUMNS} FROM uploads WHERE folder_id = ? ORDER BY client_path`
        )
        .bind(folder.id)
        .raw()
    ])

    const dto: ShareViewDto = {
      folder: {
        name: folder.name,
        slug: folder.slug,
        showSlug: folder.show_slug === 1,
        sharePath: sharePath(folder.slug, folder.show_slug === 1, folder.code),
        expiresAt: folder.expires_at,
        usedBytes: folder.used_bytes,
        reservedBytes: folder.reserved_bytes,
        quotaBytes: folder.quota_bytes,
        fileCount: folder.file_count,
        createdAt: folder.created_at,
        lastActivityAt: folder.last_activity_at
      },
      branding: toBranding(settings),
      isOwner: share.isOwner,
      files: files.map((r) => fileFromRaw(r, share.code)),
      incompleteUploads: uploads.map(incompleteFromRaw),
      limits: {
        maxFileBytes: MAX_FILE_BYTES,
        zipMaxFilesPerArchive: ZIP_MAX_FILES_PER_ARCHIVE,
        maxRequestBodyBytes: MAX_REQUEST_BODY_BYTES
      }
    }

    if (share.isOwner) {
      dto.ownerFolderId = folder.id
    }

    return json(dto)
  })

  app.get('/api/s/:code/zip', async (c) => {
    const { share } = await requireShare(c)

    return handleZipManifest(c, share)
  })

  app.get('/api/s/:code/zip/:index', async (c) => {
    const { share } = await requireShare(c)
    const raw = c.req.param('index')
    const index = /^\d{1,6}$/.test(raw) ? Number(raw) : NaN

    if (!Number.isInteger(index) || index < 1) {
      throw new ApiError(404, 'ZIP_ARCHIVE_NOT_FOUND', 'No such archive')
    }

    return handleZipDownload(c, share, index)
  })
}
