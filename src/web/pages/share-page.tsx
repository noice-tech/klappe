/**
 * "/<slug>-<code>" — the shared folder. Fixed order, the same in DOM, visual
 * and focus order: owner strip → title block (with Download all) → download progress → drop zone
 * → needs-attention banner → upload progress → "From {ownerName}" → Files. `?folder=<path>` opens a folder
 * inside it: a breadcrumb row appears above the drop zone, and everything from there on is about that folder.
 */
import { useQuery } from '@tanstack/preact-query'
import type { JSX } from 'preact'
import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { FileDto, IncompleteUploadDto } from '../../shared/api'
import { MAX_FILES_PER_DELETE } from '../../shared/constants'
import {
  ancestorDirs,
  baseName,
  canonicalizeClientPath,
  dirName,
  isInDir,
  isUnderPrefix
} from '../../shared/paths'
import { locale, t, tn } from '../i18n'
import { api } from '../lib/api-client'
import { accessLost, errorCodeOf, errorText } from '../lib/errors'
import { formatBytes, formatNumber } from '../lib/format'
import { buildTree, dirAt, type DirNode } from '../lib/tree'
import type { MenuItem } from '../components/menu'
import { refuseBusy, useDirActions } from '../components/share/dir-actions'
import { DirBar } from '../components/share/dir-bar'
import { AttentionBanner } from '../components/share/attention-banner'
import { DropZone, type DropPresentation } from '../components/share/drop-zone'
import {
  DownloadAll,
  DownloadHint,
  FileTree,
  OwnerFiles,
  SelectionBar,
  deleteTarget,
  useDownloadHint,
  type DeleteTarget,
  type Live,
  type Manage
} from '../components/share/file-tree'
import { DownloadPanel } from '../components/share/download-panel'
import { FolderHeading } from '../components/share/folder-heading'
import { LiveStatus } from '../components/share/live-row'
import { ProgressPanel } from '../components/share/progress-panel'
import {
  UploaderNameField,
  uploaderName
} from '../components/share/uploader-name-field'
import { VideoDialog } from '../components/share/video-dialog'
import { ConfirmDialog } from '../components/confirm-dialog'
import { Delayed } from '../components/delayed'
import { Icon } from '../components/icon'
import { body, btn, container, page } from '../components/ui'
import type { LiveUpload } from '../lib/live-upload'
import { shareQuery } from '../queries/share'
import { branding, pageTitle } from '../state/branding'
import { createDownloadStore } from '../state/downloads'
import { useLiveUploads } from '../state/live-uploads'
import { navigate, pathname, search, setLeaveGuard } from '../state/router'
import { handleOwnerError, ownerSessionEnded, session } from '../state/session'
import { createShareStore } from '../state/share'
import { showToast } from '../state/toast'
import {
  createUploadStore,
  placeSources,
  type FileUploadState,
  type UploadSource
} from '../upload'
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
        dirs: () => store.view()?.dirs ?? [],
        folderName: () => store.view()?.folder.name ?? ''
      }),
    [code, store]
  )

  const filesInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const [pendingDelete, setPendingDelete] = useState<DeleteTarget | null>(null)
  const [discarding, setDiscarding] = useState<LiveUpload | null>(null)
  const [watching, setWatching] = useState<FileDto | null>(null)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())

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

  const contents = useMemo(() => [], [view?.files, view?.dirs])
  const firstContents = useRef(contents)
  useEffect(() => {
    if (firstContents.current === contents) {
      return
    }

    firstContents.current = contents

    if (downloads.job.value?.mode === 'zip') {
      void downloads.refreshZip()
    }
  }, [contents, downloads])

  useEffect(() => {
    if (view && view.folder.sharePath !== pathname.value) {
      navigate(view.folder.sharePath + search.value, {
        replace: true,
        force: true
      })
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

  const live = useLiveUploads({
    store,
    view,
    snapshot,
    resumable: pendingIncomplete
  })

  const livePaths = [...live.live.keys()].join('\u0000')

  const wantedDir = canonicalizeClientPath(
    new URLSearchParams(search.value).get('folder') ?? ''
  )

  /** Without files that were deleted since they were ticked. */
  const selected = useMemo(
    () => new Set(view?.files.map((f) => f.id).filter((id) => ticked.has(id))),
    [view?.files, ticked]
  )

  const currentLocale = locale()

  const root = useMemo(
    () =>
      buildTree(
        view?.files ?? [],
        view?.dirs ?? [],
        livePaths ? livePaths.split('\u0000') : [],
        currentLocale
      ),
    [view?.files, view?.dirs, livePaths, currentLocale]
  )

  const opened = dirAt(root, wantedDir)

  /** A folder that is gone opens the closest one that is left. */
  const node =
    opened ??
    ancestorDirs(wantedDir).reduce((n, d) => dirAt(root, d) ?? n, root)

  const dir = node.path

  /** A folder can exist only because of uploads in progress, so they have to be known first. */
  const gone = !opened && live.loaded

  const dirUrl = (path: string) =>
    pathname.value +
    (path && `?folder=${encodeURIComponent(path).replaceAll('%2F', '/')}`)

  const actions = useDirActions({
    code,
    store,
    uploads,
    canManage: view?.viewer.kind === 'team',
    root,
    dir,
    openDir: (path) => navigate(dirUrl(path), { replace: true }),
    onMoved: () => setTicked(new Set())
  })

  const shownDir = useRef(view ? dir : null)
  useEffect(() => {
    if (shownDir.current !== null && shownDir.current !== dir) {
      setTicked(new Set())
      document
        .getElementById(dir === '' ? 'folder-title' : 'dir-title')
        ?.focus({ preventScroll: true })
    }

    shownDir.current = view ? dir : null
  }, [view, dir])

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

  const { viewer } = view
  /** The team may rename, move and delete folders and move files; creating them comes with uploading. */
  const isOwner = viewer.kind === 'team'

  const displayName = branding.value.displayName.trim()
  const ownerName = displayName || t('share.ownerFallback')

  const quota = view.folder.quotaBytes

  const folderFull =
    quota > 0 &&
    view.folder.usedBytes + view.folder.reservedBytes >= quota &&
    !snapshot.active

  const unfinishedHere = live.unfinished.filter((u) =>
    isUnderPrefix(u.clientPath, dir)
  )

  const instanceFull =
    !snapshot.active &&
    snapshot.files.some(
      (f) => f.status === 'error' && f.error === 'QUOTA_INSTANCE'
    )

  const presentation: DropPresentation = folderFull
    ? 'full'
    : instanceFull
      ? 'fullInstance'
      : dir === '' &&
          view.files.length === 0 &&
          pendingIncomplete.length === 0 &&
          snapshot.files.length === 0
        ? 'large'
        : 'compact'

  const cancelIncomplete = async (u: IncompleteUploadDto) => {
    await api.abortUpload(code, u.id)
    store.removeIncomplete(u.id)
  }

  /** The id is only in the folder view, which can be older than the upload. */
  const discardLive = async ({ path }: LiveUpload) => {
    const find = () =>
      store.view()?.incompleteUploads.find((u) => u.path === path)

    if (!find()) {
      await store.refresh()
    }

    const u = find()

    if (u) {
      await cancelIncomplete(u)
    }

    setDiscarding(null)
    await store.refresh()
  }

  const liveRows: Live = {
    byPath: live.live,
    onDiscard: (u) =>
      isOwner || (viewer.canUpload && u.uploader.kind === 'link')
        ? setDiscarding
        : undefined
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

  const deleteFiles = async ({ files, path, dir: whole }: DeleteTarget) => {
    const dirDelete = isOwner && whole !== undefined
    let remaining = 0

    if (dirDelete) {
      refuseBusy(uploads, path)
    }

    for (
      let i = 0;
      i < files.length || (dirDelete && i === 0);
      i += MAX_FILES_PER_DELETE
    ) {
      const ids = files.slice(i, i + MAX_FILES_PER_DELETE).map((f) => f.id)

      try {
        if (dirDelete) {
          remaining = (await api.deleteDir(code, path, ids)).remaining
        } else {
          await api.deleteFiles(code, ids, whole && path)
        }
      } catch (e) {
        if (handleOwnerError(e)) {
          return
        }

        if (
          isOwner &&
          ['FILE_NOT_YOURS', 'FORBIDDEN'].includes(errorCodeOf(e))
        ) {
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
      dirDelete
        ? t(remaining > 0 ? 'dirs.newFilesKept' : 'toast.folderDeleted')
        : files.length === 1
          ? t('toast.fileDeleted')
          : tn('toast.filesDeleted', files.length, {
              count: formatNumber(files.length)
            })
    )
    await store.refresh()

    if (dirDelete && remaining === 0 && isInDir(dir, path)) {
      navigate(dirUrl(dirName(path)), { replace: true })
    }
  }

  const onDownload = (prefix: string, zip: boolean) => {
    if (!zip && downloads.directorySupported) {
      void downloads.startDirectory(prefix)
    } else {
      void downloads.startZip(prefix, true)
    }
  }

  const addSources = (sources: UploadSource[]) =>
    uploads.add(placeSources(sources, dir, pendingIncomplete))

  const dirMenu = (d: DirNode): MenuItem[] => [
    {
      label: t('dirs.renameItem'),
      icon: 'pencil',
      onSelect: () => actions.renameDir(d.path),
      testid: 'dir-rename'
    },
    {
      label: t('dirs.moveItem'),
      icon: 'folder',
      onSelect: () => actions.moveItem({ dir: d.path }),
      testid: 'dir-move'
    },
    {
      label: t('ownerBar.deleteFolderItem'),
      icon: 'trash',
      tone: 'danger',
      onSelect: () => setPendingDelete(deleteTarget(d, true)),
      testid: 'folder-delete'
    }
  ]

  const manage: Manage | undefined = isOwner
    ? {
        menu: dirMenu,
        move: {
          drag: actions.drag,
          selected,
          toggle: (f) =>
            setTicked((cur) => {
              const next = new Set(cur)

              if (!next.delete(f.id)) {
                next.add(f.id)
              }

              return next
            }),
          open: actions.moveItem
        }
      }
    : undefined

  const onDownloadAll = (prefix: string, zip: boolean) => {
    downloadHint.markSeen()
    onDownload(prefix, zip)
  }

  return (
    <>
      <div class={container}>
        <div class={page}>
          <FolderHeading
            code={code}
            view={view}
            owner={view.manage && { ...view.manage, store, uploading }}
            actions={
              (view.files.length > 0 || view.dirs.length > 0) && (
                <DownloadAll
                  node={root}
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
          {(dir !== '' || gone) && (
            <div class="flex flex-col gap-3">
              {gone && (
                <p
                  class={`${body} flex items-start gap-2 text-ink`}
                  role="status"
                  data-testid="dir-gone"
                >
                  <Icon name="information-circle" class="fill-warning" />
                  <span>{t('dirs.gone', { name: baseName(wantedDir) })}</span>
                </p>
              )}
              {dir !== '' && (
                <DirBar
                  node={node}
                  folderName={view.folder.name}
                  dirUrl={dirUrl}
                  downloads={downloads}
                  onDownload={onDownloadAll}
                  drag={manage?.move.drag}
                  menu={manage && !node.pending ? manage.menu(node) : []}
                />
              )}
            </div>
          )}
          {viewer.canUpload && (
            <>
              <DropZone
                dirName={dir === '' ? null : node.name}
                onSources={addSources}
                filesInput={filesInput}
                folderInput={folderInput}
                presentation={presentation}
                ownerName={ownerName}
                owner={isOwner}
              />
              {viewer.kind === 'link' && !signedIn && <UploaderNameField />}
              <AttentionBanner
                items={unfinishedHere}
                dirs={view.dirs}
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
          )}
          <OwnerFiles
            node={node}
            displayName={displayName}
            isOwner={isOwner}
            onDelete={setPendingDelete}
            onWatch={setWatching}
            live={liveRows}
            manage={manage}
          />
          <LiveStatus {...live} />
          <FileTree
            node={node}
            dirUrl={dirUrl}
            downloads={downloads}
            onDownload={onDownload}
            onDelete={setPendingDelete}
            onWatch={setWatching}
            live={liveRows}
            manage={manage}
            onNewDir={viewer.canUpload ? actions.newDir : undefined}
          />
          {selected.size > 0 && (
            <SelectionBar
              count={selected.size}
              total={node.files.length}
              onSelectAll={() =>
                setTicked(new Set(node.files.map((f) => f.id)))
              }
              onMove={() => actions.moveItem({ fileIds: [...selected] })}
              onClear={() => setTicked(new Set())}
            />
          )}
        </div>
      </div>

      {actions.dialog}

      {watching && (
        <VideoDialog
          code={code}
          file={watching}
          onClose={(gone) => {
            setWatching(null)

            if (gone) {
              void store.refresh()
            }
          }}
        />
      )}

      {discarding && (
        <ConfirmDialog
          title={t('live.discardTitle', { name: baseName(discarding.path) })}
          body={t('live.discardBody')}
          confirmLabel={t('attention.cancel')}
          onCancel={() => setDiscarding(null)}
          onConfirm={() => discardLive(discarding)}
          fallbackFocus={() => document.getElementById('file-tree-title')}
        />
      )}

      {pendingDelete && (
        <ConfirmDialog
          title={t('files.deleteTitle', { name: baseName(pendingDelete.path) })}
          body={
            pendingDelete.dir && pendingDelete.files.length === 0
              ? t('dirs.deleteEmptyBody', { path: pendingDelete.path })
              : pendingDelete.dir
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
            pendingDelete.dir && isOwner
              ? t('ownerBar.deleteConfirm')
              : pendingDelete.dir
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
