/**
 * Title block of the shared page: folder name (h1) and a credit line.
 * Guests: file count, size, expiry (warning color in the last days) and "almost full".
 * Owner: file count, expiry (opens Link settings), storage of the quota; Share, Copy link and a ⋯ menu
 * (Link settings: expiry and New link; Delete folder) beside the title from `sm`, below the stats
 * on mobile. `actions` (Download all) and `note` (the download hint) form their own row under the
 * title block, so a long folder name keeps the full width.
 */
import type { ComponentChildren, JSX } from 'preact'
import { useId, useState } from 'preact/hooks'
import type { ShareViewDto } from '../../../shared/api'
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
import { folderDeleted, folderSaved } from '../../queries/folders'
import { navigate } from '../../state/router'
import { handleOwnerError } from '../../state/session'
import type { ShareStore } from '../../state/share'
import { showToast } from '../../state/toast'
import { ShareDialog } from '../admin/share-dialog'
import { ConfirmDialog } from '../confirm-dialog'
import { CopyButton } from '../copy-button'
import { Dialog } from '../dialog'
import { ExpiryFields, toExpiryInput, type ExpiryValue } from '../expiry-fields'
import { Icon } from '../icon'
import { MenuButton, type MenuItem } from '../menu'
import { showMeter } from '../progress-bar'
import { NotificationsDialog } from './notifications-dialog'
import { btn, btnLead, credit, field, focusRing, titleShare } from '../ui'

const DAY_MS = 86_400_000

/** Guests see the expiry in warning color from this many days before it. */
const EXPIRY_WARNING_MS = 3 * DAY_MS

/** Guests see "almost full" from this share of the folder quota. */
const ALMOST_FULL = 0.8

export interface OwnerControls {
  folderId: string
  anyoneWithLink: boolean
  store: ShareStore
  /** True while uploads run on this page (the new-link confirmation warns about it). */
  uploading: boolean
}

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

const sep = <span aria-hidden="true"> · </span>

export function FolderHeading({
  code,
  view,
  owner,
  actions,
  note
}: {
  code: string
  view: ShareViewDto
  /** Set when the owner is signed in: shows their controls. */
  owner?: OwnerControls
  actions?: ComponentChildren
  /** Small print under the action row. */
  note?: ComponentChildren
}): JSX.Element {
  const [dialog, setDialog] = useState<
    'share' | 'settings' | 'notifications' | 'newLink' | 'delete' | null
  >(null)

  const notificationsItem: MenuItem = {
    label: t('notifications.item'),
    icon: 'envelope',
    onSelect: () => setDialog('notifications'),
    testid: 'folder-notifications'
  }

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
  const files = tn('share.fileCount', count, { count: formatNumber(count) })

  const ownerStats = owner && (
    <>
      {count > 0 && (
        <>
          {files}
          {sep}
          {formatBytes(total)}
          {sep}
        </>
      )}
      <button
        type="button"
        class={`rounded-sm underline decoration-line-strong underline-offset-4 hover:text-ink hover:decoration-ink ${focusRing}`}
        onClick={() => setDialog('settings')}
        data-testid="owner-expiry-summary"
      >
        {folder.expiresAt === null
          ? t('ownerBar.expiresNever')
          : t('ownerBar.expiresOn', { date: formatDate(folder.expiresAt) })}
      </button>
      {folder.reservedBytes > 0 && (
        <>
          {sep}
          {t('ownerBar.reserved', { size: formatBytes(folder.reservedBytes) })}
        </>
      )}
      {showMeter(fraction) && (
        <>
          {sep}
          <span class={fraction >= 1 ? 'text-danger' : 'text-warning'}>
            {t('ownerBar.quotaFull', {
              pct: formatPercent(fraction),
              total: formatBytes(folder.quotaBytes)
            })}
          </span>
        </>
      )}
    </>
  )

  const guestStats = (
    <>
      {count > 0 && (
        <>
          {files}
          {sep}
          {formatBytes(total)}
          {sep}
        </>
      )}
      <span
        class={expiry.soon ? 'text-warning' : undefined}
        data-testid="folder-expiry"
      >
        {expiry.text}
      </span>
      {almostFull && (
        <>
          {sep}
          <span class="text-warning" data-testid="folder-almost-full">
            {t('share.almostFull')}
          </span>
        </>
      )}
    </>
  )

  return (
    <div class="flex flex-col gap-6">
      <div
        class={`flex items-start justify-between gap-4 sm:gap-8 ${owner ? 'max-sm:flex-col' : ''}`}
      >
        <div class="flex min-w-0 flex-col gap-2">
          <h1
            id="folder-title"
            tabIndex={-1}
            data-testid="folder-title"
            class={`${titleShare} rounded-sm ${focusRing}`}
          >
            {folder.name}
          </h1>
          <p class={`${credit} tabular-nums`} data-testid="folder-stats">
            {owner ? ownerStats : guestStats}
          </p>
        </div>
        {owner && (
          <div
            role="group"
            aria-label={t('ownerBar.label')}
            data-testid="owner-bar"
            class="flex shrink-0 items-center gap-2 sm:mt-1"
          >
            <button
              type="button"
              class={btnLead.secondary}
              onClick={() => setDialog('share')}
              data-testid="owner-share"
            >
              <Icon name="user-plus" />
              {t('sharing.open')}
            </button>
            <CopyButton
              text={() => shareUrl(folder.sharePath)}
              variant="secondary"
              testid="owner-copy-link"
            />
            <MenuButton
              label={t('ownerBar.more')}
              testid="owner-menu"
              class="sm:size-9"
              items={[
                {
                  label: t('ownerBar.linkSettingsItem'),
                  icon: 'link',
                  onSelect: () => setDialog('settings'),
                  testid: 'owner-link-settings'
                },
                notificationsItem,
                {
                  label: t('ownerBar.deleteFolderItem'),
                  icon: 'trash',
                  tone: 'danger',
                  onSelect: () => setDialog('delete'),
                  testid: 'owner-delete-folder'
                }
              ]}
            />
          </div>
        )}
        {view.viewer.kind === 'guest' && (
          <div class="shrink-0 sm:mt-1">
            <MenuButton
              label={t('ownerBar.more')}
              testid="guest-menu"
              class="sm:size-9"
              items={[notificationsItem]}
            />
          </div>
        )}
      </div>
      {actions && (
        <div class="flex flex-col gap-3">
          {actions}
          {note}
        </div>
      )}

      {dialog === 'notifications' && (
        <NotificationsDialog code={code} onClose={() => setDialog(null)} />
      )}
      {owner && dialog === 'share' && (
        <ShareDialog
          folder={{
            id: owner.folderId,
            name: folder.name,
            anyoneWithLink: owner.anyoneWithLink
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {owner && dialog === 'settings' && (
        <LinkSettingsDialog
          folder={folder}
          owner={owner}
          onClose={() => setDialog(null)}
          onNewLink={() => setDialog('newLink')}
        />
      )}
      {owner && dialog === 'newLink' && (
        <ConfirmDialog
          title={t('ownerBar.newLinkTitle')}
          body={
            owner.uploading
              ? `${t('ownerBar.newLinkBody')} ${t('ownerBar.newLinkUploading')}`
              : t('ownerBar.newLinkBody')
          }
          confirmLabel={t('ownerBar.newLinkConfirm')}
          danger={false}
          onCancel={() => setDialog(null)}
          onConfirm={async () => {
            try {
              const updated = await api.regenerateCode(owner.folderId)
              setDialog(null)
              showToast(t('toast.newLink'))
              navigate(updated.sharePath, { replace: true, force: true })
              folderDeleted(owner.folderId, owner.store.code)
              folderSaved(updated)
            } catch (e) {
              if (handleOwnerError(e)) {
                return
              }

              throw e
            }
          }}
        />
      )}
      {owner && dialog === 'delete' && (
        <ConfirmDialog
          title={t('ownerBar.deleteTitle', { name: folder.name })}
          body={tn('ownerBar.deleteBody', count, {
            count: formatNumber(count),
            size: formatBytes(folder.usedBytes)
          })}
          confirmLabel={t('ownerBar.deleteConfirm')}
          onCancel={() => setDialog(null)}
          onConfirm={async () => {
            try {
              await api.deleteFolder(owner.folderId)
              setDialog(null)
              showToast(t('toast.folderDeleted'))
              navigate('/admin', { replace: true, force: true })
              folderDeleted(owner.folderId, owner.store.code)
            } catch (e) {
              if (handleOwnerError(e)) {
                return
              }

              throw e
            }
          }}
        />
      )}
    </div>
  )
}

function initialExpiry(expiresAt: number | null): ExpiryValue {
  return expiresAt === null
    ? { choice: 'never', date: toDateInputValue(Date.now() + 30 * DAY_MS) }
    : { choice: 'custom', date: toDateInputValue(expiresAt) }
}

/** Link settings: change the expiry (Save), or start "New link" (its own confirmation). */
function LinkSettingsDialog({
  folder,
  owner,
  onClose,
  onNewLink
}: {
  folder: ShareViewDto['folder']
  owner: OwnerControls
  onClose: () => void
  onNewLink: () => void
}): JSX.Element {
  const [initial] = useState(() => initialExpiry(folder.expiresAt))
  const [value, setValue] = useState<ExpiryValue>(initial)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const formId = `${useId()}-form`

  const submit = async (e: Event) => {
    e.preventDefault()

    if (
      value.choice === initial.choice &&
      (value.choice !== 'custom' || value.date === initial.date)
    ) {
      return onClose()
    }

    const ex = toExpiryInput(value)

    if ('error' in ex) {
      return setError(t(ex.error))
    }

    setBusy(true)
    setError(null)

    try {
      await api.updateFolder(owner.folderId, { expiry: ex.input })
      await owner.store.refresh()
      showToast(t('toast.expiryUpdated'))
      onClose()
    } catch (err) {
      if (handleOwnerError(err)) {
        return
      }

      setError(errorText(errorCodeOf(err)))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={t('ownerBar.linkSettings')}
      onClose={onClose}
      dismissible={!busy}
      testid="link-settings"
      actions={
        <>
          <button
            type="button"
            class={btn.ghost}
            onClick={onClose}
            disabled={busy}
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            form={formId}
            class={btn.primary}
            disabled={busy}
            aria-busy={busy}
            data-testid="owner-expiry-save"
          >
            {busy ? t('common.saving') : t('common.save')}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate>
        <ExpiryFields
          value={value}
          onChange={(v) => {
            setValue(v)
            setError(null)
          }}
          selectTestId="owner-expiry"
          dateTestId="owner-expiry-date"
          error={error}
          disabled={busy}
          label={t('ownerBar.expiry')}
        />
      </form>
      <div
        class={`mt-6 flex flex-col items-start gap-2 border-t border-line pt-6`}
      >
        <p class={field.label}>{t('ownerBar.newLink')}</p>
        <p class={credit}>{t('ownerBar.newLinkHint')}</p>
        <button
          type="button"
          class={`${btn.secondary} mt-1`}
          onClick={onNewLink}
          disabled={busy}
          data-testid="owner-new-link"
        >
          {t('ownerBar.newLinkItem')}
        </button>
      </div>
    </Dialog>
  )
}
