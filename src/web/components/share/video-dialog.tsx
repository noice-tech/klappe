/**
 * Watching one video of a folder: the player with the comments next to it, or why it cannot play, and Download.
 * Files the browser cannot play keep the download button instead of a broken player.
 */
import { useQuery } from '@tanstack/preact-query'
import type { JSX } from 'preact'
import { useLayoutEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { FileDto } from '../../../shared/api'
import { baseName } from '../../../shared/paths'
import { previewUrl, videoType } from '../../../shared/video'
import { t } from '../../i18n'
import { commentsQuery } from '../../queries/comments'
import { Dialog, restoreLostFocus } from '../dialog'
import { Icon } from '../icon'
import { body, btn, btnLead } from '../ui'
import { CommentsPanel } from './comments-panel'
import { createPlayer, VideoPlayer, type VideoProblem } from './video-player'

function canPlay(path: string): boolean {
  const type = videoType(path)

  if (!type) {
    return false
  }

  const video = document.createElement('video')

  // EXTERNAL: Chromium plays MOV files but answers "" for video/quicktime; MOV and MP4 share a container.
  return (
    video.canPlayType(type) !== '' ||
    (type === 'video/quicktime' && video.canPlayType('video/mp4') !== '')
  )
}

const problemText = {
  unsupported: 'video.unsupported',
  gone: 'video.gone',
  failed: 'video.failed'
} as const

export interface VideoDialogProps {
  code: string
  file: FileDto
  /** `gone`: the video can no longer be fetched, so the file list is out of date. */
  onClose: (gone: boolean) => void
}

export function VideoDialog({
  code,
  file,
  onClose
}: VideoDialogProps): JSX.Element {
  const name = baseName(file.path)
  const closeRef = useRef<HTMLButtonElement>(null)

  const [problem, setProblem] = useState<VideoProblem | null>(() =>
    canPlay(file.path) ? null : 'unsupported'
  )

  /** A new one whenever playback starts over. */
  const player = useMemo(createPlayer, [problem])
  const comments = useQuery(commentsQuery(code, file.id)).data?.comments ?? []
  const [unsaved, setUnsaved] = useState(false)

  useLayoutEffect(() => {
    restoreLostFocus(() =>
      problem
        ? closeRef.current
        : closeRef.current
            ?.closest('dialog')
            ?.querySelector<HTMLElement>('[data-autofocus]')
    )
  }, [problem])

  return (
    <Dialog
      title={name}
      onClose={() => onClose(problem === 'gone')}
      size={problem ? 'md' : '2xl'}
      dismissible={!unsaved}
      testid="video-dialog"
      actions={
        <>
          <button
            type="button"
            ref={closeRef}
            class={btn.ghost}
            onClick={() => onClose(problem === 'gone')}
            data-testid="video-close"
          >
            {t('common.close')}
          </button>
          {problem === 'failed' && (
            <button
              type="button"
              class={btn.secondary}
              onClick={() => setProblem(null)}
              data-testid="video-retry"
            >
              {t('common.retry')}
            </button>
          )}
          {problem !== 'gone' && (
            <a
              href={file.downloadUrl}
              download={name}
              class={
                problem === 'unsupported' ? btnLead.primary : btnLead.secondary
              }
              data-testid="video-download"
            >
              <Icon
                name="arrow-down-tray"
                class={
                  problem === 'unsupported' ? 'fill-on-accent' : 'fill-muted'
                }
              />
              {t('files.download')}
            </a>
          )}
        </>
      }
    >
      <div
        class={
          problem ? '' : 'grid gap-6 lg:grid-cols-[minmax(0,1fr)_--spacing(80)]'
        }
      >
        {problem ? (
          <p
            role="alert"
            class={`${body} flex items-start gap-2 rounded-control bg-sunken p-4 text-pretty text-ink`}
            data-testid="video-problem"
            data-problem={problem}
          >
            <Icon
              name={
                problem === 'unsupported'
                  ? 'information-circle'
                  : 'exclamation-triangle'
              }
              class={problem === 'unsupported' ? 'fill-muted' : 'fill-danger'}
            />
            {t(problemText[problem])}
          </p>
        ) : (
          <VideoPlayer
            src={previewUrl(file.downloadUrl)}
            player={player}
            comments={comments}
            onProblem={setProblem}
          />
        )}
        {problem !== 'gone' && (
          <CommentsPanel
            code={code}
            fileId={file.id}
            player={problem ? null : player}
            onUnsaved={setUnsaved}
          />
        )}
      </div>
    </Dialog>
  )
}
