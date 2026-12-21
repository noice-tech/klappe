/**
 * The comments as dots under the seek bar of the video player, at the position they are about. Comments too
 * close together to tell apart share one dot. They sit below the bar, so its thumb stays free to drag.
 */
import type { JSX } from 'preact'
import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { CommentDto } from '../../../shared/api'
import { tn } from '../../i18n'
import { uploaderLabel } from '../../lib/uploader-name'
import { formatTimecode } from '../../lib/format'
import { focusRing } from '../ui'

export interface CommentMarkersProps {
  /** In the order of the video. */
  comments: CommentDto[]
  /** Seconds, more than 0. */
  duration: number
  onJump: (seconds: number) => void
}

export function CommentMarkers({
  comments,
  duration,
  onJump
}: CommentMarkersProps): JSX.Element {
  const track = useRef<HTMLDivElement>(null)

  /** Share of the bar one button takes up: closer together, one would cover the other. */
  const [minDistance, setMinDistance] = useState(0)

  useLayoutEffect(() => {
    const el = track.current!

    const observer = new ResizeObserver(() => {
      const button = el.querySelector('button')

      if (button && el.clientWidth > 0) {
        setMinDistance(button.offsetWidth / el.clientWidth)
      }
    })

    observer.observe(el)

    return () => observer.disconnect()
  }, [comments.length > 0])

  const groups: { at: number; comments: CommentDto[] }[] = []

  for (const comment of comments) {
    const at = Math.min(1, comment.timecodeMs / 1000 / duration)
    const last = groups.at(-1)

    if (last && at - last.at < minDistance) {
      last.comments.push(comment)
    } else {
      groups.push({ at, comments: [comment] })
    }
  }

  return (
    <div ref={track} class="pointer-events-none absolute inset-0">
      {groups.map(({ at, comments: group }) => {
        const seconds = group[0]!.timecodeMs / 1000

        return (
          <button
            key={group[0]!.id}
            type="button"
            class={`group pointer-events-auto absolute top-[calc(50%+--spacing(2))] left-(--at) z-20 flex h-5 w-6 -translate-x-1/2 items-center justify-center rounded-sm sm:h-3.5 sm:w-4 ${focusRing}`}
            style={{ '--at': `${(at * 100).toFixed(3)}%` }}
            aria-label={tn('comments.marker', group.length, {
              time: formatTimecode(seconds)
            })}
            title={group
              .map((c) => `${uploaderLabel(c.author)}: ${c.body}`)
              .join('\n')}
            onClick={() => onJump(seconds)}
            data-testid="comment-marker"
          >
            <span class="size-2 rounded-full bg-muted group-hover:bg-ink" />
          </button>
        )
      })}
    </div>
  )
}
