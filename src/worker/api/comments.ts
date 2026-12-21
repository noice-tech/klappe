/**
 * Timecoded comments on a video. Everybody who can open the folder reads them; writing needs an account with
 * access to the folder, so somebody who only has the open link cannot write, signed in or not. A comment is
 * only ever found through its folder and its file.
 */
import { and, asc, eq, sql } from 'drizzle-orm'
import { Hono } from 'hono'
import { createMiddleware } from 'hono/factory'
import type { CommentDto, CommentListDto } from '../../shared/api'
import { newId } from '../../shared/ids'
import { addCommentSchema, editCommentSchema } from '../../shared/schemas'
import {
  activityBump,
  comments,
  files,
  uploaderAccount,
  user,
  type Comment,
  type Db,
  type FileWithUploader,
  type ShareContext
} from '../db'
import type { ShareEnv } from '../env'
import { shareAccess } from '../lib/access'
import { ApiError } from '../lib/errors'
import { actingAs, toAccountDto } from '../lib/uploader'
import { valid } from '../lib/validate'

const mayComment = ({ viewer }: ShareContext) => viewer.kind !== 'link'

const commentAccess = createMiddleware<ShareEnv>(async (c, next) => {
  if (!mayComment(c.var.share)) {
    throw new ApiError(403, 'FORBIDDEN', 'Only people with access can comment')
  }

  await next()
})

/** Every query goes through this, so comments with another visibility cannot reach anybody by accident. */
const visible = eq(comments.visibility, 'all')

const fileIn = ({ folder }: ShareContext, fileId: string) =>
  and(eq(files.id, fileId), eq(files.folderId, folder.id))

const isOwn = (comment: Comment, { user }: ShareContext) =>
  user !== null && comment.userId === user.id

const notFound = () =>
  new ApiError(404, 'COMMENT_NOT_FOUND', 'Comment not found')

function toCommentDto(
  comment: Comment,
  account: FileWithUploader['account'],
  share: ShareContext
): CommentDto {
  const own = isOwn(comment, share)

  return {
    id: comment.id,
    timecodeMs: comment.timecodeMs,
    body: comment.body,
    author: toAccountDto(comment.writtenAs, account, own, share),
    createdAt: comment.createdAt,
    edited: comment.updatedAt > comment.createdAt,
    canEdit: own && mayComment(share),
    canDelete: share.viewer.kind === 'team' || (own && mayComment(share))
  }
}

async function findComment(
  db: Db,
  share: ShareContext,
  fileId: string,
  commentId: string
): Promise<Comment> {
  const [found] = await db
    .select({ comment: comments })
    .from(comments)
    .innerJoin(files, eq(files.id, comments.fileId))
    .where(and(fileIn(share, fileId), eq(comments.id, commentId), visible))

  if (!found) {
    throw notFound()
  }

  return found.comment
}

const rowOf = ({ fileId, id }: Comment) =>
  and(eq(comments.fileId, fileId), eq(comments.id, id))

export const commentRoutes = new Hono<ShareEnv>()
  .use('/s/:code/files/:fileId/comments/*', shareAccess)
  .get('/s/:code/files/:fileId/comments', async (c) => {
    const { db, share } = c.var

    const rows = await db
      .select({ comment: comments, account: uploaderAccount })
      .from(files)
      .leftJoin(comments, and(eq(comments.fileId, files.id), visible))
      .leftJoin(user, eq(user.id, comments.userId))
      .where(fileIn(share, c.req.param('fileId')))
      .orderBy(
        asc(comments.timecodeMs),
        asc(comments.createdAt),
        asc(comments.id)
      )

    if (rows.length === 0) {
      throw new ApiError(404, 'FILE_NOT_FOUND', 'File not found')
    }

    const list: CommentListDto = {
      comments: rows.flatMap(({ comment, account }) =>
        comment ? [toCommentDto(comment, account, share)] : []
      ),
      canComment: mayComment(share)
    }

    return c.json(list)
  })
  .post(
    '/s/:code/files/:fileId/comments',
    commentAccess,
    valid('json', addCommentSchema),
    async (c) => {
      const { db, now, share } = c.var
      const { timecodeMs, body } = c.req.valid('json')

      /** In one statement: the file may be deleted at the same moment. */
      const [comment] = await db
        .insert(comments)
        .select(
          db
            .select({
              id: sql<string>`${newId()}`.as('id'),
              fileId: files.id,
              userId: sql<string>`${share.user!.id}`.as('user_id'),
              writtenAs: sql<Comment['writtenAs']>`${actingAs(share.user)}`.as(
                'written_as'
              ),
              timecodeMs: sql<number>`${timecodeMs}`.as('timecode_ms'),
              body: sql<string>`${body}`.as('body'),
              visibility: sql<'all'>`'all'`.as('visibility'),
              createdAt: sql<number>`${now}`.as('created_at'),
              updatedAt: sql<number>`${now}`.as('updated_at')
            })
            .from(files)
            .where(fileIn(share, c.req.param('fileId')))
        )
        .returning()

      if (!comment) {
        throw new ApiError(404, 'FILE_NOT_FOUND', 'File not found')
      }

      c.executionCtx.waitUntil(activityBump(db, share.folder.id, now))

      return c.json(toCommentDto(comment, share.user, share), 201)
    }
  )
  .patch(
    '/s/:code/files/:fileId/comments/:commentId',
    commentAccess,
    valid('json', editCommentSchema),
    async (c) => {
      const { db, now, share } = c.var
      const { fileId, commentId } = c.req.param()
      const found = await findComment(db, share, fileId, commentId)

      if (!isOwn(found, share)) {
        throw new ApiError(403, 'FORBIDDEN', 'Written by somebody else')
      }

      const [comment] = await db
        .update(comments)
        .set({ body: c.req.valid('json').body, updatedAt: now })
        .where(rowOf(found))
        .returning()

      if (!comment) {
        throw notFound()
      }

      return c.json(toCommentDto(comment, share.user, share))
    }
  )
  .delete(
    '/s/:code/files/:fileId/comments/:commentId',
    commentAccess,
    async (c) => {
      const { db, share } = c.var
      const { fileId, commentId } = c.req.param()
      const found = await findComment(db, share, fileId, commentId)

      if (share.viewer.kind !== 'team' && !isOwn(found, share)) {
        throw new ApiError(403, 'FORBIDDEN', 'Written by somebody else')
      }

      await db.delete(comments).where(rowOf(found))

      return c.body(null, 204)
    }
  )
