/**
 * Owner folder management: list, create, update, delete, regenerate code, delete a file.
 */
import { and, desc, eq } from 'drizzle-orm'
import { Hono } from 'hono'
import { newCode, newId } from '../../shared/ids'
import { dirName } from '../../shared/paths'
import {
  createFolderSchema,
  updateFolderSchema,
  type ExpiryInput
} from '../../shared/schemas'
import { slugify } from '../../shared/slug'
import {
  files,
  folders,
  incompleteCount,
  toFolderSummary,
  type Db
} from '../db'
import type { OwnerEnv } from '../env'
import { ownerOnly } from '../lib/access'
import { keepDirs } from '../lib/dirs'
import { ApiError, errorMessage } from '../lib/errors'
import { valid } from '../lib/validate'

const DAY_MS = 86_400_000
const CODE_ATTEMPTS = 4

const folderNotFound = () => new ApiError(404, 'NOT_FOUND', 'Folder not found')

/** expires_at for an ExpiryInput; null = never. A creation date must lie in the future. */
function expiresAt(e: ExpiryInput, now: number, allowPast: boolean) {
  switch (e.kind) {
    case 'never':
      return null
    case 'days':
      return now + e.days * DAY_MS
    case 'date':
      if (!allowPast && e.at <= now) {
        throw new ApiError(
          400,
          'BAD_REQUEST',
          'Expiry date must be in the future',
          {
            field: 'expiry.at'
          }
        )
      }

      return e.at
  }
}

/** Retry an insert/update that drew an already used random code. */
async function withFreshCode<T>(run: (code: string) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run(newCode())
    } catch (e) {
      if (
        attempt >= CODE_ATTEMPTS ||
        !errorMessage(e).includes('UNIQUE constraint failed: folders.code')
      ) {
        throw e
      }
    }
  }
}

async function summary(db: Db, folderId: string, now: number) {
  const [row] = await db
    .select({ folder: folders, incomplete: incompleteCount })
    .from(folders)
    .where(eq(folders.id, folderId))

  if (!row) {
    throw folderNotFound()
  }

  return toFolderSummary(row.folder, row.incomplete, now)
}

export const folderRoutes = new Hono<OwnerEnv>()
  .use('/admin/folders', ownerOnly)
  .use('/admin/folders/*', ownerOnly)
  .get('/admin/folders', async (c) => {
    const rows = await c.var.db
      .select({ folder: folders, incomplete: incompleteCount })
      .from(folders)
      .orderBy(desc(folders.lastActivityAt), desc(folders.createdAt))

    return c.json({
      folders: rows.map((r) =>
        toFolderSummary(r.folder, r.incomplete, c.var.now)
      )
    })
  })
  .post('/admin/folders', valid('json', createFolderSchema), async (c) => {
    const body = c.req.valid('json')
    const { now, settings } = c.var

    const folder = await withFreshCode(async (code) => {
      const [row] = await c.var.db
        .insert(folders)
        .values({
          id: newId(),
          code,
          name: body.name,
          slug: slugify(body.name),
          showSlug: body.showSlug,
          expiresAt: body.expiry
            ? expiresAt(body.expiry, now, false)
            : settings.defaultExpiryDays === null
              ? null
              : now + settings.defaultExpiryDays * DAY_MS,
          quotaBytes: body.quotaBytes ?? settings.defaultQuotaBytes,
          anyoneWithLink: body.anyoneWithLink,
          createdAt: now,
          lastActivityAt: now,
          createdByUserId: c.var.user.id
        })
        .returning()

      return row!
    })

    return c.json(toFolderSummary(folder, 0, now), 201)
  })
  .get('/admin/folders/:folderId', async (c) =>
    c.json(await summary(c.var.db, c.req.param('folderId'), c.var.now))
  )
  .patch(
    '/admin/folders/:folderId',
    valid('json', updateFolderSchema),
    async (c) => {
      const body = c.req.valid('json')
      const id = c.req.param('folderId')

      const changes = {
        ...(body.name !== undefined && {
          name: body.name,
          slug: slugify(body.name)
        }),
        ...(body.showSlug !== undefined && { showSlug: body.showSlug }),
        ...(body.expiry && {
          expiresAt: expiresAt(body.expiry, c.var.now, true)
        }),
        ...(body.quotaBytes !== undefined && { quotaBytes: body.quotaBytes }),
        ...(body.anyoneWithLink !== undefined && {
          anyoneWithLink: body.anyoneWithLink
        })
      }

      if (Object.keys(changes).length > 0) {
        await c.var.db.update(folders).set(changes).where(eq(folders.id, id))
      }

      return c.json(await summary(c.var.db, id, c.var.now))
    }
  )
  .delete('/admin/folders/:folderId', async (c) => {
    const deleted = await c.var.db
      .delete(folders)
      .where(eq(folders.id, c.req.param('folderId')))
      .returning({ id: folders.id })

    if (deleted.length === 0) {
      throw folderNotFound()
    }

    return c.body(null, 204)
  })
  .post('/admin/folders/:folderId/regenerate-code', async (c) => {
    const id = c.req.param('folderId')

    await withFreshCode((code) =>
      c.var.db.update(folders).set({ code }).where(eq(folders.id, id))
    )

    return c.json(await summary(c.var.db, id, c.var.now))
  })
  .delete('/admin/folders/:folderId/files/:fileId', async (c) => {
    const [row] = await c.var.db
      .delete(files)
      .where(
        and(
          eq(files.id, c.req.param('fileId')),
          eq(files.folderId, c.req.param('folderId'))
        )
      )
      .returning({ r2Key: files.r2Key, path: files.path })

    if (!row) {
      throw new ApiError(404, 'FILE_NOT_FOUND', 'File not found')
    }

    await keepDirs(c.var.db, c.req.param('folderId'), [dirName(row.path)]).run()
    c.executionCtx.waitUntil(c.env.FILES.delete(row.r2Key))

    return c.body(null, 204)
  })
