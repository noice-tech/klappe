/**
 * The shared folder: view, single-file download (Range / If-Range / If-None-Match; `?preview` gives
 * videos their real type and keeps them out of the browser cache),
 * deleting files, and ZIP routes.
 */
import { and, asc, eq, or, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import type { ShareViewDto } from '../../shared/api'
import { baseName, dirName, isUnderPrefix } from '../../shared/paths'
import { deleteFilesSchema, zipQuerySchema } from '../../shared/schemas'
import { sharePath } from '../../shared/slug'
import { videoType } from '../../shared/video'
import {
  activityBump,
  files,
  filesWithUploader,
  folderDirs,
  toBranding,
  toFileDto,
  toIncompleteDto,
  uploaderAccount,
  uploads,
  user
} from '../db'
import type { ShareEnv } from '../env'
import { shareAccess, uploadAccess } from '../lib/access'
import { keepDirs } from '../lib/dirs'
import { ApiError } from '../lib/errors'
import {
  contentDisposition,
  contentRange,
  httpDate,
  ifNoneMatchMatches,
  resolveRange
} from '../lib/range'
import { currentUploader, ensureUploader } from '../lib/uploader'
import { valid } from '../lib/validate'
import { resumableBy } from './uploads'
import { handleZipDownload, handleZipManifest } from '../zip'

const fileNotFound = (what = 'File not found') =>
  new ApiError(404, 'FILE_NOT_FOUND', what)

export const shareRoutes = new Hono<ShareEnv>()
  .use('/s/:code', shareAccess)
  .use('/s/:code/*', shareAccess)
  .get('/s/:code', async (c) => {
    const { share, db } = c.var
    const f = share.folder

    const uploader = await ensureUploader(c)
    const { viewer } = share

    const [fileRows, dirRows, uploadRows] = await Promise.all([
      // EXTERNAL: SQLite BINARY collation on UTF-8 text is UTF-8 byte order, so ORDER BY path needs no JS sort.
      filesWithUploader(db)
        .where(eq(files.folderId, f.id))
        .orderBy(asc(files.path)),
      db
        .select({ path: folderDirs.path })
        .from(folderDirs)
        .where(eq(folderDirs.folderId, f.id))
        .orderBy(asc(folderDirs.path)),
      viewer.canUpload
        ? db
            .select({ upload: uploads, account: uploaderAccount })
            .from(uploads)
            .leftJoin(user, eq(user.id, uploads.uploadedByUserId))
            .where(and(eq(uploads.folderId, f.id), resumableBy(share)))
            .orderBy(asc(uploads.clientPath))
        : []
    ])

    const view: ShareViewDto = {
      folder: {
        name: f.name,
        slug: f.slug,
        showSlug: f.showSlug,
        sharePath: sharePath(f.slug, f.showSlug, f.code),
        expiresAt: f.expiresAt,
        usedBytes: f.usedBytes,
        reservedBytes: f.reservedBytes,
        quotaBytes: f.quotaBytes,
        fileCount: f.fileCount,
        createdAt: f.createdAt,
        lastActivityAt: f.lastActivityAt
      },
      branding: toBranding(share.settings),
      viewer,
      ...(viewer.kind === 'team' && {
        manage: { folderId: f.id, anyoneWithLink: f.anyoneWithLink }
      }),
      files: fileRows.map((r) => toFileDto(r, share, uploader)),
      dirs: dirRows.map((r) => r.path),
      incompleteUploads: uploadRows.map((r) =>
        toIncompleteDto(r.upload, r.account, share, uploader)
      )
    }

    return c.json(view)
  })
  // EXTERNAL: Hono routes HEAD to GET handlers and drops the body.
  .get('/s/:code/files/:fileId', async (c) => {
    const { share, db } = c.var

    const [file] = await db
      .select()
      .from(files)
      .where(
        and(
          eq(files.id, c.req.param('fileId')),
          eq(files.folderId, share.folder.id)
        )
      )

    if (!file) {
      throw fileNotFound()
    }

    const etag = `"${file.id}"`

    const preview =
      c.req.query('preview') === undefined ? null : videoType(file.path)

    // EXTERNAL: <video> ignores Content-Disposition, so a preview opened as a page is still a download.
    const headers = new Headers({
      etag,
      'last-modified': httpDate(file.createdAt),
      'accept-ranges': 'bytes',
      'content-type': preview ?? 'application/octet-stream',
      'content-disposition': contentDisposition(baseName(file.path)),
      'cache-control': preview
        ? 'private, no-store, no-transform'
        : 'private, no-transform'
    })

    if (ifNoneMatchMatches(c.req.header('if-none-match') ?? null, etag)) {
      return new Response(null, { status: 304, headers })
    }

    const range = resolveRange(c.req.raw, file.size, etag, file.createdAt)

    if (range.kind === 'unsatisfiable') {
      headers.set('content-range', `bytes */${file.size}`)

      return new Response(null, { status: 416, headers })
    }

    const partial = range.kind === 'partial'
    const start = partial ? range.start : 0
    const length = partial ? range.end - range.start + 1 : file.size
    headers.set('content-length', String(length))

    if (partial) {
      headers.set(
        'content-range',
        contentRange(range.start, range.end, file.size)
      )
    }

    if (c.req.method === 'HEAD') {
      return new Response(null, { status: partial ? 206 : 200, headers })
    }

    c.executionCtx.waitUntil(activityBump(db, share.folder.id, c.var.now))

    const obj = await c.env.FILES.get(
      file.r2Key,
      partial ? { range: { offset: start, length } } : {}
    )

    if (!obj) {
      console.error(
        JSON.stringify({ event: 'missing_object', key: file.r2Key })
      )
      throw fileNotFound('File content missing')
    }

    return new Response(obj.body, { status: partial ? 206 : 200, headers })
  })
  /** All or nothing per request; ids that are already gone are ignored. */
  .post(
    '/s/:code/files/delete',
    uploadAccess,
    valid('json', deleteFilesSchema),
    async (c) => {
      const { share, db } = c.var
      const { dir, ...body } = c.req.valid('json')
      const ids = JSON.stringify(body.ids)
      const uploader = await currentUploader(c)
      const userId = share.user?.id ?? null

      // EXTERNAL: D1 allows 100 bound parameters per statement, so the ids travel as one JSON value.
      const selected = and(
        eq(files.folderId, share.folder.id),
        sql`${files.id} IN (SELECT value FROM json_each(${ids}))`
      )

      const own = or(
        uploader ? eq(files.uploader, uploader) : undefined,
        userId ? eq(files.uploadedByUserId, userId) : undefined
      )

      const team = share.viewer.kind === 'team'

      if (!team) {
        const [foreign] = own
          ? await db
              .select({ id: files.id })
              .from(files)
              .where(and(selected, sql`(${own}) IS NOT TRUE`))
              .limit(1)
          : []

        if (!own || foreign) {
          throw new ApiError(403, 'FILE_NOT_YOURS', 'Uploaded by somebody else')
        }
      }

      const rows = await db
        .delete(files)
        .where(and(selected, team ? undefined : own))
        .returning({ r2Key: files.r2Key, path: files.path })

      if (rows.length > 0) {
        const left = rows.map((r) =>
          dirName(dir && isUnderPrefix(r.path, dir) ? dir : r.path)
        )

        await keepDirs(db, share.folder.id, [...new Set(left)]).run()
        c.executionCtx.waitUntil(c.env.FILES.delete(rows.map((r) => r.r2Key)))
      }

      return c.body(null, 204)
    }
  )
  .get('/s/:code/zip', valid('query', zipQuerySchema), async (c) =>
    c.json(await handleZipManifest(c, c.var.share))
  )
  .get('/s/:code/zip/:index', async (c) => {
    const index = Number(c.req.param('index'))

    if (!Number.isSafeInteger(index) || index < 1) {
      throw new ApiError(404, 'ZIP_ARCHIVE_NOT_FOUND', 'No such archive')
    }

    return handleZipDownload(c, c.var.share, index)
  })
