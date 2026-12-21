/** One comment in the list next to the player: jump to its position, and edit or delete it where allowed. */
import type { JSX, TargetedEvent } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { CommentDto } from '../../../shared/api'
import { MAX_COMMENT_LENGTH } from '../../../shared/constants'
import { t } from '../../i18n'
import { api } from '../../lib/api-client'
import { uploaderLabel } from '../../lib/uploader-name'
import { errorCodeOf, errorText } from '../../lib/errors'
import { formatDateTime, formatDay, formatTimecode } from '../../lib/format'
import { commentSaved } from '../../queries/comments'
import { handleOwnerError } from '../../state/session'
import { restoreLostFocus } from '../dialog'
import { Icon } from '../icon'
import { IconButton } from '../icon-button'
import { body, btnSm, credit, field, touchTarget } from '../ui'
import { submitOnModEnter } from './comment-form'

export interface CommentItemProps {
  code: string
  fileId: string
  comment: CommentDto
  editing: boolean
  onEdit: (editing: boolean) => void
  onDelete: () => void
  /** Missing while there is no player to jump in. */
  onJump?: (seconds: number) => void
}

export function CommentItem({
  code,
  fileId,
  comment,
  editing,
  onEdit,
  onDelete,
  onJump
}: CommentItemProps): JSX.Element {
  const editRef = useRef<HTMLButtonElement>(null)
  const time = formatTimecode(comment.timecodeMs / 1000)

  const closeEditor = () => {
    onEdit(false)
    restoreLostFocus(() => editRef.current)
  }

  return (
    <li
      class="flex flex-col gap-1 py-3 first:pt-0"
      data-testid="comment"
      data-id={comment.id}
    >
      <div class="flex items-start gap-2">
        {onJump ? (
          <button
            type="button"
            class={`${btnSm.secondary} shrink-0 tabular-nums`}
            aria-label={t('comments.jump', { time })}
            onClick={() => onJump(comment.timecodeMs / 1000)}
            data-testid="comment-jump"
          >
            <span class={touchTarget} aria-hidden="true" />
            {time}
          </button>
        ) : (
          <span class={`${credit} shrink-0 tabular-nums`}>{time}</span>
        )}
        <p
          class={`${credit} min-w-0 flex-1 [overflow-wrap:anywhere] sm:py-0.5`}
        >
          <span class="font-medium text-ink" data-testid="comment-author">
            {uploaderLabel(comment.author)}
          </span>
          <span aria-hidden="true"> · </span>
          <time
            class="whitespace-nowrap"
            dateTime={new Date(comment.createdAt).toISOString()}
            title={formatDateTime(comment.createdAt)}
          >
            {formatDay(comment.createdAt)}
          </time>
          {comment.edited && (
            <>
              <span aria-hidden="true"> · </span>
              {t('comments.edited')}
            </>
          )}
        </p>
        {!editing && (comment.canEdit || comment.canDelete) && (
          <div class="-my-1.5 flex gap-2 sm:my-0 sm:gap-0">
            {comment.canEdit && (
              <IconButton
                icon="pencil"
                label={t('comments.edit', { time })}
                buttonRef={editRef}
                onClick={() => onEdit(true)}
                testid="comment-edit"
              />
            )}
            {comment.canDelete && (
              <IconButton
                icon="trash"
                label={t('comments.delete', { time })}
                onClick={onDelete}
                testid="comment-delete"
              />
            )}
          </div>
        )}
      </div>
      {editing ? (
        <CommentEditor
          code={code}
          fileId={fileId}
          comment={comment}
          onClose={closeEditor}
        />
      ) : (
        <p
          dir="auto"
          class={`${body} whitespace-pre-wrap text-ink [overflow-wrap:anywhere]`}
          data-testid="comment-body"
        >
          {comment.body}
        </p>
      )}
    </li>
  )
}

function CommentEditor({
  code,
  fileId,
  comment,
  onClose
}: {
  code: string
  fileId: string
  comment: CommentDto
  onClose: () => void
}): JSX.Element {
  const [text, setText] = useState(comment.body)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => inputRef.current?.focus(), [])

  const save = async (e: TargetedEvent<HTMLFormElement>) => {
    e.preventDefault()

    if (busy || text.trim() === '') {
      return
    }

    setBusy(true)
    setError(null)

    try {
      commentSaved(
        code,
        fileId,
        await api.editComment(code, fileId, comment.id, text)
      )
      onClose()
    } catch (err) {
      if (!handleOwnerError(err)) {
        setError(errorText(errorCodeOf(err)))
        setBusy(false)
      }
    }
  }

  return (
    <form class="flex flex-col gap-2" onSubmit={save}>
      <textarea
        ref={inputRef}
        dir="auto"
        rows={3}
        maxLength={MAX_COMMENT_LENGTH}
        class={field.input}
        aria-label={t('comments.editLabel')}
        value={text}
        onInput={(e) => setText(e.currentTarget.value)}
        onKeyDown={submitOnModEnter}
        data-testid="comment-edit-text"
      />
      {error && (
        <p class={field.error} role="alert">
          <Icon name="exclamation-triangle" class="fill-danger" />
          {error}
        </p>
      )}
      <div class="flex justify-end gap-2">
        <button
          type="button"
          class={btnSm.ghost}
          onClick={onClose}
          disabled={busy}
        >
          {t('common.cancel')}
        </button>
        <button
          type="submit"
          class={btnSm.primary}
          disabled={busy || text.trim() === ''}
          aria-busy={busy}
          data-testid="comment-save"
        >
          {t(busy ? 'common.saving' : 'common.save')}
        </button>
      </div>
    </form>
  )
}
