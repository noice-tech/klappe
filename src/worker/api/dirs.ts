/**
 * Folders inside a shared folder: create, rename or move, delete, and moving files between them. What
 * each route needs is decided by `manage` and `uploadAccess` only.
 */
import { Hono } from 'hono'
import { createMiddleware } from 'hono/factory'
import { foldPath } from '../../shared/paths'
import {
  createDirSchema,
  deleteDirSchema,
  moveDirSchema,
  moveFilesSchema
} from '../../shared/schemas'
import type { ShareEnv } from '../env'
import { shareAccess, uploadAccess } from '../lib/access'
import { createDir, deleteDir, moveDir, moveFiles } from '../lib/dirs'
import { ApiError } from '../lib/errors'
import { valid } from '../lib/validate'

/** Rename, move and delete folders, and move files: owners and team members. */
const manage = createMiddleware<ShareEnv>(async (c, next) => {
  if (c.var.share.viewer.kind !== 'team') {
    throw new ApiError(
      403,
      'FORBIDDEN',
      'Only an owner or a team member can do this'
    )
  }

  await next()
})

export const dirRoutes = new Hono<ShareEnv>()
  .use('/s/:code/dirs', shareAccess)
  .use('/s/:code/dirs/*', shareAccess)
  .use('/s/:code/files/move', shareAccess)
  .post(
    '/s/:code/dirs',
    uploadAccess,
    valid('json', createDirSchema),
    async (c) => {
      await createDir(c.var.db, c.var.share.folder.id, c.req.valid('json').path)

      return c.body(null, 204)
    }
  )
  .post(
    '/s/:code/dirs/move',
    manage,
    valid('json', moveDirSchema),
    async (c) => {
      const { from, to } = c.req.valid('json')

      if (foldPath(to).startsWith(`${foldPath(from)}/`)) {
        throw new ApiError(
          400,
          'DIR_INTO_ITSELF',
          'A folder cannot be moved into itself'
        )
      }

      await moveDir(c.var.db, c.var.share.folder.id, from, to, c.var.now)

      return c.body(null, 204)
    }
  )
  /** One chunk of files per request. `remaining` counts files that came in since the caller looked. */
  .post(
    '/s/:code/dirs/delete',
    manage,
    valid('json', deleteDirSchema),
    async (c) => {
      const { path, ids } = c.req.valid('json')
      const { db, now, share } = c.var

      const { r2Keys, remaining } = await deleteDir(
        db,
        share.folder.id,
        path,
        ids,
        now
      )

      if (r2Keys.length > 0) {
        c.executionCtx.waitUntil(c.env.FILES.delete(r2Keys))
      }

      return c.json({ remaining })
    }
  )
  .post(
    '/s/:code/files/move',
    manage,
    valid('json', moveFilesSchema),
    async (c) => {
      const { ids, to } = c.req.valid('json')
      await moveFiles(c.var.db, c.var.share.folder.id, ids, to)

      return c.body(null, 204)
    }
  )
