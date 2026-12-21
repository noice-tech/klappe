/**
 * Uploads in progress, polled by everybody who has the folder open. It must stay cheap: besides who is
 * asking, it reads the folder's row, its unfinished uploads and the few files the page waits for. With one
 * upload running that is about 10 D1 rows, so a page that polls for an hour costs 720 requests and about
 * 7,000 rows. The Free plan has 100,000 requests and 5 million rows read per day.
 */
import { and, asc, eq, inArray } from 'drizzle-orm'
import { Hono } from 'hono'
import type { UploadProgressDto } from '../../shared/api'
import { foldPath } from '../../shared/paths'
import { uploadProgressSchema } from '../../shared/schemas'
import {
  files,
  filesWithUploader,
  folders,
  toFileDto,
  uploaderAccount,
  uploads,
  user
} from '../db'
import type { ShareEnv } from '../env'
import { shareAccess } from '../lib/access'
import { currentUploader, toUploaderDto } from '../lib/uploader'
import { valid } from '../lib/validate'

export const progressRoutes = new Hono<ShareEnv>()
  .use('/s/:code/progress', shareAccess)
  /** A POST only because the paths can be too long for a URL. It changes nothing. */
  .post('/s/:code/progress', valid('json', uploadProgressSchema), async (c) => {
    const { share, db, now } = c.var
    const folderId = share.folder.id
    const uploader = await currentUploader(c)

    /** One batch, so an upload that finishes right now is either still an upload or already a file. */
    const [uploadRows, fileRows, [folder]] = await db.batch([
      db
        .select({ upload: uploads, account: uploaderAccount })
        .from(uploads)
        .leftJoin(user, eq(user.id, uploads.uploadedByUserId))
        .where(
          and(eq(uploads.folderId, folderId), eq(uploads.status, 'active'))
        )
        .orderBy(asc(uploads.path)),
      filesWithUploader(db).where(
        and(
          eq(files.folderId, folderId),
          inArray(files.pathFold, c.req.valid('json').waitingFor.map(foldPath))
        )
      ),
      db
        .select({ fileCount: folders.fileCount })
        .from(folders)
        .where(eq(folders.id, folderId))
    ])

    const progress: UploadProgressDto = {
      now,
      uploads: uploadRows.map(({ upload: u, account }) => {
        const by = toUploaderDto(u, account, share, uploader)

        return {
          ...(by.you && { id: u.id }),
          path: u.path,
          size: u.size,
          doneBytes: u.doneBytes,
          updatedAt: u.updatedAt,
          uploader: by
        }
      }),
      finished: fileRows.map((r) => toFileDto(r, share, uploader)),
      fileCount: folder?.fileCount ?? 0
    }

    return c.json(progress)
  })
