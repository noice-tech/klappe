/**
 * An upload in progress in the file list: whose it is, how far it is, and whether it stalled. Becomes a
 * FileRow when it finishes. LiveStatus tells screen readers when uploading starts, stalls and ends, not
 * every step in between.
 */
import type { JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { baseName } from '../../../shared/paths'
import type { UploaderDto } from '../../../shared/api'
import { t, type MessageKey } from '../../i18n'
import {
  formatBytes,
  formatDateTime,
  formatDuration,
  formatSpeed
} from '../../lib/format'
import { uploaderLabel } from '../../lib/uploader-name'
import type { LiveUpload } from '../../lib/live-upload'
import type { LiveState } from '../../state/live-uploads'
import { Icon, fileGlyph } from '../icon'
import { IconButton } from '../icon-button'
import { ProgressBar } from '../progress-bar'
import { body, credit } from '../ui'
import { rowGrid } from './file-row'

function whoUploads(by: UploaderDto): string {
  if (by.you) {
    return t('live.you')
  }

  return by.kind === 'team' && !by.name && !by.former
    ? t('live.team')
    : t('live.by', { name: uploaderLabel(by) })
}

export function LiveRow({
  upload: u,
  depth,
  onDiscard
}: {
  upload: LiveUpload
  depth: number
  /** Set for people who may discard it. */
  onDiscard?: (upload: LiveUpload) => void
}): JSX.Element {
  const name = baseName(u.path)

  const ofTotal = t('common.ofTotal', {
    done: formatBytes(u.doneBytes),
    total: formatBytes(u.size)
  })

  const parts = [ofTotal]

  if (!u.stalled && u.bytesPerSecond) {
    const seconds = (u.size - u.doneBytes) / u.bytesPerSecond - u.idleMs / 1000

    parts.push(
      formatSpeed(u.bytesPerSecond),
      t('progress.eta', { time: formatDuration(Math.max(0, seconds)) })
    )
  }

  return (
    <li
      data-testid="live-row"
      data-path={u.path}
      data-stalled={u.stalled}
      class={rowGrid}
    >
      <div
        class="flex min-w-0 items-start gap-2 pl-(--indent) [--indent:calc(var(--depth)*--spacing(3))] sm:col-span-3 sm:[--indent:calc(var(--depth)*--spacing(5))]"
        style={{ '--depth': String(depth) }}
      >
        <Icon name={fileGlyph(name)} class="fill-faint" />
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <div>
            <p class="text-ink [overflow-wrap:anywhere]">{name}</p>
            <p
              class={`${credit} [overflow-wrap:anywhere]`}
              data-testid="live-uploader"
            >
              {u.stalled ? uploaderLabel(u.uploader) : whoUploads(u.uploader)}
            </p>
          </div>
          <ProgressBar
            value={u.size > 0 ? u.doneBytes / u.size : 0}
            tone={u.stalled ? 'paused' : 'running'}
            label={t('progress.fileLabel', { name })}
            valueText={ofTotal}
          />
          <p class={`${credit} tabular-nums`}>{parts.join(' · ')}</p>
          {u.stalled && (
            <p class={`${body} flex items-start gap-1.5 text-ink`}>
              <Icon name="exclamation-triangle" class="fill-warning" />
              <span>
                {t('live.stalled', { date: formatDateTime(u.updatedAt) })}
              </span>
            </p>
          )}
        </div>
      </div>
      {u.stalled && onDiscard && (
        <div class="flex justify-end sm:-my-1">
          <IconButton
            icon="trash"
            label={t('attention.cancelLabel', { name })}
            onClick={() => onDiscard(u)}
            testid="live-discard"
          />
        </div>
      )}
    </li>
  )
}

export function LiveStatus({ live, busy }: LiveState): JSX.Element {
  const [message, setMessage] = useState<MessageKey | null>(null)
  const uploads = [...live.values()]

  const state = uploads.some((u) => !u.stalled)
    ? 'live.announceRunning'
    : uploads.length > 0
      ? 'live.announceStalled'
      : busy
        ? null
        : 'live.announceDone'

  /** Between two files nothing is announced, and "done" only after something was. */
  useEffect(() => {
    if (state) {
      setMessage((cur) => (state === 'live.announceDone' && !cur ? cur : state))
    }
  }, [state])

  return (
    <p class="sr-only" role="status" data-testid="live-status">
      {message && t(message)}
    </p>
  )
}
