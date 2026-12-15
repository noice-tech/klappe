/**
 * Owner strip on the shared page: directly under the header, before the title.
 * Expiry editor (explicit Apply, WCAG 3.2.2), stored and reserved bytes (meter only at 80%+),
 * Copy link, New link and Delete folder (the last two behind a confirmation).
 * Desktop: one line. Mobile: slate + summary and a "Manage" disclosure with the same controls
 * (one set of elements, shown or hidden by CSS, so every testid exists exactly once).
 */
import type { ComponentChildren, JSX } from 'preact'
import { useId, useRef, useState } from 'preact/hooks'
import type { ExpiryInput, ShareViewDto } from '../../../shared/api'
import { t, tn } from '../../i18n'
import { api } from '../../lib/api-client'
import { errorCodeOf, errorText } from '../../lib/errors'
import {
  endOfLocalDay,
  formatBytes,
  formatDate,
  formatNumber,
  formatPercent,
  shareUrl,
  toDateInputValue
} from '../../lib/format'
import { navigate } from '../../state/router'
import { handleOwnerError } from '../../state/session'
import type { ShareStore } from '../../state/share'
import { showToast } from '../../state/toast'
import { ConfirmDialog } from '../confirm-dialog'
import { CopyButton } from '../copy-button'
import { Icon } from '../icon'
import { ProgressBar, meterTone, showMeter } from '../progress-bar'
import { Select } from '../select'
import {
  btnSm,
  container,
  credit,
  field,
  slate,
  titleShare,
  touchTarget
} from '../ui'

type ExpirySelect = 'current' | '7' | '30' | '90' | 'custom' | 'never'

const DAY_MS = 86_400_000

/** Guests see the expiry in warning color from this many days before it. */
const EXPIRY_WARNING_MS = 3 * DAY_MS

export interface OwnerBarProps {
  view: ShareViewDto
  folderId: string
  store: ShareStore
  /** True while uploads run on this page (the new-link confirmation warns about it). */
  uploading: boolean
}

export function OwnerBar({
  view,
  folderId,
  store,
  uploading
}: OwnerBarProps): JSX.Element {
  const folder = view.folder
  const id = useId()
  const [choice, setChoice] = useState<ExpirySelect>('current')

  const [date, setDate] = useState(() =>
    toDateInputValue((folder.expiresAt ?? Date.now()) + 7 * DAY_MS)
  )

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<'newLink' | 'delete' | null>(null)
  const [manageOpen, setManageOpen] = useState(false)
  const selectRef = useRef<HTMLSelectElement>(null)

  const stored = folder.usedBytes
  const reserved = folder.reservedBytes

  // The quota counts reserved bytes too: the meter uses used + reserved.
  const fraction =
    folder.quotaBytes > 0 ? (stored + reserved) / folder.quotaBytes : 0

  const meter = showMeter(fraction)

  const applyExpiry = async (expiry: ExpiryInput) => {
    setBusy(true)
    setError(null)

    try {
      await api.updateFolder(folderId, { expiry })
      await store.refresh()
      setChoice('current')
      showToast(t('toast.expiryUpdated'))
      // The Apply button disappears with the choice: keep keyboard focus on the expiry select.
      selectRef.current?.focus()
    } catch (e) {
      if (handleOwnerError(e)) {
        return
      }

      setError(errorText(errorCodeOf(e)))
    } finally {
      setBusy(false)
    }
  }

  // Choosing an option only selects it (arrow keys and typeahead fire "change" on a closed select);
  // the folder changes only with the explicit Apply button (WCAG 3.2.2).
  const apply = (e: Event) => {
    e.preventDefault()

    if (busy) {
      return
    }

    if (choice === 'never') {
      return void applyExpiry({ kind: 'never' })
    }

    if (choice === '7' || choice === '30' || choice === '90') {
      return void applyExpiry({ kind: 'days', days: Number(choice) })
    }

    if (choice !== 'custom') {
      return
    }

    const at = endOfLocalDay(date)

    if (at === null) {
      return setError(t('newFolder.dateRequired'))
    }

    if (at <= Date.now()) {
      return setError(t('newFolder.dateInPast'))
    }

    void applyExpiry({ kind: 'date', at })
  }

  const currentLabel =
    folder.expiresAt === null
      ? t('ownerBar.never')
      : formatDate(folder.expiresAt)

  const expirySummary =
    folder.expiresAt === null
      ? t('ownerBar.expiresNever')
      : t('ownerBar.expiresOn', { date: formatDate(folder.expiresAt) })

  const panelId = `${id}-manage`

  return (
    <section
      data-testid="owner-bar"
      aria-label={t('ownerBar.label')}
      class="border-b border-line"
    >
      <div
        class={`${container} flex flex-col gap-3 py-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-6`}
      >
        {/* Mobile: slate + summary next to the Manage disclosure. Desktop keeps only the slate. */}
        <div class="flex items-center justify-between gap-4 sm:contents">
          <div class="flex min-w-0 flex-col sm:contents">
            <p class={slate}>{t('ownerBar.slate')}</p>
            <p class={`${credit} tabular-nums sm:hidden`}>
              {expirySummary}
              <span aria-hidden="true"> · </span>
              {formatBytes(stored)}
            </p>
          </div>
          <button
            type="button"
            class={`${btnSm.secondary} shrink-0 sm:hidden`}
            aria-expanded={manageOpen}
            aria-controls={panelId}
            onClick={() => setManageOpen((o) => !o)}
          >
            <span class={touchTarget} aria-hidden="true" />
            {t('ownerBar.manage')}
          </button>
        </div>

        <div
          id={panelId}
          class={`flex flex-col gap-4 sm:contents ${manageOpen ? '' : 'max-sm:hidden'}`}
        >
          <form class="flex flex-col gap-2" onSubmit={apply} aria-busy={busy}>
            <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
              <label for={`${id}-expiry`} class={field.label}>
                {t('ownerBar.expiry')}
              </label>
              <div class="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                <Select
                  id={`${id}-expiry`}
                  name="expiry"
                  class="w-48"
                  value={choice}
                  selectRef={selectRef}
                  testid="owner-expiry"
                  onValue={(v) => {
                    setChoice(v as ExpirySelect)
                    setError(null)
                  }}
                >
                  <option value="current">{currentLabel}</option>
                  <option value="7">
                    {t('ownerBar.setDays', { days: 7 })}
                  </option>
                  <option value="30">
                    {t('ownerBar.setDays', { days: 30 })}
                  </option>
                  <option value="90">
                    {t('ownerBar.setDays', { days: 90 })}
                  </option>
                  <option value="custom">{t('ownerBar.setDate')}</option>
                  <option value="never">{t('ownerBar.setNever')}</option>
                </Select>
                {choice === 'custom' && (
                  <input
                    id={`${id}-date`}
                    name="expiry-date"
                    type="date"
                    min={toDateInputValue(Date.now())}
                    class={field.input.replace('w-full', 'w-44')}
                    aria-label={t('expiry.date')}
                    aria-invalid={error ? 'true' : undefined}
                    value={date}
                    readOnly={busy}
                    onInput={(e) => {
                      setDate(e.currentTarget.value)
                      setError(null)
                    }}
                    data-testid="owner-expiry-date"
                  />
                )}
                {choice !== 'current' && (
                  // Not `disabled` while busy: disabling the focused button would drop focus to <body>.
                  <button
                    type="submit"
                    class={btnSm.secondary}
                    aria-disabled={busy}
                    data-testid="owner-expiry-save"
                  >
                    <span class={touchTarget} aria-hidden="true" />
                    {busy ? t('common.working') : t('common.apply')}
                  </button>
                )}
              </div>
            </div>
            {error && (
              <p class={field.error} role="alert">
                <Icon name="exclamation-triangle" class="fill-danger" />
                {error}
              </p>
            )}
          </form>

          <div class="flex items-center gap-3 sm:min-w-64 sm:flex-1">
            <p class={`${credit} min-w-0 tabular-nums`}>
              <span class="sr-only">{t('ownerBar.usage')}: </span>
              <span class="text-ink">
                {t('common.ofTotal', {
                  done: formatBytes(stored),
                  total: formatBytes(folder.quotaBytes)
                })}
              </span>
              {reserved > 0 && (
                <>
                  <span aria-hidden="true"> · </span>
                  {t('ownerBar.reserved', { size: formatBytes(reserved) })}
                </>
              )}
              {meter && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span class={fraction >= 1 ? 'text-danger' : 'text-warning'}>
                    {t('ownerBar.percentFull', {
                      pct: formatPercent(fraction)
                    })}
                  </span>
                </>
              )}
            </p>
            {meter && (
              <div class="w-24 shrink-0">
                <ProgressBar
                  meter
                  value={fraction}
                  tone={meterTone(fraction)}
                  label={t('ownerBar.usage')}
                  valueText={t('common.ofTotal', {
                    done: formatBytes(stored + reserved),
                    total: formatBytes(folder.quotaBytes)
                  })}
                />
              </div>
            )}
          </div>

          <div class="flex flex-col gap-2 sm:ml-auto sm:flex-row sm:items-center">
            <CopyButton
              text={() => shareUrl(folder.sharePath)}
              variant="secondary"
              size="sm"
              testid="owner-copy-link"
            />
            <button
              type="button"
              class={btnSm.ghost}
              onClick={() => setConfirm('newLink')}
              data-testid="owner-new-link"
            >
              <span class={touchTarget} aria-hidden="true" />
              {t('ownerBar.newLink')}
            </button>
            <button
              type="button"
              class={btnSm.dangerGhost}
              onClick={() => setConfirm('delete')}
              data-testid="owner-delete-folder"
            >
              <span class={touchTarget} aria-hidden="true" />
              {t('ownerBar.deleteFolder')}
            </button>
          </div>
        </div>
      </div>

      {confirm === 'newLink' && (
        <ConfirmDialog
          title={t('ownerBar.newLinkTitle')}
          body={
            uploading
              ? `${t('ownerBar.newLinkBody')} ${t('ownerBar.newLinkUploading')}`
              : t('ownerBar.newLinkBody')
          }
          confirmLabel={t('ownerBar.newLinkConfirm')}
          danger={false}
          onCancel={() => setConfirm(null)}
          onConfirm={async () => {
            try {
              const updated = await api.regenerateCode(folderId)
              setConfirm(null)
              showToast(t('toast.newLink'))
              navigate(updated.sharePath, { replace: true, force: true })
            } catch (e) {
              if (handleOwnerError(e)) {
                return
              }

              throw e
            }
          }}
        />
      )}
      {confirm === 'delete' && (
        <ConfirmDialog
          title={t('ownerBar.deleteTitle', { name: folder.name })}
          body={tn('ownerBar.deleteBody', view.files.length, {
            count: formatNumber(view.files.length),
            size: formatBytes(folder.usedBytes)
          })}
          confirmLabel={t('ownerBar.deleteConfirm')}
          onCancel={() => setConfirm(null)}
          onConfirm={async () => {
            try {
              await api.deleteFolder(folderId)
              setConfirm(null)
              showToast(t('toast.folderDeleted'))
              navigate('/admin', { replace: true, force: true })
            } catch (e) {
              if (handleOwnerError(e)) {
                return
              }

              throw e
            }
          }}
        />
      )}
    </section>
  )
}

/** Guests see "almost full" from this share of the folder quota (the owner strip shows a meter). */
const ALMOST_FULL = 0.8

/** Guest expiry text: "available for N more days" in the last days, otherwise the date. */
function expiryText(
  exp: number | null,
  now: number
): { text: string; soon: boolean } {
  if (exp === null) {
    return { text: t('share.expiresNever'), soon: false }
  }

  const left = exp - now

  if (left > EXPIRY_WARNING_MS) {
    return {
      text: t('share.expiresOn', { date: formatDate(exp) }),
      soon: false
    }
  }

  // Calendar days, so "1 more day" means "until the end of tomorrow".
  const days = Math.round(
    (endOfLocalDay(toDateInputValue(exp))! -
      endOfLocalDay(toDateInputValue(now))!) /
      DAY_MS
  )

  return {
    text:
      days <= 0
        ? t('share.lastDay')
        : tn('share.daysLeft', days, { count: days }),
    soon: true
  }
}

/**
 * Title block: slate, folder name (h1), credit line with count, size and expiry.
 * `actions` (Download all) sits next to the title on desktop and full width below it on mobile.
 */
export function FolderHeading({
  view,
  isOwner,
  actions
}: {
  view: ShareViewDto
  isOwner: boolean
  actions?: ComponentChildren
}): JSX.Element {
  const count = view.files.length
  let total = 0

  for (const f of view.files) {
    total += f.size
  }

  const folder = view.folder
  const expiry = expiryText(folder.expiresAt, Date.now())

  const fraction =
    folder.quotaBytes > 0
      ? (folder.usedBytes + folder.reservedBytes) / folder.quotaBytes
      : 0

  const almostFull = fraction >= ALMOST_FULL && fraction < 1

  return (
    <div class="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between sm:gap-6">
      <div class="flex min-w-0 flex-col gap-2">
        <p class={slate}>{t('share.slate')}</p>
        <h1 data-testid="folder-title" class={titleShare}>
          {folder.name}
        </h1>
        <p class={`${credit} tabular-nums`} data-testid="folder-stats">
          {tn('share.fileCount', count, { count: formatNumber(count) })}
          <span aria-hidden="true"> · </span>
          {formatBytes(total)}
          {/* The owner strip shows expiry and usage for the studio. */}
          {!isOwner && (
            <>
              <span aria-hidden="true"> · </span>
              <span
                class={expiry.soon ? 'text-warning' : undefined}
                data-testid="folder-expiry"
              >
                {expiry.text}
              </span>
              {almostFull && (
                <>
                  <span aria-hidden="true"> · </span>
                  <span class="text-warning" data-testid="folder-almost-full">
                    {t('share.almostFull')}
                  </span>
                </>
              )}
            </>
          )}
        </p>
      </div>
      {actions}
    </div>
  )
}
