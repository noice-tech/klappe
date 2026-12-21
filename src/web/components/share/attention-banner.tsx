/**
 * Needs-attention banner: "N files didn’t finish uploading".
 * Lists unfinished upload sessions from the server (any browser sees them), offers the same two
 * pickers as the drop strip to resume, and lets anyone with the link discard an unfinished upload.
 */
import type { JSX } from 'preact'
import { useRef, useState } from 'preact/hooks'
import type { IncompleteUploadDto } from '../../../shared/api'
import { ancestorDirs, foldPath, withoutPrefix } from '../../../shared/paths'
import { t, tn } from '../../i18n'
import { errorCodeOf, errorText } from '../../lib/errors'
import { formatBytes, formatDay, formatNumber } from '../../lib/format'
import { uploaderLabel } from '../../lib/uploader-name'
import { restoreLostFocus } from '../dialog'
import { Icon } from '../icon'
import {
  attentionWell,
  body,
  btn,
  btnSm,
  credit,
  divided,
  field,
  touchTarget
} from '../ui'

const VISIBLE_ITEMS = 25
const VISIBLE_NAMES = 3

export interface AttentionBannerProps {
  items: readonly IncompleteUploadDto[]
  /** Folders that exist without files: people made them here, so they are not what was selected. */
  dirs: readonly string[]
  onCancel: (upload: IncompleteUploadDto) => Promise<void>
  onChooseFiles: () => void
  onChooseFolder: () => void
  disabled?: boolean
}

/**
 * What was selected for these uploads ("Camera A", "export.mov"), in first-seen order: the first part of
 * each path below the folders people made here.
 */
function selectedNames(
  items: readonly IncompleteUploadDto[],
  dirs: readonly string[]
): string[] {
  const made = new Set(
    dirs.flatMap((d) => [...ancestorDirs(d), d]).map(foldPath)
  )

  const names = new Set<string>()

  for (const { clientPath } of items) {
    const inDir = ancestorDirs(clientPath).findLast((d) =>
      made.has(foldPath(d))
    )

    names.add(withoutPrefix(clientPath, inDir ?? '').split('/')[0]!)
  }

  return [...names]
}

function joinNames(names: string[]): string {
  const shown = names
    .slice(0, VISIBLE_NAMES)
    .map((n) => t('attention.quotedName', { name: n }))

  const rest = names.length - shown.length

  if (rest > 0) {
    return t('attention.namesMore', {
      names: shown.join(', '),
      count: formatNumber(rest)
    })
  }

  if (shown.length <= 1) {
    return shown[0] ?? ''
  }

  return t('attention.namesAnd', {
    names: shown.slice(0, -1).join(', '),
    last: shown[shown.length - 1]!
  })
}

export function AttentionBanner({
  items,
  dirs,
  onCancel,
  onChooseFiles,
  onChooseFolder,
  disabled
}: AttentionBannerProps): JSX.Element | null {
  const [showAll, setShowAll] = useState(false)
  const [busy, setBusy] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const listRef = useRef<HTMLUListElement>(null)

  if (items.length === 0) {
    return null
  }

  const names = selectedNames(items, dirs)
  const visible = showAll ? items : items.slice(0, VISIBLE_ITEMS)

  const cancel = async (u: IncompleteUploadDto) => {
    if (busy.has(u.id)) {
      return
    }

    setError(null)
    setBusy((b) => new Set(b).add(u.id))
    const index = visible.findIndex((x) => x.id === u.id)

    try {
      await onCancel(u)
      restoreLostFocus(() => {
        const buttons = listRef.current?.querySelectorAll<HTMLElement>(
          '[data-testid="attention-cancel"]'
        )

        if (buttons && buttons.length > 0) {
          return buttons[Math.min(Math.max(index, 0), buttons.length - 1)]
        }

        return (
          document.getElementById('attention-title') ??
          document.querySelector<HTMLElement>('[data-testid="folder-title"]')
        )
      })
    } catch (e) {
      setError(errorText(errorCodeOf(e)))
    } finally {
      setBusy((b) => {
        const next = new Set(b)
        next.delete(u.id)

        return next
      })
    }
  }

  return (
    <section
      data-testid="attention-banner"
      aria-labelledby="attention-title"
      class={`${attentionWell} flex flex-col gap-4 p-4 sm:p-5`}
    >
      <div class="flex flex-col gap-4 sm:flex-row sm:items-start">
        <div class="flex min-w-0 flex-1 flex-col gap-1">
          <h2
            id="attention-title"
            class="flex items-start gap-2 text-lg font-semibold text-balance text-ink sm:text-base"
          >
            <Icon name="exclamation-triangle" class="fill-warning" />
            <span>
              {tn('attention.title', items.length, {
                count: formatNumber(items.length)
              })}
            </span>
          </h2>
          <p class={`${body} max-w-[65ch] pl-6 text-pretty text-muted`}>
            {t('attention.body', { names: joinNames(names) })}
          </p>
        </div>
        <div class="flex shrink-0 flex-col gap-2 sm:flex-row sm:flex-wrap">
          <button
            type="button"
            class={btn.secondary}
            onClick={onChooseFiles}
            disabled={disabled}
          >
            {t('drop.chooseFiles')}
          </button>
          <button
            type="button"
            class={`${btn.secondary} pointer-coarse:hidden`}
            onClick={onChooseFolder}
            disabled={disabled}
          >
            {t('drop.chooseFolder')}
          </button>
        </div>
      </div>
      <ul ref={listRef} role="list" class={divided}>
        {visible.map((u) => (
          <li
            key={u.id}
            data-testid="attention-item"
            data-client-path={u.clientPath}
            class="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-3 last:pb-0"
          >
            <div class="flex min-w-0 flex-col">
              <p class="text-base/6 text-ink [overflow-wrap:anywhere] sm:text-sm/6">
                {u.clientPath}
              </p>
              <p class={`${credit} tabular-nums`}>
                {t('attention.progress', {
                  done: formatBytes(u.doneBytes),
                  total: formatBytes(u.size)
                })}
                <span aria-hidden="true"> · </span>
                {t('attention.lastActivity', { date: formatDay(u.updatedAt) })}
                <span aria-hidden="true"> · </span>
                {u.uploader.you
                  ? t('attention.byYou')
                  : t('attention.by', { name: uploaderLabel(u.uploader) })}
              </p>
            </div>
            <button
              type="button"
              class={btnSm.ghost}
              onClick={() => void cancel(u)}
              // EXTERNAL: aria-disabled, not disabled: disabling the focused button drops focus to <body>.
              aria-disabled={busy.has(u.id)}
              data-testid="attention-cancel"
              aria-label={t('attention.cancelLabel', { name: u.clientPath })}
            >
              <span class={touchTarget} aria-hidden="true" />
              {busy.has(u.id) ? t('common.working') : t('attention.cancel')}
            </button>
          </li>
        ))}
      </ul>
      {items.length > VISIBLE_ITEMS && !showAll && (
        <div>
          <button
            type="button"
            class={btnSm.ghost}
            onClick={() => setShowAll(true)}
          >
            {t('common.showAll', { count: formatNumber(items.length) })}
          </button>
        </div>
      )}
      {error && (
        <p class={field.error} role="alert">
          <Icon name="exclamation-triangle" class="fill-danger" />
          {error}
        </p>
      )}
    </section>
  )
}
