/**
 * The comments on a video, next to the player or below it on narrow screens: writing one, and the list in the
 * order of the video. Without a player (this browser cannot play the file) only the comments there are.
 */
import { useQuery } from '@tanstack/preact-query'
import type { JSX } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { CommentDto } from '../../../shared/api'
import { t } from '../../i18n'
import { api } from '../../lib/api-client'
import { errorCodeOf, errorText } from '../../lib/errors'
import { formatTimecode } from '../../lib/format'
import { commentDeleted, commentsQuery } from '../../queries/comments'
import { handleOwnerError } from '../../state/session'
import { ConfirmDialog } from '../confirm-dialog'
import { Delayed } from '../delayed'
import { Icon } from '../icon'
import { btnSm, credit, field, h2 } from '../ui'
import { CommentForm, NO_DRAFT } from './comment-form'
import { CommentItem } from './comment-item'
import type { Player } from './video-player'

export interface CommentsPanelProps {
  code: string
  fileId: string
  /** null while there is none on screen. */
  player: Player | null
  /** Something is written that is not saved yet. */
  onUnsaved: (unsaved: boolean) => void
}

export function CommentsPanel({
  code,
  fileId,
  player,
  onUnsaved
}: CommentsPanelProps): JSX.Element | null {
  const { data, error, refetch } = useQuery(commentsQuery(code, fileId))
  const [draft, setDraft] = useState(NO_DRAFT)
  const [editing, setEditing] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<CommentDto | null>(null)
  const [added, setAdded] = useState<CommentDto | null>(null)
  const titleRef = useRef<HTMLHeadingElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  const unsaved =
    draft.text.trim() !== '' ||
    data?.comments.some((c) => c.id === editing) === true

  useEffect(() => {
    onUnsaved(unsaved)

    return () => onUnsaved(false)
  }, [unsaved])

  /** Only the list itself scrolls: where it does not, the player stays in view. */
  useEffect(() => {
    const list = listRef.current
    const item = list?.querySelector(`[data-id="${added?.id}"]`)

    if (list && item) {
      list.scrollTop +=
        item.getBoundingClientRect().top - list.getBoundingClientRect().top
    }
  }, [added])

  const remove = async ({ id }: CommentDto) => {
    try {
      await api.deleteComment(code, fileId, id)
    } catch (e) {
      if (handleOwnerError(e)) {
        return
      }

      if (errorCodeOf(e) !== 'COMMENT_NOT_FOUND') {
        throw e
      }
    }

    setDeleting(null)
    commentDeleted(code, fileId, id)
  }

  if (!player && !data?.comments.length) {
    return null
  }

  return (
    <section
      aria-label={t('comments.title')}
      class={player ? 'relative lg:min-h-96' : 'pt-6'}
      data-testid="comments"
    >
      <div
        class={`flex flex-col gap-4 ${player ? 'lg:absolute lg:inset-0' : ''}`}
      >
        <h3 ref={titleRef} class={h2}>
          {t('comments.title')}
        </h3>
        {player && data?.canComment && (
          <CommentForm
            code={code}
            fileId={fileId}
            player={player}
            draft={draft}
            onDraft={setDraft}
            onAdded={setAdded}
          />
        )}
        {data && !data.canComment && (
          <p class={field.hint} data-testid="comments-read-only">
            {t('comments.readOnly')}
          </p>
        )}
        {data ? (
          data.comments.length === 0 ? (
            <p class={credit} data-testid="comments-empty">
              {t('comments.empty')}
            </p>
          ) : (
            <ul
              role="list"
              ref={listRef}
              class={`divide-y divide-line ${player ? 'lg:-mx-1 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:px-1 lg:pt-1' : ''}`}
            >
              {data.comments.map((comment) => (
                <CommentItem
                  key={comment.id}
                  code={code}
                  fileId={fileId}
                  comment={comment}
                  editing={editing === comment.id}
                  onEdit={(on) => setEditing(on ? comment.id : null)}
                  onDelete={() => setDeleting(comment)}
                  onJump={player?.jump}
                />
              ))}
            </ul>
          )
        ) : error ? (
          <div class="flex flex-col items-start gap-2" role="alert">
            <p class={field.error}>
              <Icon name="exclamation-triangle" class="fill-danger" />
              {errorText(errorCodeOf(error))}
            </p>
            <button
              type="button"
              class={btnSm.secondary}
              onClick={() => void refetch()}
            >
              {t('common.retry')}
            </button>
          </div>
        ) : (
          <Delayed>
            <p class={credit} data-testid="loading">
              {t('common.loading')}
            </p>
          </Delayed>
        )}
        <p role="status" class="sr-only">
          {added &&
            t('comments.added', {
              time: formatTimecode(added.timecodeMs / 1000)
            })}
        </p>
      </div>
      {deleting && (
        <ConfirmDialog
          title={t('comments.deleteTitle')}
          body={t('comments.deleteBody')}
          confirmLabel={t('files.delete')}
          onCancel={() => setDeleting(null)}
          fallbackFocus={() => titleRef.current}
          onConfirm={() => remove(deleting)}
        />
      )}
    </section>
  )
}
