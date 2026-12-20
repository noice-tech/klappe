/** "/admin" — folder list + New folder. Redirects to the login page without a session. */
import { useQuery } from '@tanstack/preact-query'
import type { JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import type { FolderSummaryDto } from '../../shared/api'
import { t, tn } from '../i18n'
import { api } from '../lib/api-client'
import { errorCodeOf, errorText } from '../lib/errors'
import { formatBytes, formatNumber, formatPercent } from '../lib/format'
import { FolderTable } from '../components/admin/folder-table'
import { ExtendDialog } from '../components/admin/extend-dialog'
import {
  FieldError,
  NewFolderDialog
} from '../components/admin/new-folder-dialog'
import { openLinksOn } from '../components/admin/open-link-field'
import { ShareDialog } from '../components/admin/share-dialog'
import { ConfirmDialog } from '../components/confirm-dialog'
import { Delayed } from '../components/delayed'
import { Icon } from '../components/icon'
import { ProgressBar, meterTone, showMeter } from '../components/progress-bar'
import {
  btnLead,
  btnSm,
  container,
  credit,
  h2,
  page,
  titlePage
} from '../components/ui'
import {
  folderDeleted,
  folderSaved,
  foldersQuery,
  invalidateFolders
} from '../queries/folders'
import { folderDefaultsQuery, settingsQuery } from '../queries/settings'
import { pageTitle } from '../state/branding'
import { handleOwnerError, isOwner, useTeamPage } from '../state/session'
import { showToast } from '../state/toast'

export function DashboardPage(): JSX.Element {
  const enabled = useTeamPage()

  const { data: folders, error: foldersError } = useQuery({
    ...foldersQuery(),
    enabled
  })

  const { data: defaults, error: defaultsError } = useQuery({
    ...folderDefaultsQuery(),
    enabled
  })

  /** The storage limit. */
  const { data: settings, error: settingsError } = useQuery({
    ...settingsQuery(),
    enabled: isOwner()
  })

  const error = foldersError ?? defaultsError ?? settingsError
  const [dialogOpen, setDialogOpen] = useState(false)
  const [sharing, setSharing] = useState<FolderSummaryDto | null>(null)
  const [extending, setExtending] = useState<FolderSummaryDto | null>(null)
  const [deleting, setDeleting] = useState<FolderSummaryDto | null>(null)

  useEffect(() => {
    pageTitle.value = t('dashboard.pageTitle')

    return () => {
      pageTitle.value = ''
    }
  }, [])

  if (!enabled) {
    return <div class="py-24" aria-busy="true" />
  }

  const total = (key: 'usedBytes' | 'reservedBytes') =>
    (folders ?? []).reduce((sum, f) => sum + f[key], 0)

  const usedBytes = total('usedBytes')
  const reservedBytes = total('reservedBytes')
  const cap = settings?.instanceCapBytes ?? 0
  const ratio = cap > 0 ? (usedBytes + reservedBytes) / cap : 0

  const loaded =
    folders !== undefined &&
    defaults !== undefined &&
    (settings !== undefined || !isOwner())

  const empty = loaded && folders.length === 0

  const newFolderButton = (
    <button
      type="button"
      class={btnLead.primary}
      onClick={() => setDialogOpen(true)}
      data-testid="new-folder-button"
    >
      <Icon name="plus" />
      {t('dashboard.newFolder')}
    </button>
  )

  return (
    <div class={container}>
      <div class={page}>
        <div class="flex flex-col gap-4">
          <div class="flex flex-wrap items-end gap-x-6 gap-y-4">
            <div class="flex min-w-0 flex-col gap-1">
              <h1 class={titlePage}>{t('dashboard.title')}</h1>
              {loaded && (
                <p class={`${credit} tabular-nums`}>
                  {t('dashboard.usageStored', {
                    size: formatBytes(usedBytes)
                  })}
                  {reservedBytes > 0 &&
                    ` · ${t('dashboard.usageReserved', { size: formatBytes(reservedBytes) })}`}
                  {settings &&
                    ` · ${t('dashboard.usageCap', { size: formatBytes(cap) })}`}
                  {` · ${tn('dashboard.folderCount', folders.length, { count: formatNumber(folders.length) })}`}
                </p>
              )}
            </div>
            {loaded && !empty && <div class="ml-auto">{newFolderButton}</div>}
          </div>
          {showMeter(ratio) && (
            <div class="flex flex-col gap-2">
              <ProgressBar
                meter
                value={ratio}
                tone={meterTone(ratio)}
                label={t('dashboard.instanceUsage')}
                valueText={t('common.ofTotal', {
                  done: formatBytes(usedBytes + reservedBytes),
                  total: formatBytes(cap)
                })}
              />
              <p class="text-base/6 text-warning sm:text-sm/6">
                {t('dashboard.instanceFull', { pct: formatPercent(ratio) })}
              </p>
            </div>
          )}
        </div>

        {error && (
          <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
            <FieldError>{errorText(errorCodeOf(error))}</FieldError>
            <button
              type="button"
              class={btnSm.secondary}
              onClick={() => void invalidateFolders()}
            >
              {t('common.retry')}
            </button>
          </div>
        )}

        {!loaded ? (
          !error && (
            <Delayed>
              <p class={credit} data-testid="loading">
                {t('common.loading')}
              </p>
            </Delayed>
          )
        ) : empty ? (
          <section
            class="flex flex-col items-start gap-4"
            aria-labelledby="dashboard-empty"
          >
            <div class="flex flex-col gap-1">
              <h2 id="dashboard-empty" class={h2}>
                {t('dashboard.emptyTitle')}
              </h2>
              <p class={credit}>{t('dashboard.emptyBody')}</p>
            </div>
            {newFolderButton}
          </section>
        ) : (
          <FolderTable
            folders={folders}
            openLinks={openLinksOn(defaults)}
            onShare={setSharing}
            onEditExpiry={setExtending}
            onDelete={setDeleting}
          />
        )}
      </div>

      {sharing && (
        <ShareDialog folder={sharing} onClose={() => setSharing(null)} />
      )}
      {extending && (
        <ExtendDialog
          folder={extending}
          defaultExpiryDays={defaults?.defaultExpiryDays ?? 30}
          onClose={() => setExtending(null)}
          onSaved={(updated) => {
            folderSaved(updated)
            setExtending(null)
            showToast(t('toast.expiryUpdated'))
          }}
        />
      )}
      {deleting && (
        <ConfirmDialog
          title={t('ownerBar.deleteTitle', { name: deleting.name })}
          body={tn('ownerBar.deleteBody', deleting.fileCount, {
            count: formatNumber(deleting.fileCount),
            size: formatBytes(deleting.usedBytes)
          })}
          confirmLabel={t('ownerBar.deleteConfirm')}
          onCancel={() => setDeleting(null)}
          fallbackFocus={() => document.querySelector<HTMLElement>('h1')}
          onConfirm={async () => {
            try {
              await api.deleteFolder(deleting.id)
            } catch (e) {
              if (handleOwnerError(e)) {
                return
              }

              if (errorCodeOf(e) !== 'NOT_FOUND') {
                throw e
              }
            }

            folderDeleted(deleting.id, deleting.code)
            setDeleting(null)
            showToast(t('toast.folderDeleted'))
          }}
        />
      )}
      {dialogOpen && defaults && (
        <NewFolderDialog
          defaultExpiryDays={defaults.defaultExpiryDays}
          onCreated={folderSaved}
          onShare={(folder) => {
            setDialogOpen(false)
            setSharing(folder)
          }}
          onClose={() => setDialogOpen(false)}
        />
      )}
    </div>
  )
}
