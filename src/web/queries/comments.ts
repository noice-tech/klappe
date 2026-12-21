/** The comments on one video, and what a change to them means for the cached data. */
import { queryOptions } from '@tanstack/preact-query'
import type { CommentDto } from '../../shared/api'
import { api } from '../lib/api-client'
import { queryClient } from './client'
import { shareQuery } from './share'

/** The key is not under ['share', code]: reloading or cancelling the folder view leaves the comments alone. */
export const commentsQuery = (code: string, fileId: string) =>
  queryOptions({
    queryKey: ['comments', code, fileId],
    queryFn: ({ signal }) => api.comments(code, fileId, signal),
    /** Others write too. */
    refetchOnMount: 'always'
  })

/** Like the server sorts them. */
const inOrder = (a: CommentDto, b: CommentDto) =>
  a.timecodeMs - b.timecodeMs ||
  a.createdAt - b.createdAt ||
  (a.id < b.id ? -1 : 1)

/** Shows a change at once, also in the folder's file list, and loads what others wrote since. */
function update(
  code: string,
  fileId: string,
  change: (comments: CommentDto[]) => CommentDto[]
): void {
  const { queryKey } = commentsQuery(code, fileId)

  const list = queryClient.setQueryData(
    queryKey,
    (cur) => cur && { ...cur, comments: change(cur.comments) }
  )

  if (list) {
    queryClient.setQueryData(
      shareQuery(code).queryKey,
      (view) =>
        view && {
          ...view,
          files: view.files.map((f) =>
            f.id === fileId ? { ...f, commentCount: list.comments.length } : f
          )
        }
    )
  }

  void queryClient.invalidateQueries({ queryKey })
}

/** Written or edited. */
export const commentSaved = (
  code: string,
  fileId: string,
  comment: CommentDto
): void =>
  update(code, fileId, (cur) =>
    [...cur.filter((c) => c.id !== comment.id), comment].sort(inOrder)
  )

export const commentDeleted = (
  code: string,
  fileId: string,
  id: string
): void => update(code, fileId, (cur) => cur.filter((c) => c.id !== id))
