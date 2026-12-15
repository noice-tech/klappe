/** "/admin" — folder list + New folder. Redirects to the login page without a session. */
import type { JSX } from 'preact'
import { useCallback, useEffect, useState } from 'preact/hooks'
import type { FolderSummaryDto, SettingsDto } from '../../shared/api'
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
import { ConfirmDialog } from '../components/confirm-dialog'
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
import { pageTitle } from '../state/branding'
import { navigate } from '../state/router'
import { handleOwnerError, loginUrl, session } from '../state/session'
import { showToast } from '../state/toast'

export function DashboardPage(): JSX.Element {
  const s = session.value
  const [folders, setFolders] = useState<FolderSummaryDto[] | null>(null)
  const [settings, setSettings] = useState<SettingsDto | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [extending, setExtending] = useState<FolderSummaryDto | null>(null)
  const [deleting, setDeleting] = useState<FolderSummaryDto | null>(null)

  useEffect(() => {
    pageTitle.value = t('dashboard.pageTitle')

    return () => {
      pageTitle.value = ''
    }
  }, [])

  useEffect(() => {
    if (s && !s.authenticated) {
      navigate(loginUrl(), { replace: true })
    }
  }, [s?.authenticated])

  const load = useCallback(async () => {
    try {
      const [list, st] = await Promise.all([api.folders(), api.settings()])
      setFolders(list.folders)
      setSettings(st)
      setError(null)
    } catch (e) {
      if (handleOwnerError(e)) {
        return
      }

      setError(errorText(errorCodeOf(e)))
    }
  }, [])

  useEffect(() => {
    if (!s?.authenticated) {
      return
    }

    void load()

    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void load()
      }
    }

    document.addEventListener('visibilitychange', onVisible)

    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [s?.authenticated, load])

  if (!s?.authenticated) {
    return <div class="py-24" aria-busy="true" />
  }

  const usage = settings?.usage
  const cap = settings?.instanceCapBytes ?? 0

  const ratio =
    usage && cap > 0 ? (usage.usedBytes + usage.reservedBytes) / cap : 0

  const empty = folders !== null && folders.length === 0
  const canCreate = settings !== null

  const newFolderButton = (
    <button
      type="button"
      class={btnLead.primary}
      onClick={() => setDialogOpen(true)}
      data-testid="new-folder-button"
      disabled={!canCreate}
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
              {usage && (
                <p class={`${credit} tabular-nums`}>
                  {t('dashboard.usageStored', {
                    size: formatBytes(usage.usedBytes)
                  })}
                  {usage.reservedBytes > 0 &&
                    ` · ${t('dashboard.usageReserved', { size: formatBytes(usage.reservedBytes) })}`}
                  {` · ${t('dashboard.usageCap', { size: formatBytes(cap) })}`}
                  {` · ${tn('dashboard.folderCount', usage.folderCount, { count: formatNumber(usage.folderCount) })}`}
                </p>
              )}
            </div>
            {!empty && folders !== null && (
              <div class="ml-auto">{newFolderButton}</div>
            )}
          </div>
          {showMeter(ratio) && (
            <div class="flex flex-col gap-2">
              <ProgressBar
                meter
                value={ratio}
                tone={meterTone(ratio)}
                label={t('dashboard.instanceUsage')}
                valueText={t('common.ofTotal', {
                  done: formatBytes(
                    (usage?.usedBytes ?? 0) + (usage?.reservedBytes ?? 0)
                  ),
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
            <FieldError>{error}</FieldError>
            <button
              type="button"
              class={btnSm.secondary}
              onClick={() => void load()}
            >
              {t('common.retry')}
            </button>
          </div>
        )}

        {folders === null ? (
          !error && <p class={credit}>{t('common.loading')}</p>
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
            onEditExpiry={setExtending}
            onDelete={setDeleting}
          />
        )}
      </div>

      {extending && (
        <ExtendDialog
          folder={extending}
          defaultExpiryDays={settings?.defaultExpiryDays ?? 30}
          onClose={() => setExtending(null)}
          onSaved={(updated) => {
            setFolders((cur) =>
              (cur ?? []).map((x) => (x.id === updated.id ? updated : x))
            )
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

            setFolders((cur) => (cur ?? []).filter((x) => x.id !== deleting.id))
            setDeleting(null)
            showToast(t('toast.folderDeleted'))
            void load()
          }}
        />
      )}
      {dialogOpen && settings && (
        <NewFolderDialog
          defaultExpiryDays={settings.defaultExpiryDays}
          onCreated={(f) =>
            setFolders((cur) => [
              f,
              ...(cur ?? []).filter((x) => x.id !== f.id)
            ])
          }
          onClose={() => setDialogOpen(false)}
        />
      )}
    </div>
  )
}
