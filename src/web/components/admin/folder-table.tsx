/**
 * Dashboard folder list: a hairline list on the paper, not a carded table. Rows are
 * subgrids of one grid so the Size / Expires / actions columns line up; the folder name is a
 * stretched link. Mobile: name + two credit lines, icon actions.
 */
import type { JSX } from 'preact'
import type { FolderSummaryDto } from '../../../shared/api'
import { EXPIRES_SOON_MS } from '../../../shared/constants'
import { t, tn } from '../../i18n'
import {
  formatBytes,
  formatDateTime,
  formatDay,
  formatPercent,
  shareUrl
} from '../../lib/format'
import { navigate } from '../../state/router'
import { Badge } from '../badge'
import { CopyButton } from '../copy-button'
import { IconButton } from '../icon-button'
import { Link } from '../link'
import { ProgressBar, meterTone, showMeter } from '../progress-bar'
import { btnSm, credit, divided, focusRing } from '../ui'

const DAY_MS = 86_400_000

type ExpiryState =
  | { kind: 'expired' }
  | { kind: 'never' }
  | { kind: 'date'; at: number; soonDays: number | null }

function expiryState(f: FolderSummaryDto, now: number): ExpiryState {
  if (f.expired) {
    return { kind: 'expired' }
  }

  if (f.expiresAt === null) {
    return { kind: 'never' }
  }

  const left = f.expiresAt - now

  return {
    kind: 'date',
    at: f.expiresAt,
    soonDays:
      left <= EXPIRES_SOON_MS ? Math.max(1, Math.ceil(left / DAY_MS)) : null
  }
}

function ExpiryBadge({ e }: { e: ExpiryState }): JSX.Element | null {
  if (e.kind === 'expired') {
    return <Badge tone="danger">{t('dashboard.expired')}</Badge>
  }

  if (e.kind === 'date' && e.soonDays !== null) {
    return <Badge tone="warning">{tn('dashboard.expiresIn', e.soonDays)}</Badge>
  }

  return null
}

function usageOf(f: FolderSummaryDto): number {
  return f.quotaBytes > 0 ? (f.usedBytes + f.reservedBytes) / f.quotaBytes : 0
}

function FullBadge({ ratio }: { ratio: number }): JSX.Element | null {
  if (!showMeter(ratio)) {
    return null
  }

  return ratio >= 1 ? (
    <Badge tone="danger">{t('dashboard.full')}</Badge>
  ) : (
    <Badge tone="warning">
      {t('dashboard.percentFull', { pct: formatPercent(ratio) })}
    </Badge>
  )
}

export interface FolderTableProps {
  folders: readonly FolderSummaryDto[]
  /** False while "Anyone with the link" is off in Settings: then no folder is open. */
  openLinks: boolean
  onShare: (folder: FolderSummaryDto) => void
  onEditExpiry: (folder: FolderSummaryDto) => void
  onDelete: (folder: FolderSummaryDto) => void
}

const cellText = 'text-base/6 sm:text-sm/6'

export function FolderTable({
  folders,
  openLinks,
  onShare,
  onEditExpiry,
  onDelete
}: FolderTableProps): JSX.Element {
  const now = Date.now()

  return (
    <div class="sm:grid sm:grid-cols-[minmax(0,1fr)_minmax(7rem,auto)_minmax(9rem,auto)_auto] sm:gap-x-6">
      <div
        aria-hidden="true"
        class={`${credit} whitespace-nowrap pb-2 max-sm:hidden sm:col-span-full sm:grid sm:grid-cols-subgrid`}
      >
        <span>{t('dashboard.colName')}</span>
        <span>{t('dashboard.colSize')}</span>
        <span>{t('dashboard.colExpires')}</span>
        <span />
      </div>
      <ul
        role="list"
        aria-label={t('dashboard.tableCaption')}
        class={`${divided} border-b sm:col-span-full sm:grid sm:grid-cols-subgrid`}
      >
        {folders.map((f) => {
          const ratio = usageOf(f)
          const e = expiryState(f, now)
          const stored = formatBytes(f.usedBytes)

          const reserved =
            f.reservedBytes > 0
              ? t('dashboard.usageReserved', {
                  size: formatBytes(f.reservedBytes)
                })
              : null

          return (
            <li
              key={f.id}
              class={`relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-3 sm:col-span-full sm:grid-cols-subgrid sm:gap-x-6 ${f.expired ? '' : 'hover:bg-hover'}`}
              data-testid="folder-row"
              data-folder-id={f.id}
              data-expired={f.expired ? 'true' : undefined}
            >
              <div class="flex min-w-0 flex-col">
                <p
                  class={`${cellText} font-medium text-ink [overflow-wrap:anywhere]`}
                >
                  {f.expired ? (
                    f.name
                  ) : (
                    <Link
                      href={f.sharePath}
                      class={`rounded-sm after:absolute after:inset-0 ${focusRing}`}
                    >
                      {f.name}
                    </Link>
                  )}
                </p>
                <p class={credit}>
                  {tn('dashboard.files', f.fileCount)}
                  {f.incompleteCount > 0 && (
                    <>
                      {' · '}
                      <span class="text-warning">
                        {tn('dashboard.unfinished', f.incompleteCount)}
                      </span>
                    </>
                  )}
                  {' · '}
                  <time
                    dateTime={new Date(f.lastActivityAt).toISOString()}
                    title={formatDateTime(f.lastActivityAt)}
                  >
                    {t('dashboard.updated', {
                      date: formatDay(f.lastActivityAt, now)
                    })}
                  </time>
                  {' · '}
                  <span data-testid="folder-created-by">
                    {t('dashboard.createdBy', {
                      name: f.createdBy ?? t('dashboard.byFormer')
                    })}
                  </span>
                  {f.updated && (
                    <>
                      {' · '}
                      <span
                        title={formatDateTime(f.updated.at)}
                        data-testid="folder-changed-by"
                      >
                        {t('dashboard.changedBy', {
                          name: f.updated.name ?? t('dashboard.byFormer')
                        })}
                      </span>
                    </>
                  )}
                  {openLinks && f.anyoneWithLink && !f.expired && (
                    <>
                      {' · '}
                      <Badge testid="folder-open-link">
                        {t('sharing.anyone')}
                      </Badge>
                    </>
                  )}
                </p>
                <p
                  class={`${credit} flex flex-wrap items-center gap-x-2 sm:hidden`}
                >
                  <span>
                    {stored}
                    {reserved && ` · ${reserved}`}
                    {e.kind === 'never'
                      ? ` · ${t('dashboard.neverExpires')}`
                      : e.kind === 'date'
                        ? ` · ${t('dashboard.expiresOn', { date: formatDay(e.at, now) })}`
                        : null}
                  </span>
                  <ExpiryBadge e={e} />
                  <FullBadge ratio={ratio} />
                </p>
              </div>

              <div class="flex flex-col gap-1.5 max-sm:hidden">
                <p
                  class={`${cellText} flex flex-wrap items-center gap-2 text-ink tabular-nums`}
                >
                  <span class="sr-only">{t('dashboard.colSize')}: </span>
                  <span
                    title={t('dashboard.storedOf', {
                      size: stored,
                      quota: formatBytes(f.quotaBytes)
                    })}
                  >
                    {stored}
                  </span>
                  <FullBadge ratio={ratio} />
                </p>
                {reserved && <p class={credit}>{reserved}</p>}
                {showMeter(ratio) && (
                  <ProgressBar
                    meter
                    value={ratio}
                    tone={meterTone(ratio)}
                    label={t('dashboard.usageLabel', { name: f.name })}
                    valueText={t('common.ofTotal', {
                      done: formatBytes(f.usedBytes + f.reservedBytes),
                      total: formatBytes(f.quotaBytes)
                    })}
                    class="max-w-28"
                  />
                )}
              </div>

              <p
                class={`${cellText} flex flex-wrap items-center gap-2 text-ink max-sm:hidden`}
              >
                <span class="sr-only">{t('dashboard.colExpires')}: </span>
                {e.kind === 'never' ? (
                  <Badge>{t('dashboard.never')}</Badge>
                ) : e.kind === 'date' ? (
                  <time
                    dateTime={new Date(e.at).toISOString()}
                    title={formatDateTime(e.at)}
                  >
                    {formatDay(e.at, now)}
                  </time>
                ) : null}
                <ExpiryBadge e={e} />
              </p>

              <div
                class={`relative z-10 flex items-center gap-2 sm:justify-end sm:gap-1 ${f.expired ? 'max-sm:col-span-full max-sm:pt-2' : 'justify-end'}`}
              >
                {f.expired ? (
                  <>
                    <button
                      type="button"
                      class={btnSm.secondary}
                      onClick={() => onEditExpiry(f)}
                      data-testid="folder-extend"
                      aria-label={t('dashboard.extendFor', { name: f.name })}
                    >
                      {t('dashboard.extend')}
                    </button>
                    <IconButton
                      icon="trash"
                      tone="danger"
                      label={t('dashboard.deleteFor', { name: f.name })}
                      onClick={() => onDelete(f)}
                      testid="folder-delete"
                    />
                    <span class="size-7 max-sm:hidden" aria-hidden="true" />
                  </>
                ) : (
                  <>
                    <IconButton
                      icon="user-plus"
                      label={t('dashboard.shareFolder', { name: f.name })}
                      onClick={() => onShare(f)}
                      testid="folder-share"
                    />
                    <CopyButton
                      text={() => shareUrl(f.sharePath)}
                      variant="secondary"
                      size="sm"
                      testid="folder-copy-link"
                      ariaLabel={t('dashboard.copyLinkFor', { name: f.name })}
                      class="max-sm:hidden"
                    />
                    <CopyButton
                      text={() => shareUrl(f.sharePath)}
                      variant="icon"
                      ariaLabel={t('dashboard.copyLinkFor', { name: f.name })}
                      class="sm:hidden"
                    />
                    <IconButton
                      icon="chevron-right"
                      href={f.sharePath}
                      label={t('dashboard.openFolder', { name: f.name })}
                      onClick={(ev) => {
                        if (
                          ev.button !== 0 ||
                          ev.metaKey ||
                          ev.ctrlKey ||
                          ev.shiftKey ||
                          ev.altKey
                        ) {
                          return
                        }

                        ev.preventDefault()
                        navigate(f.sharePath)
                      }}
                    />
                  </>
                )}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}
