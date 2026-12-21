/**
 * Video player with its own controls. The browser streams `src` with range requests; every request
 * is checked by the server. Buffered video would keep playing after access ends, so the player also
 * asks the server when playback starts or stalls and regularly while it runs.
 * Keys: Space plays or pauses, ← and → jump 5 seconds.
 */
import { signal, type Signal } from '@preact/signals'
import {
  createRef,
  type JSX,
  type RefObject,
  type TargetedKeyboardEvent
} from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { CommentDto } from '../../../shared/api'
import { t } from '../../i18n'
import { formatTimecode } from '../../lib/format'
import { IconButton } from '../icon-button'
import { credit } from '../ui'
import { CommentMarkers } from './comment-markers'
import { VideoTimeline } from './video-timeline'

const ACCESS_CHECK_MS = 30_000
const JUMP_SECONDS = 5

/**
 * unsupported: the browser cannot decode it; gone: deleted, expired or no longer allowed;
 * failed: connection or server trouble, worth another try.
 */
export type VideoProblem = 'unsupported' | 'gone' | 'failed'

async function checkAccess(
  src: string,
  init: RequestInit
): Promise<'ok' | 'gone' | 'failed'> {
  try {
    const { ok, status } = await fetch(src, init)

    // EXTERNAL: an empty file answers every range with 416.
    return ok || status === 416
      ? 'ok'
      : status >= 500 || status === 429
        ? 'failed'
        : 'gone'
  } catch {
    return 'failed'
  }
}

/** What the comments need of the player on screen. */
export interface Player {
  video: RefObject<HTMLVideoElement | null>
  /** Position in seconds. */
  time: Signal<number>
  /** Shows the moment a comment is about, and stops there. */
  jump: (seconds: number) => void
}

export function createPlayer(): Player {
  const video = createRef<HTMLVideoElement>()
  const time = signal(0)

  return {
    video,
    time,
    jump: (seconds) => {
      const el = video.current

      if (!el) {
        return
      }

      // EXTERNAL: duration is NaN until the metadata is there.
      const to = Math.min(el.duration || Infinity, seconds)
      el.pause()
      el.currentTime = to
      time.value = to
      el.scrollIntoView({ block: 'nearest' })
    }
  }
}

export interface VideoPlayerProps {
  src: string
  player: Player
  /** In the order of the video. */
  comments: CommentDto[]
  /** Playback cannot go on; replace the player with an explanation. */
  onProblem: (problem: VideoProblem) => void
}

export function VideoPlayer({
  src,
  player,
  comments,
  onProblem
}: VideoPlayerProps): JSX.Element {
  const frameRef = useRef<HTMLDivElement>(null)
  const videoRef = player.video
  const checking = useRef(false)
  const reloaded = useRef(false)
  const [playing, setPlaying] = useState(false)
  const [loading, setLoading] = useState(true)
  const time = player.time.value
  const [duration, setDuration] = useState(0)
  const [muted, setMuted] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)

  const stopIfGone = async () => {
    if (checking.current) {
      return
    }

    checking.current = true
    const access = await checkAccess(src, { method: 'HEAD' })
    checking.current = false

    if (access === 'gone' && videoRef.current) {
      onProblem('gone')
    }
  }

  const explainError = async () => {
    const code = videoRef.current?.error?.code
    /** Unlike HEAD, reading a byte also asks the storage. */
    const access = await checkAccess(src, { headers: { range: 'bytes=0-0' } })

    if (!videoRef.current) {
      return
    }

    if (access !== 'ok') {
      onProblem(access)
    } else if (code === MediaError.MEDIA_ERR_NETWORK) {
      onProblem('failed')
    } else if (
      code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED &&
      !reloaded.current
    ) {
      // EXTERNAL: browsers report a 5xx answer like an unknown format; it may be over by now.
      reloaded.current = true
      videoRef.current.load()
    } else {
      onProblem('unsupported')
    }
  }

  useEffect(() => {
    const video = videoRef.current!

    const onFullscreen = () =>
      setFullscreen(document.fullscreenElement === frameRef.current)

    document.addEventListener('fullscreenchange', onFullscreen)

    return () => {
      document.removeEventListener('fullscreenchange', onFullscreen)
      // EXTERNAL: a removed <video> keeps downloading until it is collected, unless its source is dropped.
      video.removeAttribute('src')
      video.load()
    }
  }, [])

  useEffect(() => {
    if (!playing) {
      return
    }

    const timer = setInterval(() => void stopIfGone(), ACCESS_CHECK_MS)

    return () => clearInterval(timer)
  }, [playing, src])

  const toggle = () => {
    const video = videoRef.current!

    if (video.paused) {
      // EXTERNAL: play() also rejects when pausing or closing interrupts it; real failures fire "error".
      video.play().catch(() => undefined)
    } else {
      video.pause()
    }
  }

  const seek = (to: number) => {
    const next = Math.min(duration, Math.max(0, to))
    videoRef.current!.currentTime = next
    player.time.value = next
  }

  const toggleFullscreen = () => {
    const frame = frameRef.current!

    if (document.fullscreenElement) {
      void document.exitFullscreen()
    } else if (document.fullscreenEnabled) {
      void frame.requestFullscreen()
    } else {
      // EXTERNAL: Safari on iPhone shows only the <video> itself in full screen.
      const video = videoRef.current as HTMLVideoElement & {
        webkitEnterFullscreen?: () => void
      }

      video.webkitEnterFullscreen?.()
    }
  }

  const onKeyDown = (e: TargetedKeyboardEvent<HTMLDivElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) {
      return
    }

    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      seek(time + (e.key === 'ArrowLeft' ? -JUMP_SECONDS : JUMP_SECONDS))
    } else if (e.key === ' ' && !(e.target instanceof HTMLButtonElement)) {
      e.preventDefault()
      toggle()
    }
  }

  return (
    <div
      ref={frameRef}
      class={`flex flex-col gap-2 ${fullscreen ? 'bg-surface pb-2' : ''}`}
      onKeyDown={onKeyDown}
      data-testid="video-player"
    >
      <div
        class={`relative flex justify-center overflow-hidden bg-black ${fullscreen ? 'min-h-0 flex-1' : 'aspect-video max-h-[calc(100dvh-18rem)] min-h-40 rounded-control'}`}
      >
        <video
          ref={videoRef}
          src={src}
          autoplay
          playsInline
          class="size-full object-contain"
          onClick={toggle}
          onLoadedMetadata={(e) => {
            // EXTERNAL: with an unknown video codec (ProRes, DNxHR) Chromium plays just the sound.
            if (e.currentTarget.videoWidth === 0) {
              onProblem('unsupported')
            }
          }}
          onDurationChange={(e) => {
            const seconds = e.currentTarget.duration
            setDuration(Number.isFinite(seconds) ? seconds : 0)
          }}
          onTimeUpdate={(e) => {
            player.time.value = e.currentTarget.currentTime
          }}
          onPlay={() => {
            setPlaying(true)
            void stopIfGone()
          }}
          onPause={() => setPlaying(false)}
          onWaiting={() => {
            setLoading(true)
            void stopIfGone()
          }}
          onStalled={() => void stopIfGone()}
          onCanPlay={() => setLoading(false)}
          onVolumeChange={(e) => setMuted(e.currentTarget.muted)}
          onError={() => void explainError()}
        />
        {loading && (
          <p
            role="status"
            class="pointer-events-none absolute inset-0 m-auto h-fit w-fit rounded-control bg-black/60 px-3 py-1.5 text-base/6 text-white sm:text-sm/6"
          >
            {t('common.loading')}
          </p>
        )}
      </div>
      <VideoTimeline time={time} duration={duration} onSeek={seek}>
        <CommentMarkers
          comments={comments}
          duration={duration}
          onJump={player.jump}
        />
      </VideoTimeline>
      <div class="flex items-center gap-2 px-1 sm:gap-1">
        <IconButton
          icon={playing ? 'pause' : 'play'}
          label={t(playing ? 'video.pause' : 'video.play')}
          onClick={toggle}
          data-autofocus
          testid="video-toggle"
        />
        <IconButton
          icon={muted ? 'speaker-x-mark' : 'speaker-wave'}
          label={t(muted ? 'video.unmute' : 'video.mute')}
          onClick={() => {
            videoRef.current!.muted = !muted
          }}
          testid="video-mute"
        />
        <p class={`${credit} pl-1 tabular-nums`} data-testid="video-time">
          {t('common.ofTotal', {
            done: formatTimecode(time),
            total: formatTimecode(duration)
          })}
        </p>
        <IconButton
          icon={fullscreen ? 'arrows-pointing-in' : 'arrows-pointing-out'}
          label={t(fullscreen ? 'video.exitFullscreen' : 'video.fullscreen')}
          onClick={toggleFullscreen}
          class="ml-auto"
          testid="video-fullscreen"
        />
      </div>
    </div>
  )
}
