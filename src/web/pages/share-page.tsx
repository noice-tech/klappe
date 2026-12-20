/**
 * "/<slug>-<code>" — the shared folder. Fixed order, the same in DOM, visual
 * and focus order: owner strip → title block (with Download all) → download progress → drop zone
 * → needs-attention banner → upload progress → "From {ownerName}" → Files.
 */
import { useQuery } from '@tanstack/preact-query'
import type { JSX } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { FileDto, IncompleteUploadDto } from '../../shared/api'
import { MAX_FILES_PER_DELETE } from '../../shared/constants'
import { baseName } from '../../shared/paths'
import { t, tn } from '../i18n'
import { api } from '../lib/api-client'
import { accessLost, errorCodeOf, errorText } from '../lib/errors'
import { formatBytes, formatNumber } from '../lib/format'
import { AttentionBanner } from '../components/share/attention-banner'
import { DropZone, type DropPresentation } from '../components/share/drop-zone'
import {
  DownloadAll,
  DownloadHint,
  FileTree,
  OwnerFiles,
  useDownloadHint,
  type DeleteTarget
} from '../components/share/file-tree'
import { DownloadPanel } from '../components/share/download-panel'
import { FolderHeading } from '../components/share/folder-heading'
import { ProgressPanel } from '../components/share/progress-panel'
import {
  UploaderNameField,
  uploaderName
} from '../components/share/uploader-name-field'
import { VideoDialog } from '../components/share/video-dialog'
import { ConfirmDialog } from '../components/confirm-dialog'
import { Delayed } from '../components/delayed'
import { Icon } from '../components/icon'
import { body, btn, container, credit, page } from '../components/ui'
import { shareQuery } from '../queries/share'
import { branding, pageTitle } from '../state/branding'
import { createDownloadStore } from '../state/downloads'
import { navigate, pathname, setLeaveGuard } from '../state/router'
import { handleOwnerError, ownerSessionEnded, session } from '../state/session'
import { createShareStore } from '../state/share'
import { showToast } from '../state/toast'
import { createUploadStore, type FileUploadState } from '../upload'
import { ExpiredPage, NoAccessPage } from './status-pages'

/** Warn before closing the tab while transfers run (registered only while needed: keeps bfcache). */
function useBeforeUnload(active: boolean): void {
  useEffect(() => {
    if (!active) {
      return
    }

    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = true
    }

    window.addEventListener('beforeunload', handler)

    return () => window.removeEventListener('beforeunload', handler)
  }, [active])
}

export function SharePage({ code }: { code: string }): JSX.Element {
  const store = useMemo(() => createShareStore(code), [code])

  const uploads = useMemo(
    () =>
      createUploadStore(code, {
        uploaderName,
        onFileReady: (file) => {
          store.insertFile(file)
          store.scheduleRefresh()
        },
        onLinkInvalid: () => store.markLinkInvalid(),
        onRefused: () => void store.refresh()
      }),
    [code, store]
  )

  const downloadHint = useDownloadHint()

  const downloads = useMemo(
    () =>
      createDownloadStore(code, {
        files: () => store.view()?.files ?? [],
        folderName: () => store.view()?.folder.name ?? ''
      }),
    [code, store]
  )

  const filesInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const [pendingDelete, setPendingDelete] = useState<DeleteTarget | null>(null)
  const [watching, setWatching] = useState<FileDto | null>(null)

  /** Signing out empties the cache: rendering again loads the folder as somebody with the link. */
  const signedIn = session.value?.authenticated === true

  const {
    data: view,
    error: loadError,
    refetch
  } = useQuery({ ...shareQuery(code), enabled: !store.linkInvalid.value })

  const error = loadError && errorCodeOf(loadError)
  const linkInvalid = store.linkInvalid.value || error === 'LINK_INVALID'
  const snapshot = uploads.snapshot.value
  const job = downloads.job.value
  const uploading = snapshot.active && !snapshot.paused

  const downloadingToDisk =
    job?.mode === 'directory' && job.snapshot.active && !job.snapshot.paused

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        store.recheckLink()
      }
    }

    document.addEventListener('visibilitychange', onVisible)

    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      store.dispose()
      uploads.dispose()
      downloads.dispose()
    }
  }, [store, uploads, downloads])

  useEffect(() => {
    if (error === 'LINK_INVALID') {
      store.markLinkInvalid()
    }
  }, [error, store])

  const wasActive = useRef(false)
  useEffect(() => {
    if (wasActive.current && !snapshot.active) {
      void store.refresh()
    }

    wasActive.current = snapshot.active
  }, [snapshot.active, store])

  const fileListVersion = view?.files
  const firstFiles = useRef(fileListVersion)
  useEffect(() => {
    if (firstFiles.current === fileListVersion) {
      return
    }

    firstFiles.current = fileListVersion

    if (downloads.job.value?.mode === 'zip') {
      void downloads.refreshZip()
    }
  }, [fileListVersion, downloads])

  useEffect(() => {
    if (view && view.folder.sharePath !== pathname.value) {
      navigate(view.folder.sharePath, { replace: true, force: true })
    }

    pageTitle.value = view?.folder.name ?? ''
  }, [view?.folder.sharePath, view?.folder.name])
  useEffect(
    () => () => {
      pageTitle.value = ''
    },
    []
  )

  useBeforeUnload(uploading || downloadingToDisk)
  useEffect(
    () =>
      setLeaveGuard(() => {
        const s = uploads.snapshot.value

        if (s.active && !s.paused) {
          return t('share.leaveConfirm')
        }

        if (downloads.isBusy()) {
          return t('download.leaveConfirm')
        }

        return null
      }),
    [uploads, downloads]
  )

  const pendingIncomplete = useMemo(() => {
    if (!view) {
      return []
    }

    const busy = snapshot.files.filter((f) => f.status !== 'error')

    if (busy.length === 0) {
      return view.incompleteUploads
    }

    const ids = new Set<string>()
    const keys = new Set<string>()

    for (const f of busy) {
      if (f.uploadId) {
        ids.add(f.uploadId)
      }

      keys.add(`${f.clientPath}\u0000${f.size}`)
    }

    return view.incompleteUploads.filter(
      (u) => !ids.has(u.id) && !keys.has(`${u.clientPath}\u0000${u.size}`)
    )
  }, [view?.incompleteUploads, snapshot.files])

  if (linkInvalid || (!view && error === 'RATE_LIMITED')) {
    return <ExpiredPage rateLimited={!linkInvalid} />
  }

  if (error === 'NO_ACCESS') {
    return <NoAccessPage />
  }

  if (!view) {
    return (
      <div class={container}>
        <div class={page} aria-busy={!error}>
          {error ? (
            <div class="flex flex-col items-start gap-4" role="alert">
              <p class={`${body} flex items-start gap-2 text-ink`}>
                <Icon name="exclamation-triangle" class="fill-danger" />
                <span>{errorText(error)}</span>
              </p>
              <button
                type="button"
                class={btn.secondary}
                onClick={() => void refetch()}
              >
                {t('common.retry')}
              </button>
            </div>
          ) : (
            <Delayed>
              <div
                class="flex flex-col gap-3"
                aria-label={t('common.loading')}
                data-testid="loading"
              >
                <div class="h-4 w-32 animate-pulse rounded-sm bg-hover" />
                <div class="h-9 w-72 max-w-full animate-pulse rounded-sm bg-hover" />
                <div class="h-4 w-56 animate-pulse rounded-sm bg-hover" />
              </div>
            </Delayed>
          )}
        </div>
      </div>
    )
  }

  const { viewer, manage } = view
  const isOwner = viewer.kind === 'team'
  const ownerFiles = view.files.filter((f) => f.uploader.kind === 'team')

  const receivedFiles =
    ownerFiles.length === 0
      ? view.files
      : view.files.filter((f) => f.uploader.kind !== 'team')

  const displayName = branding.value.displayName.trim()
  const ownerName = displayName || t('share.ownerFallback')

  const quota = view.folder.quotaBytes

  const folderFull =
    quota > 0 &&
    view.folder.usedBytes + view.folder.reservedBytes >= quota &&
    !snapshot.active

  const instanceFull =
    !snapshot.active &&
    snapshot.files.some(
      (f) => f.status === 'error' && f.error === 'QUOTA_INSTANCE'
    )

  const presentation: DropPresentation = folderFull
    ? 'full'
    : instanceFull
      ? 'fullInstance'
      : view.files.length === 0 &&
          pendingIncomplete.length === 0 &&
          snapshot.files.length === 0
        ? 'large'
        : 'compact'

  const cancelIncomplete = async (u: IncompleteUploadDto) => {
    await api.abortUpload(code, u.id)
    store.removeIncomplete(u.id)
  }

  const discardAndRetry = async (f: FileUploadState) => {
    const ids = new Set<string>()

    if (f.uploadId) {
      ids.add(f.uploadId)
    }

    for (const u of view.incompleteUploads) {
      if (u.clientPath === f.clientPath && u.size === f.size) {
        ids.add(u.id)
      }
    }

    try {
      for (const id of ids) {
        await api.abortUpload(code, id)
        store.removeIncomplete(id)
      }
    } catch (e) {
      console.error(e)
    }

    uploads.retryFile(f.key)
  }

  const deleteFiles = async ({ files }: DeleteTarget) => {
    for (let i = 0; i < files.length; i += MAX_FILES_PER_DELETE) {
      const ids = files.slice(i, i + MAX_FILES_PER_DELETE).map((f) => f.id)

      try {
        await api.deleteFiles(code, ids)
      } catch (e) {
        if (handleOwnerError(e)) {
          return
        }

        if (isOwner && errorCodeOf(e) === 'FILE_NOT_YOURS') {
          ownerSessionEnded()

          return
        }

        if (accessLost(errorCodeOf(e)) || errorCodeOf(e) === 'FORBIDDEN') {
          void store.refresh()
        }

        throw e
      }

      const gone = new Set(ids)
      store.removeFiles(gone)
      uploads.forget(gone)
    }

    setPendingDelete(null)
    showToast(
      files.length === 1
        ? t('toast.fileDeleted')
        : tn('toast.filesDeleted', files.length, {
            count: formatNumber(files.length)
          })
    )
    void store.refresh()
  }

  const onDownload = (prefix: string, zip: boolean) => {
    if (!zip && downloads.directorySupported) {
      void downloads.startDirectory(prefix)
    } else {
      void downloads.startZip(prefix, true)
    }
  }

  const onDownloadAll = (prefix: string, zip: boolean) => {
    downloadHint.markSeen()
    onDownload(prefix, zip)
  }

  return (
    <>
      <div class={container}>
        <div class={page}>
          <FolderHeading
            view={view}
            owner={manage && { ...manage, store, uploading }}
            actions={
              view.files.length > 0 && (
                <DownloadAll
                  allFiles={view.files}
                  downloads={downloads}
                  onDownload={onDownloadAll}
                />
              )
            }
            note={
              <DownloadHint
                allFiles={view.files}
                downloads={downloads}
                seen={downloadHint.seen}
              />
            }
          />
          <DownloadPanel store={downloads} />
          {viewer.canUpload ? (
            <>
              <DropZone
                onSources={uploads.add}
                filesInput={filesInput}
                folderInput={folderInput}
                presentation={presentation}
                ownerName={ownerName}
                owner={isOwner}
              />
              {viewer.kind === 'link' && !signedIn && <UploaderNameField />}
              <AttentionBanner
                items={pendingIncomplete}
                onCancel={cancelIncomplete}
                onChooseFiles={() => filesInput.current?.click()}
                onChooseFolder={() => folderInput.current?.click()}
              />
              <ProgressPanel
                snapshot={snapshot}
                ownerName={ownerName}
                owner={isOwner}
                onPause={uploads.pause}
                onResume={uploads.resume}
                onCancel={(key) => {
                  const uploadId = snapshot.files.find(
                    (f) => f.key === key
                  )?.uploadId

                  void uploads.cancelFile(key).then(() => {
                    if (uploadId) {
                      store.removeIncomplete(uploadId)
                    }
                  })
                }}
                onRetry={uploads.retryFile}
                onDiscardAndRetry={(f) => void discardAndRetry(f)}
                onClearFinished={uploads.clearFinished}
              />
            </>
          ) : (
            view.files.length === 0 && (
              <p class={credit} data-testid="folder-empty">
                {t('files.emptyView')}
              </p>
            )
          )}
          <OwnerFiles
            files={ownerFiles}
            allFiles={view.files}
            displayName={displayName}
            isOwner={isOwner}
            onDelete={setPendingDelete}
            onWatch={setWatching}
          />
          <FileTree
            files={receivedFiles}
            allFiles={view.files}
            isOwner={isOwner}
            downloads={downloads}
            onDownload={onDownload}
            onDelete={setPendingDelete}
            onWatch={setWatching}
          />
        </div>
      </div>

      {watching && (
        <VideoDialog
          file={watching}
          onClose={(gone) => {
            setWatching(null)

            if (gone) {
              void store.refresh()
            }
          }}
        />
      )}

      {pendingDelete && (
        <ConfirmDialog
          title={t('files.deleteTitle', { name: baseName(pendingDelete.path) })}
          body={
            pendingDelete.dir
              ? tn(
                  pendingDelete.dir.partial
                    ? 'files.deleteFolderPartBody'
                    : 'files.deleteFolderBody',
                  pendingDelete.files.length,
                  {
                    count: formatNumber(pendingDelete.files.length),
                    size: formatBytes(
                      pendingDelete.files.reduce((a, f) => a + f.size, 0)
                    ),
                    path: pendingDelete.path
                  }
                )
              : t('files.deleteBody', { path: pendingDelete.path })
          }
          confirmLabel={
            pendingDelete.dir
              ? tn('files.deleteCount', pendingDelete.files.length, {
                  count: formatNumber(pendingDelete.files.length)
                })
              : t('files.deleteConfirm')
          }
          onCancel={() => setPendingDelete(null)}
          fallbackFocus={() =>
            document.getElementById(
              pendingDelete.files[0]?.uploader.kind === 'team'
                ? 'owner-files-title'
                : 'file-tree-title'
            ) ??
            document.getElementById('file-tree-title') ??
            document.querySelector<HTMLElement>('[data-testid="folder-title"]')
          }
          onConfirm={() => deleteFiles(pendingDelete)}
        />
      )}
    </>
  )
}
