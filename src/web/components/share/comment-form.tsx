/**
 * Writing a comment at the current position of the video. Going to the text field pauses the video, and the
 * position is kept from the first character on, so looking around while writing does not move the comment.
 */
import type { JSX, TargetedEvent } from 'preact'
import { useId, useState } from 'preact/hooks'
import type { CommentDto } from '../../../shared/api'
import { MAX_COMMENT_LENGTH } from '../../../shared/constants'
import { t } from '../../i18n'
import { api } from '../../lib/api-client'
import { errorCodeOf, errorText } from '../../lib/errors'
import { formatTimecode } from '../../lib/format'
import { commentSaved } from '../../queries/comments'
import { handleOwnerError } from '../../state/session'
import { Icon } from '../icon'
import { btnSm, credit, field } from '../ui'
import type { Player } from './video-player'

export interface CommentDraft {
  text: string
  /** null until something is written. */
  timecodeMs: number | null
}

export const NO_DRAFT: CommentDraft = { text: '', timecodeMs: null }

/** Ctrl or Cmd and Enter sends the form; Enter alone starts a new line. */
export function submitOnModEnter(e: KeyboardEvent): void {
  if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault()
    ;(e.currentTarget as HTMLTextAreaElement).form?.requestSubmit()
  }
}

/** Rounded up: a time just before the frame on screen would lead back to the one before it. */
const positionOf = (player: Player) =>
  Math.ceil((player.video.current?.currentTime ?? 0) * 1000)

export interface CommentFormProps {
  code: string
  fileId: string
  player: Player
  draft: CommentDraft
  onDraft: (draft: CommentDraft) => void
  onAdded: (comment: CommentDto) => void
}

export function CommentForm({
  code,
  fileId,
  player,
  draft,
  onDraft,
  onAdded
}: CommentFormProps): JSX.Element {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const now = formatTimecode(player.time.value)

  const time =
    draft.timecodeMs === null ? now : formatTimecode(draft.timecodeMs / 1000)

  const empty = draft.text.trim() === ''

  const submit = async (e: TargetedEvent<HTMLFormElement>) => {
    e.preventDefault()

    if (busy || empty || draft.timecodeMs === null) {
      return
    }

    setBusy(true)
    setError(null)

    try {
      const comment = await api.addComment(code, fileId, {
        timecodeMs: draft.timecodeMs,
        body: draft.text
      })

      commentSaved(code, fileId, comment)
      onDraft(NO_DRAFT)
      onAdded(comment)
    } catch (err) {
      if (handleOwnerError(err)) {
        return
      }

      setError(errorText(errorCodeOf(err)))
    }

    setBusy(false)
  }

  return (
    <form class={field.group} onSubmit={submit} data-testid="comment-form">
      <div class="flex min-h-7 flex-wrap items-center gap-x-2">
        <label for={id} class={field.label}>
          {t('comments.add')}
        </label>
        <span
          id={`${id}-time`}
          class={`${credit} tabular-nums`}
          data-testid="comment-time"
        >
          {t('comments.at', { time })}
        </span>
        {time !== now && (
          <button
            type="button"
            class={`${btnSm.ghost} ml-auto tabular-nums`}
            onClick={() =>
              onDraft({ ...draft, timecodeMs: positionOf(player) })
            }
            data-testid="comment-use-time"
          >
            {t('comments.useTime', { time: now })}
          </button>
        )}
      </div>
      <textarea
        id={id}
        dir="auto"
        rows={3}
        maxLength={MAX_COMMENT_LENGTH}
        class={field.input}
        aria-describedby={`${id}-time`}
        value={draft.text}
        readOnly={busy}
        onFocus={() => player.video.current?.pause()}
        onInput={(e) => {
          const text = e.currentTarget.value

          onDraft({
            text,
            timecodeMs:
              text === '' ? null : (draft.timecodeMs ?? positionOf(player))
          })
        }}
        onKeyDown={submitOnModEnter}
        data-testid="comment-text"
      />
      {error && (
        <p class={field.error} role="alert">
          <Icon name="exclamation-triangle" class="fill-danger" />
          {error}
        </p>
      )}
      <button
        type="submit"
        class={`${btnSm.primary} self-end`}
        disabled={busy || empty}
        aria-busy={busy}
        data-testid="comment-submit"
      >
        {t(busy ? 'common.saving' : 'comments.submit')}
      </button>
    </form>
  )
}
