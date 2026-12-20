/**
 * Uploads (the browser side is the Uppy plugin in src/web/upload). D1 is the authority on which
 * parts are done. A part's bytes stream straight into R2 (no per-byte work: the Free plan allows
 * 10 ms CPU), and R2's ETag for it, the MD5 of what it stored, must equal the browser's MD5.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lt, or } from 'drizzle-orm'
import type { Context } from 'hono'
import { Hono } from 'hono'
import type { FileDto, UploadSessionDto } from '../../shared/api'
import {
  ACTIVITY_DEBOUNCE_MS,
  partCountFor,
  partLength,
  partSizeFor
} from '../../shared/constants'
import { newId } from '../../shared/ids'
import {
  ancestorDirs,
  foldedCopySuffixRange,
  foldedDirRange,
  foldPath,
  validatePath,
  withCopySuffix
} from '../../shared/paths'
import {
  completeUploadSchema,
  initUploadSchema,
  partHeadersSchema
} from '../../shared/schemas'
import {
  activityBump,
  files,
  filesWithUploader,
  folderDirs,
  r2Keys,
  statement,
  toFileDto,
  uploadParts,
  uploads,
  type Db,
  type ShareContext,
  type Upload
} from '../db'
import type { ShareEnv } from '../env'
import { shareAccess, uploadAccess } from '../lib/access'
import { checkUploadPath } from '../lib/dirs'
import { ApiError, errorMessage, r2ErrorCode } from '../lib/errors'
import {
  batchUpload,
  notificationsActive,
  openBatchId
} from '../lib/notifications'
import { currentUploader, ensureUploader, uploadedAs } from '../lib/uploader'
import { valid } from '../lib/validate'

const INIT_ATTEMPTS = 3
const MAX_MISSING_LISTED = 50
const R2_NO_SUCH_UPLOAD = 10024
const R2_BAD_DIGEST = 10037
const OCTET = { httpMetadata: { contentType: 'application/octet-stream' } }

const uploadNotFound = () =>
  new ApiError(404, 'UPLOAD_NOT_FOUND', 'Upload session not found')

const storageError = (what: string) =>
  new ApiError(502, 'STORAGE_ERROR', `Storage error during ${what}`)

const hashMismatch = (n: number) =>
  new ApiError(422, 'PART_HASH_MISMATCH', `Part ${n} does not match its MD5`)

let warnedNonMd5Etag = false

/** Throws PART_HASH_MISMATCH when R2's part ETag (MD5 of the stored bytes) differs from the browser's. */
export function checkPartEtag(r2Etag: string, md5: string, n: number): void {
  const etag = r2Etag.replace(/"/g, '').toLowerCase()

  if (/^[0-9a-f]{32}$/.test(etag)) {
    if (etag !== md5) {
      throw hashMismatch(n)
    }
  } else if (!warnedNonMd5Etag) {
    // EXTERNAL: local emulators return random part ETags; real R2 returns the MD5.
    warnedNonMd5Etag = true
    console.warn('R2 part ETag is not an MD5; parts are checked by length only')
  }
}

/**
 * Unfinished uploads this person may continue or cancel. Whoever sends the missing parts decides what the
 * file holds, so an upload that shows somebody's account stays with them and the team. Uploads made
 * without signing in are open to everybody who may upload here, those of a removed person only to the team.
 */
export const resumableBy = ({ viewer, user }: ShareContext) =>
  viewer.kind === 'team'
    ? undefined
    : or(
        isNull(uploads.uploadedAs),
        user ? eq(uploads.uploadedByUserId, user.id) : undefined
      )

async function toSession(db: Db, u: Upload): Promise<UploadSessionDto> {
  const parts = await db
    .select({ partNumber: uploadParts.partNumber, crc32: uploadParts.crc32 })
    .from(uploadParts)
    .where(and(eq(uploadParts.uploadId, u.id), eq(uploadParts.state, 'done')))
    .orderBy(asc(uploadParts.partNumber))

  return {
    id: u.id,
    path: u.path,
    clientPath: u.clientPath,
    renamed: u.path !== u.clientPath,
    size: u.size,
    partSize: u.partSize,
    partCount: u.partCount,
    parts
  }
}

/**
 * Target path for a new upload of `p`: `p` itself, or "name (n).ext" when a file, an unfinished upload
 * or a directory already uses it (case-insensitively). A parent folder that is a file is an error.
 */
async function targetPath(
  db: Db,
  folderId: string,
  p: string
): Promise<string> {
  const ancestors = ancestorDirs(p).map(foldPath)
  const [dirLo, dirHi] = foldedDirRange(p)
  const [sufLo, sufHi] = foldedCopySuffixRange(p)

  const hits = (t: typeof files | typeof uploads | typeof folderDirs) =>
    [
      db
        .select({ p: t.pathFold })
        .from(t)
        .where(
          and(
            eq(t.folderId, folderId),
            inArray(t.pathFold, [foldPath(p), ...ancestors])
          )
        ),
      db
        .select({ p: t.pathFold })
        .from(t)
        .where(
          and(
            eq(t.folderId, folderId),
            or(
              and(gte(t.pathFold, dirLo), lt(t.pathFold, dirHi)),
              and(gte(t.pathFold, sufLo), lt(t.pathFold, sufHi))
            )
          )
        )
        .limit(1000)
    ] as const

  const [fileHits, uploadHits, dirHits] = await Promise.all([
    Promise.all(hits(files)),
    Promise.all(hits(uploads)),
    Promise.all(hits(folderDirs))
  ])

  const taken = new Set([...fileHits[0], ...uploadHits[0]].map((r) => r.p))

  if (ancestors.some((x) => taken.has(x))) {
    throw new ApiError(
      400,
      'INVALID_PATH',
      'A parent folder of this path is an existing file',
      {
        reason: 'dir_file_clash'
      }
    )
  }

  for (const { p: dir } of dirHits[0]) {
    taken.add(dir)
  }

  const nearby = [...fileHits[1], ...uploadHits[1], ...dirHits[1]].map(
    (r) => r.p
  )

  if (!taken.has(foldPath(p)) && !nearby.some((x) => x >= dirLo && x < dirHi)) {
    return p
  }

  const occupied = new Set(
    nearby.map((x) => {
      const slash = x.indexOf('/', sufLo.length)

      return slash < 0 ? x : x.slice(0, slash)
    })
  )

  for (let n = 2; ; n++) {
    const candidate = withCopySuffix(p, n)

    if (!occupied.has(foldPath(candidate))) {
      const reason = validatePath(candidate)

      if (reason) {
        throw new ApiError(
          400,
          'INVALID_PATH',
          `Renamed path is invalid (${reason})`,
          { reason }
        )
      }

      return candidate
    }
  }
}

/**
 * Turn an active session into a file (in one batch; a concurrent completion yields its file). When its
 * folder was renamed or its account removed since `u` was read, nothing happens and it runs again.
 */
async function finish(
  c: Context<ShareEnv>,
  u: Upload,
  crc32: number
): Promise<FileDto> {
  const { db, share } = c.var
  const d1 = c.env.DB
  const id = newId()
  /** Not when the request began: the part it carried may have taken minutes. */
  const now = Date.now()
  const notify = notificationsActive(c.env, share.settings)

  const completion = d1.batch([
    d1
      .prepare(
        "UPDATE uploads SET status = 'completed' WHERE id = ? AND status = 'active' AND path = ?"
      )
      .bind(u.id, u.path),
    ...(notify ? [batchUpload(d1, u, new URL(c.req.url).origin, now)] : []),
    d1
      .prepare("DELETE FROM uploads WHERE id = ? AND status = 'completed'")
      .bind(u.id),
    // EXTERNAL: SQLite changes() counts only rows of the previous statement, not trigger/cascade rows.
    d1
      .prepare(
        `INSERT INTO files (id, folder_id, path, path_fold, size, crc32, last_modified, r2_key,
           uploaded_by_user_id, uploaded_as, uploader, uploader_name, renamed_from, created_at,
           notification_batch_id)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${openBatchId.sql} WHERE changes() = 1`
      )
      .bind(
        id,
        u.folderId,
        u.path,
        u.pathFold,
        u.size,
        crc32,
        u.lastModified,
        u.r2Key,
        u.uploadedByUserId,
        u.uploadedAs,
        u.uploader,
        u.uploaderName,
        u.path === u.clientPath ? null : u.clientPath,
        now,
        ...openBatchId.params(u, notify)
      ),
    d1
      .prepare(
        'UPDATE folders SET last_activity_at = ? WHERE id = ? AND last_activity_at < ?'
      )
      .bind(now, u.folderId, now - ACTIVITY_DEBOUNCE_MS)
  ])

  try {
    await completion
  } catch (e) {
    if (!errorMessage(e).includes('FOREIGN KEY constraint failed')) {
      throw e
    }
  }

  const [file] = await filesWithUploader(db).where(eq(files.r2Key, u.r2Key))

  if (!file) {
    const [changed] = await db
      .select()
      .from(uploads)
      .where(and(eq(uploads.id, u.id), eq(uploads.status, 'active')))

    if (changed) {
      return finish(c, changed, crc32)
    }

    c.executionCtx.waitUntil(c.env.FILES.delete(u.r2Key))
    throw uploadNotFound()
  }

  return toFileDto(file, share, await currentUploader(c))
}

async function activeUpload(c: Context<ShareEnv>): Promise<Upload> {
  const [u] = await c.var.db
    .select()
    .from(uploads)
    .where(
      and(
        eq(uploads.id, c.req.param('uploadId') ?? ''),
        eq(uploads.folderId, c.var.share.folder.id),
        resumableBy(c.var.share)
      )
    )

  if (!u || u.status !== 'active') {
    throw uploadNotFound()
  }

  return u
}

/** The storage side is gone (R2 dropped the multipart upload): drop the session, client restarts. */
async function storageExpired(c: Context<ShareEnv>, u: Upload): Promise<never> {
  await c.var.db.delete(uploads).where(eq(uploads.id, u.id))
  throw new ApiError(
    410,
    'UPLOAD_STORAGE_EXPIRED',
    'The storage side of this upload expired'
  )
}

export const uploadRoutes = new Hono<ShareEnv>()
  .use('/s/:code/uploads', shareAccess, uploadAccess)
  .use('/s/:code/uploads/*', shareAccess, uploadAccess)
  /**
   * Start, resume or skip a file. Resumes the unfinished session of the same (path, size, mtime);
   * skips when a finished file of that path (or renamed from it) has the same size and mtime. With
   * `uploadId` the path may have changed since.
   */
  .post('/s/:code/uploads', valid('json', initUploadSchema), async (c) => {
    const { db, now, share } = c.var
    const folderId = share.folder.id

    const {
      clientPath,
      size,
      lastModified,
      uploaderName,
      uploadId = ''
    } = c.req.valid('json')

    const uploader = await ensureUploader(c)
    let mpu: R2MultipartUpload | null = null

    try {
      for (let attempt = 1; attempt <= INIT_ATTEMPTS; attempt++) {
        const [[resumable], [existing]] = await Promise.all([
          db
            .select()
            .from(uploads)
            .where(
              and(
                eq(uploads.folderId, folderId),
                or(
                  eq(uploads.id, uploadId),
                  eq(uploads.clientPath, clientPath)
                ),
                eq(uploads.size, size),
                eq(uploads.lastModified, lastModified),
                eq(uploads.status, 'active'),
                resumableBy(share)
              )
            )
            .orderBy(desc(eq(uploads.id, uploadId)))
            .limit(1),
          filesWithUploader(db)
            .where(
              and(
                eq(files.folderId, folderId),
                or(
                  eq(files.pathFold, foldPath(clientPath)),
                  eq(files.renamedFrom, clientPath),
                  eq(files.r2Key, r2Keys.file(folderId, uploadId))
                ),
                eq(files.size, size),
                eq(files.lastModified, lastModified)
              )
            )
            .limit(1)
        ])

        if (existing) {
          return c.json({
            action: 'skip' as const,
            file: toFileDto(existing, share, uploader)
          })
        }

        if (resumable) {
          await db
            .update(uploads)
            .set({ updatedAt: now })
            .where(eq(uploads.id, resumable.id))

          return c.json({
            action: 'upload' as const,
            upload: await toSession(db, resumable)
          })
        }

        const path = await targetPath(db, folderId, clientPath)
        const id = mpu ? mpu.key.slice(mpu.key.lastIndexOf('/') + 1) : newId()
        const partSize = partSizeFor(size)
        const partCount = partCountFor(size, partSize)

        if (partCount > 1 && !mpu) {
          mpu = await c.env.FILES.createMultipartUpload(
            r2Keys.file(folderId, id),
            OCTET
          )
        }

        const row = {
          id,
          folderId,
          path,
          pathFold: foldPath(path),
          clientPath,
          size,
          lastModified,
          partSize,
          partCount,
          r2Key: r2Keys.file(folderId, id),
          r2UploadId: mpu?.uploadId ?? null,
          uploadedByUserId: share.user?.id ?? null,
          uploadedAs: uploadedAs(share.user),
          uploader: share.user ? null : uploader,
          uploaderName: share.user ? null : (uploaderName ?? null),
          status: 'active' as const,
          doneParts: 0,
          doneBytes: 0,
          createdAt: now,
          updatedAt: now
        }

        try {
          await c.env.DB.batch([
            checkUploadPath(db, folderId, path),
            statement(db, db.insert(uploads).values(row))
          ])
        } catch (e) {
          if (
            /KLAPPE_PATH_TAKEN|UNIQUE constraint failed: uploads\.folder_id/.test(
              errorMessage(e)
            )
          ) {
            continue
          }

          throw e
        }

        mpu = null

        return c.json(
          { action: 'upload' as const, upload: await toSession(db, row) },
          201
        )
      }

      throw new ApiError(
        503,
        'INTERNAL',
        'Could not reserve a target path; retry',
        undefined,
        {
          'retry-after': '1'
        }
      )
    } finally {
      if (mpu) {
        c.executionCtx.waitUntil(mpu.abort())
      }
    }
  })
  /**
   * One part. A single-part upload is stored with one R2 put (R2 checks the MD5) and completed in the
   * same request; its part CRC-32 is the file's.
   */
  .put(
    '/s/:code/uploads/:uploadId/parts/:partNumber',
    valid('header', partHeadersSchema),
    async (c) => {
      const u = await activeUpload(c)
      const n = Number(c.req.param('partNumber'))

      const {
        'x-part-md5': md5,
        'x-part-crc32': crc32,
        'content-length': length
      } = c.req.valid('header')

      if (!Number.isInteger(n) || n < 1 || n > u.partCount) {
        throw new ApiError(
          400,
          'PART_OUT_OF_RANGE',
          `Part must be 1..${u.partCount}`
        )
      }

      const expected = partLength(u.size, n, u.partSize)

      if (length !== expected) {
        throw new ApiError(
          400,
          'PART_SIZE_MISMATCH',
          `Part ${n} must be ${expected} bytes`,
          {
            expected
          }
        )
      }

      const body = c.req.raw.body ?? new Uint8Array(0)

      if (u.r2UploadId === null) {
        try {
          await c.env.FILES.put(u.r2Key, body, { ...OCTET, md5 })
        } catch (e) {
          if (
            r2ErrorCode(e) === R2_BAD_DIGEST ||
            /digest|md5/i.test(errorMessage(e))
          ) {
            throw hashMismatch(n)
          }

          console.error('put failed', e)
          throw storageError('upload')
        }

        return c.json({ file: await finish(c, u, crc32) })
      }

      let etag: string

      try {
        etag = (
          await c.env.FILES.resumeMultipartUpload(
            u.r2Key,
            u.r2UploadId
          ).uploadPart(n, body)
        ).etag
      } catch (e) {
        if (r2ErrorCode(e) === R2_NO_SUCH_UPLOAD) {
          return storageExpired(c, u)
        }

        if (r2ErrorCode(e) === null) {
          throw new ApiError(400, 'BAD_REQUEST', 'The request body ended early')
        }

        console.error('uploadPart failed', e)
        throw storageError('part upload')
      }

      checkPartEtag(etag, md5, n)

      const { db } = c.var
      /** Not when the request began: the part may have taken minutes, and this counts as the last progress. */
      const now = Date.now()

      await db.batch([
        db
          .insert(uploadParts)
          .values({
            uploadId: u.id,
            partNumber: n,
            state: 'done',
            size: expected,
            etag,
            crc32,
            completedAt: now
          })
          .onConflictDoUpdate({
            target: [uploadParts.uploadId, uploadParts.partNumber],
            set: { state: 'done', etag, crc32, completedAt: now }
          }),
        activityBump(db, u.folderId, now)
      ])

      return c.json({ partNumber: n })
    }
  )
  .post(
    '/s/:code/uploads/:uploadId/complete',
    valid('json', completeUploadSchema),
    async (c) => {
      const { db, share } = c.var
      const id = c.req.param('uploadId')

      const [[u], [done]] = await Promise.all([
        db
          .select()
          .from(uploads)
          .where(
            and(
              eq(uploads.id, id),
              eq(uploads.folderId, share.folder.id),
              resumableBy(share)
            )
          ),
        filesWithUploader(db).where(
          eq(files.r2Key, r2Keys.file(share.folder.id, id))
        )
      ])

      if (!u || u.status !== 'active') {
        if (done) {
          return c.json({
            file: toFileDto(done, share, await currentUploader(c))
          })
        }

        throw uploadNotFound()
      }

      const parts = await db
        .select({ partNumber: uploadParts.partNumber, etag: uploadParts.etag })
        .from(uploadParts)
        .where(
          and(eq(uploadParts.uploadId, u.id), eq(uploadParts.state, 'done'))
        )
        .orderBy(asc(uploadParts.partNumber))

      if (u.r2UploadId === null || parts.length !== u.partCount) {
        const have = new Set(parts.map((p) => p.partNumber))
        const missing: number[] = []

        for (
          let i = 1;
          i <= u.partCount && missing.length < MAX_MISSING_LISTED;
          i++
        ) {
          if (!have.has(i)) {
            missing.push(i)
          }
        }

        throw new ApiError(
          409,
          'PARTS_MISSING',
          `${u.partCount - parts.length} part(s) missing`,
          {
            missing
          }
        )
      }

      try {
        await c.env.FILES.resumeMultipartUpload(u.r2Key, u.r2UploadId).complete(
          parts.map((p) => ({ partNumber: p.partNumber, etag: p.etag! }))
        )
      } catch (e) {
        const head = await c.env.FILES.head(u.r2Key)

        if (head?.size !== u.size) {
          if (!head && r2ErrorCode(e) === R2_NO_SUCH_UPLOAD) {
            return storageExpired(c, u)
          }

          console.error('multipart complete failed', e)
          throw storageError('completion')
        }
      }

      return c.json({ file: await finish(c, u, c.req.valid('json').crc32) })
    }
  )
  .delete('/s/:code/uploads/:uploadId', async (c) => {
    const [row] = await c.var.db
      .delete(uploads)
      .where(
        and(
          eq(uploads.id, c.req.param('uploadId')),
          eq(uploads.folderId, c.var.share.folder.id),
          eq(uploads.status, 'active'),
          resumableBy(c.var.share)
        )
      )
      .returning({ r2Key: uploads.r2Key, r2UploadId: uploads.r2UploadId })

    if (row) {
      c.executionCtx.waitUntil(
        row.r2UploadId
          ? c.env.FILES.resumeMultipartUpload(row.r2Key, row.r2UploadId).abort()
          : c.env.FILES.delete(row.r2Key)
      )
    }

    return c.body(null, 204)
  })
