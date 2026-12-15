/**
 * Single-file download with Range / If-Range / If-None-Match.
 * The body is the R2 stream passed straight into the Response (bounded memory).
 */
import type { Hono } from 'hono'
import { baseName } from '../../shared/paths'
import type { AppEnv } from '../env'
import type { FileRow } from '../types'
import { activityBumpStmt } from '../lib/db'
import { ApiError } from '../lib/errors'
import { background } from '../lib/http'
import {
  contentDisposition,
  contentRange,
  httpDate,
  ifNoneMatchMatches,
  resolveRange
} from '../lib/range'
import { requireShare } from '../lib/share-access'

export function registerFileRoutes(app: Hono<AppEnv>): void {
  // Hono routes HEAD to GET handlers (and drops the body); the handler skips R2 for HEAD.
  app.get('/api/s/:code/files/:fileId', async (c) => {
    const { share } = await requireShare(c)
    const db = c.env.DB

    const file = await db
      .prepare('SELECT * FROM files WHERE id = ? AND folder_id = ?')
      .bind(c.req.param('fileId'), share.folder.id)
      .first<FileRow>()

    if (!file) {
      throw new ApiError(404, 'FILE_NOT_FOUND', 'File not found')
    }

    const isHead = c.req.method === 'HEAD'
    const etag = `"${file.sha256}"`

    const headers = new Headers({
      etag,
      'last-modified': httpDate(file.created_at),
      'accept-ranges': 'bytes',
      'content-type': 'application/octet-stream',
      'content-disposition': contentDisposition(baseName(file.path)),
      'cache-control': 'private, no-transform'
    })

    if (ifNoneMatchMatches(c.req.header('if-none-match') ?? null, etag)) {
      return new Response(null, { status: 304, headers })
    }

    const range = resolveRange(c.req.raw, file.size, etag, file.created_at)

    if (range.kind === 'unsatisfiable') {
      // No R2 call. No error code exists for 416 in the contract, so the body is empty.
      return new Response(null, {
        status: 416,
        headers: {
          'content-range': `bytes */${file.size}`,
          'accept-ranges': 'bytes',
          etag,
          'cache-control': 'no-store'
        }
      })
    }

    if (!isHead) {
      background(c, activityBumpStmt(db, share.folder.id, c.get('now')).run())
    }

    if (range.kind === 'full') {
      headers.set('content-length', String(file.size))

      if (isHead) {
        return new Response(null, { status: 200, headers })
      }

      const obj = await c.env.FILES.get(file.r2_key)

      if (!obj) {
        console.error(
          JSON.stringify({
            event: 'missing_object',
            key: file.r2_key,
            fileId: file.id
          })
        )
        throw new ApiError(404, 'FILE_NOT_FOUND', 'File content missing')
      }

      return new Response(obj.body, { status: 200, headers })
    }

    const length = range.end - range.start + 1
    headers.set(
      'content-range',
      contentRange(range.start, range.end, file.size)
    )
    headers.set('content-length', String(length))

    if (isHead) {
      return new Response(null, { status: 206, headers })
    }

    const obj = await c.env.FILES.get(file.r2_key, {
      range: { offset: range.start, length }
    })

    if (!obj) {
      console.error(
        JSON.stringify({
          event: 'missing_object',
          key: file.r2_key,
          fileId: file.id
        })
      )
      throw new ApiError(404, 'FILE_NOT_FOUND', 'File content missing')
    }

    return new Response(obj.body, { status: 206, headers })
  })
}
