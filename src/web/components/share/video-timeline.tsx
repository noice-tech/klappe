/**
 * Seek bar of the video player. The visible track spans exactly 0…duration, so anything placed on
 * it at `time / duration` lines up with the thumb; an invisible range input on top takes the input.
 * The input is half a thumb wider on both sides because a range thumb stops inside its edges.
 */
import type { ComponentChildren, JSX } from 'preact'
import { t } from '../../i18n'
import { formatTimecode } from '../../lib/format'

export interface VideoTimelineProps {
  /** Seconds. */
  time: number
  /** Seconds; 0 while unknown. */
  duration: number
  onSeek: (time: number) => void
  /** Placed on the track, e.g. comment markers. Not shown while the duration is unknown. */
  children?: ComponentChildren
}

export function VideoTimeline({
  time,
  duration,
  onSeek,
  children
}: VideoTimelineProps): JSX.Element {
  const fraction = duration > 0 ? Math.min(1, time / duration) : 0

  return (
    <div
      class="relative mx-2 flex h-10 items-center sm:h-7"
      style={{ '--progress': `${(fraction * 100).toFixed(3)}%` }}
    >
      <input
        type="range"
        class="peer absolute -inset-x-2 inset-y-0 z-10 w-[calc(100%+1rem)] cursor-pointer appearance-none opacity-0 disabled:cursor-default [&::-moz-range-thumb]:size-4 [&::-moz-range-thumb]:border-0 [&::-webkit-slider-thumb]:size-4 [&::-webkit-slider-thumb]:appearance-none"
        min={0}
        max={duration}
        step="any"
        value={time}
        disabled={duration === 0}
        aria-label={t('video.timeline')}
        aria-valuetext={t('common.ofTotal', {
          done: formatTimecode(time),
          total: formatTimecode(duration)
        })}
        onInput={(e) => onSeek(e.currentTarget.valueAsNumber)}
        data-testid="video-timeline"
      />
      <div class="h-1.5 w-full overflow-hidden rounded-full bg-track">
        <div class="h-full w-(--progress) bg-accent-ui" />
      </div>
      <div
        class="absolute left-(--progress) size-4 -translate-x-1/2 rounded-full bg-accent-ui outline-offset-2 outline-focus peer-focus-visible:outline-2 peer-disabled:hidden"
        aria-hidden="true"
      />
      {duration > 0 && children}
    </div>
  )
}
