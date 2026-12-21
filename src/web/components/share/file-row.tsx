/**
 * One completed file: file-type glyph, name (wraps, never truncated), "renamed"
 * badge, size, day, ↓ download link and ⓘ details. Details open inline inside the same row
 * (path, size, dates, origin, checksums with Copy, and Delete file for the owner and the uploader).
 */
import type { JSX, TargetedKeyboardEvent } from 'preact'
import { useId, useRef, useState } from 'preact/hooks'
import type { FileDto } from '../../../shared/api'
import { baseName } from '../../../shared/paths'
import { t, tn } from '../../i18n'
import {
  formatBytes,
  formatCrc32,
  formatDateTime,
  formatDay,
  formatNumber
} from '../../lib/format'
import { uploaderLabel } from '../../lib/uploader-name'
import { Badge } from '../badge'
import { Checkbox } from '../checkbox'
import { CopyButton } from '../copy-button'
import { Icon, fileGlyph } from '../icon'
import { IconButton } from '../icon-button'
import { btnSmLead, credit, focusRing, monoData, touchTarget } from '../ui'
import type { Movable, MoveDrag } from './dir-actions'

/** Row grid, shared with folder rows so the columns line up (name · size · date · actions). */
export const rowGrid =
  'grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 py-3 text-base/6 sm:grid-cols-[minmax(0,1fr)_6rem_6rem_4rem] sm:gap-x-4 sm:py-2.5 sm:text-sm/6'

export interface FileRowProps {
  file: FileDto
  /** Indentation level in the tree (0 = top). */
  depth?: number
  /** False where the section title says who uploaded the files. */
  showUploader?: boolean
  onDelete: (file: FileDto) => void
  onWatch: (file: FileDto) => void
  /** Set for people who may move files. */
  move?: FileMove
}

export interface FileMove {
  drag: MoveDrag
  selected: ReadonlySet<string>
  toggle: (file: FileDto) => void
  open: (item: Movable) => void
}

function Details({
  file,
  id,
  onDelete,
  move,
  onKeyDown
}: {
  file: FileDto
  id: string
  onDelete: (file: FileDto) => void
  move?: FileMove
  onKeyDown: (e: TargetedKeyboardEvent<HTMLDivElement>) => void
}): JSX.Element {
  const name = baseName(file.path)

  return (
    <div
      id={id}
      role="group"
      aria-label={t('files.detailsLabel', { name })}
      class="col-span-full flex flex-col gap-4 rounded-control bg-sunken p-4"
      onKeyDown={onKeyDown}
    >
      <dl class="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2">
        <dt class="font-medium text-ink">{t('files.path')}</dt>
        <dd class="text-muted [overflow-wrap:anywhere]" data-field="path">
          {file.path}
        </dd>
        <dt class="font-medium text-ink">{t('files.size')}</dt>
        <dd class="text-muted tabular-nums">
          {formatBytes(file.size)} (
          {t('files.bytes', { count: formatNumber(file.size) })})
        </dd>
        <dt class="font-medium text-ink">{t('files.uploadedAt')}</dt>
        <dd class="text-muted tabular-nums">
          {formatDateTime(file.createdAt)}
        </dd>
        <dt class="font-medium text-ink">{t('files.modifiedAt')}</dt>
        <dd class="text-muted tabular-nums">
          {formatDateTime(file.lastModified)}
        </dd>
        <dt class="font-medium text-ink">{t('files.uploadedBy')}</dt>
        <dd class="text-muted [overflow-wrap:anywhere]" data-field="uploader">
          {uploaderLabel(file.uploader)}
        </dd>
        {file.renamedFrom && (
          <>
            <dt class="font-medium text-ink">{t('files.renamedFrom')}</dt>
            <dd
              class="text-muted [overflow-wrap:anywhere]"
              data-field="renamed-from"
            >
              {file.renamedFrom}
            </dd>
          </>
        )}
        <dt class="font-medium text-ink">CRC-32</dt>
        <dd class="flex flex-col items-start gap-1 sm:flex-row sm:gap-3">
          <span class={`${monoData} text-muted`} data-field="crc32">
            {formatCrc32(file.crc32)}
          </span>
          <CopyButton
            text={() => formatCrc32(file.crc32)}
            variant="ghost"
            size="sm"
            icon="document-duplicate"
            label={t('common.copy')}
            ariaLabel={t('files.copyCrc')}
            class="shrink-0 sm:-my-0.5"
          />
        </dd>
      </dl>
      {(file.canDelete || move) && (
        <div class="flex flex-wrap gap-2 border-t border-line pt-3">
          {move && (
            <button
              type="button"
              class={btnSmLead.ghost}
              onClick={() => move.open({ fileIds: [file.id] })}
              data-testid="file-move"
              aria-label={t('dirs.moveLabel', { name })}
            >
              <Icon name="folder" class="fill-muted" />
              {t('dirs.moveItem')}
            </button>
          )}
          {file.canDelete && (
            <button
              type="button"
              class={btnSmLead.dangerGhost}
              onClick={() => onDelete(file)}
              data-testid="file-delete"
              aria-label={t('files.deleteLabel', { name })}
            >
              <Icon name="trash" class="fill-danger" />
              {t('files.deleteConfirm')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

export function FileRow({
  file,
  depth = 0,
  showUploader = true,
  onDelete,
  onWatch,
  move
}: FileRowProps): JSX.Element {
  const name = baseName(file.path)
  const glyph = fileGlyph(name)
  const [open, setOpen] = useState(false)
  const id = useId()
  const infoRef = useRef<HTMLButtonElement>(null)

  const onDetailsKey = (e: TargetedKeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Escape') {
      return
    }

    e.stopPropagation()
    setOpen(false)
    infoRef.current?.focus()
  }

  return (
    <li
      data-testid="file-row"
      data-path={file.path}
      class={`${rowGrid} gap-y-3`}
      draggable={move !== undefined}
      onDragStart={
        move &&
        ((e) =>
          move.drag.start(e, {
            fileIds: move.selected.has(file.id) ? [...move.selected] : [file.id]
          }))
      }
      onDragEnd={move?.drag.end}
    >
      <div
        class="flex min-w-0 items-start gap-2 pl-(--indent) [--indent:calc(var(--depth)*--spacing(3))] sm:[--indent:calc(var(--depth)*--spacing(5))]"
        style={{ '--depth': String(depth) }}
      >
        {move && (
          <label class="relative flex h-lh items-center">
            <span class={touchTarget} aria-hidden="true" />
            <Checkbox
              checked={move.selected.has(file.id)}
              onChecked={() => move.toggle(file)}
              aria-label={t('dirs.selectLabel', { name })}
              testid="file-select"
            />
          </label>
        )}
        <Icon name={glyph} class="fill-faint" />
        <div class="flex min-w-0 flex-col">
          <p class="text-ink [overflow-wrap:anywhere]">
            {glyph === 'film' ? (
              <button
                type="button"
                class={`-mx-1 rounded-sm px-1 text-left [overflow-wrap:anywhere] underline decoration-line-strong underline-offset-4 hover:decoration-ink ${focusRing}`}
                aria-label={t('video.watchLabel', { name })}
                title={t('video.watchLabel', { name })}
                onClick={() => onWatch(file)}
                data-testid="file-watch"
              >
                {name}
              </button>
            ) : (
              name
            )}
            {file.renamedFrom && (
              <>
                {' '}
                <Badge
                  testid="file-renamed"
                  title={t('files.renamedHint', {
                    name: baseName(file.renamedFrom)
                  })}
                >
                  {t('files.renamed')}
                </Badge>
              </>
            )}
            {file.commentCount > 0 && (
              <>
                {' '}
                <Badge testid="file-comments">
                  {tn('comments.count', file.commentCount, {
                    count: formatNumber(file.commentCount)
                  })}
                </Badge>
              </>
            )}
          </p>
          <p class={`${credit} tabular-nums sm:hidden`}>
            {formatBytes(file.size)}
            <span aria-hidden="true"> · </span>
            {formatDay(file.createdAt)}
          </p>
          {showUploader && (
            <p
              class={`${credit} [overflow-wrap:anywhere]`}
              data-testid="file-uploader"
            >
              {uploaderLabel(file.uploader)}
            </p>
          )}
        </div>
      </div>
      <p class="text-right text-muted tabular-nums max-sm:hidden">
        {formatBytes(file.size)}
      </p>
      <p class="text-muted tabular-nums max-sm:hidden">
        <time
          dateTime={new Date(file.createdAt).toISOString()}
          title={formatDateTime(file.createdAt)}
        >
          {formatDay(file.createdAt)}
        </time>
      </p>
      <div class="flex justify-end gap-2 sm:-my-1 sm:gap-1">
        <IconButton
          href={file.downloadUrl}
          download={name}
          icon="arrow-down-tray"
          label={t('files.downloadLabel', { name })}
          testid="file-download"
        />
        <IconButton
          icon="information-circle"
          label={t('files.detailsLabel', { name })}
          testid="file-details"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          buttonRef={infoRef}
          class={open ? 'bg-hover text-ink' : ''}
          onClick={() => setOpen((o) => !o)}
        />
      </div>
      {open && (
        <Details
          file={file}
          id={id}
          onDelete={onDelete}
          move={move}
          onKeyDown={onDetailsKey}
        />
      )}
    </li>
  )
}
