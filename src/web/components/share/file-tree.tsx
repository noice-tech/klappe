/**
 * What is in the open folder: hairline rows directly on the page, folders with a chevron that unfolds them
 * in place, a link that opens them and ↓, files with ↓ and inline details. Files the owner put right into
 * the open folder are listed apart as "From {ownerName}".
 * The Files toolbar holds Collapse/Expand all and New folder. Download all (the one primary) and Download as ZIP
 * sit next to the folder title (DownloadAll), so they are above the fold on every screen.
 */
import type { ComponentChildren, JSX } from 'preact'
import { useMemo, useState } from 'preact/hooks'
import type { FileDto } from '../../../shared/api'
import { t, tn } from '../../i18n'
import { formatBytes, formatNumber } from '../../lib/format'
import { deletableFiles, filesIn, type DirNode } from '../../lib/tree'
import type { LiveUpload } from '../../lib/live-upload'
import type { DownloadStore } from '../../state/downloads'
import { Icon } from '../icon'
import { IconButton } from '../icon-button'
import { Link } from '../link'
import { MenuButton, type MenuItem } from '../menu'
import {
  btnLead,
  btnSm,
  btnSmLead,
  credit,
  divided,
  floating,
  focusRing,
  h2,
  touchTarget
} from '../ui'
import { useDropTarget } from './dir-actions'
import { FileRow, rowGrid, type FileMove } from './file-row'
import { LiveRow } from './live-row'

/** Above this many files the tree starts collapsed (rendering 10k rows at once is slow). */
const EXPAND_ALL_LIMIT = 500

/** Rows of one kind shown per folder, and added by "Show more". */
const ROWS_STEP = 500
const HINT_KEY = 'klappe.downloadHintSeen'

/** What a delete button asks to delete: one file, or the deletable files of a folder. */
export interface DeleteTarget {
  path: string
  files: readonly FileDto[]
  /** Set for a folder. */
  dir?: {
    /** The folder also holds files that are not deleted. */
    partial: boolean
  }
}

/** The uploads in progress in the list. */
export interface Live {
  byPath: ReadonlyMap<string, LiveUpload>
  /** Undefined for an upload this person may not discard. */
  onDiscard: (upload: LiveUpload) => ((upload: LiveUpload) => void) | undefined
}

interface TreeCtx {
  isOpen: (path: string) => boolean
  toggle: (path: string) => void
  dirUrl: (path: string) => string
  busy: boolean
  onDownload: (prefix: string, zip: boolean) => void
  onDelete: (target: DeleteTarget) => void
  onWatch: (file: FileDto) => void
  live: Live
  /** Set for people who may rename, move and delete folders and move files. */
  manage?: Manage
}

export interface Manage {
  /** The menu of a folder. */
  menu: (dir: DirNode) => readonly MenuItem[]
  move: FileMove
}

/** What deleting `dir` deletes: all of it for people who manage folders, else their own files in it. */
export function deleteTarget(dir: DirNode, manage: boolean): DeleteTarget {
  const files = manage ? filesIn(dir) : deletableFiles(dir)

  return {
    path: dir.path,
    files,
    dir: { partial: files.length < dir.fileCount }
  }
}

function DirRow({
  dir,
  depth,
  ctx
}: {
  dir: DirNode
  depth: number
  ctx: TreeCtx
}): JSX.Element {
  const empty = dir.dirs.length + dir.files.length + dir.uploads.length === 0

  const counts = [
    dir.fileCount > 0 &&
      tn('share.fileCount', dir.fileCount, {
        count: formatNumber(dir.fileCount)
      }),
    dir.uploadCount > 0 &&
      tn('live.count', dir.uploadCount, {
        count: formatNumber(dir.uploadCount)
      })
  ].filter(Boolean)

  const open = !empty && ctx.isOpen(dir.path)
  const groupId = `tree-${dir.path}`
  const manage = dir.pending ? undefined : ctx.manage
  const drag = manage?.move.drag
  const { over, handlers } = useDropTarget(drag, dir.path)

  const deletable = useMemo(
    () => !ctx.manage && deletableFiles(dir).length > 0,
    [dir, ctx.manage]
  )

  return (
    <li data-testid="tree-folder" data-path={dir.path}>
      <div
        class={`${rowGrid} ${over ? 'rounded-control bg-hover outline-2 -outline-offset-2 outline-accent-ui' : ''}`}
        data-over={over || undefined}
        draggable={drag !== undefined}
        onDragStart={drag && ((e) => drag.start(e, { dir: dir.path }))}
        onDragEnd={drag?.end}
        {...handlers}
      >
        <div
          class="flex min-w-0 flex-col pl-(--indent) [--indent:calc(var(--depth)*--spacing(3))] sm:[--indent:calc(var(--depth)*--spacing(5))]"
          style={{ '--depth': String(depth) }}
        >
          <div class="flex min-w-0 items-start gap-2">
            {empty ? (
              <span class="w-4 shrink-0" aria-hidden="true" />
            ) : (
              <button
                type="button"
                class={`relative -mx-1 shrink-0 rounded-sm px-1 hover:bg-hover ${focusRing}`}
                aria-expanded={open}
                aria-controls={open ? groupId : undefined}
                aria-label={t('dirs.expandLabel', { name: dir.name })}
                onClick={() => ctx.toggle(dir.path)}
                data-testid="folder-toggle"
              >
                <span class={touchTarget} aria-hidden="true" />
                <Icon
                  name={open ? 'chevron-down' : 'chevron-right'}
                  class="fill-muted"
                />
              </button>
            )}
            <Icon name="folder" class="fill-faint" />
            <span class="min-w-0 [overflow-wrap:anywhere]">
              <Link
                href={ctx.dirUrl(dir.path)}
                class={`-mx-1 rounded-sm px-1 font-medium text-ink hover:underline hover:decoration-line-strong hover:underline-offset-4 ${focusRing}`}
                data-testid="dir-open"
              >
                {dir.name}
              </Link>
              <span class="text-muted">
                <span aria-hidden="true"> · </span>
                {counts.join(' · ') || t('dirs.empty')}
              </span>
            </span>
          </div>
          {dir.fileCount > 0 && (
            <p class={`${credit} pl-12 tabular-nums sm:hidden`}>
              {formatBytes(dir.size)}
            </p>
          )}
        </div>
        <p class="text-right text-muted tabular-nums max-sm:hidden">
          {dir.fileCount > 0 && formatBytes(dir.size)}
        </p>
        <span class="max-sm:hidden" aria-hidden="true" />
        <div class="flex justify-end gap-2 sm:-my-1 sm:gap-1">
          <IconButton
            icon="arrow-down-tray"
            label={t('files.downloadFolderLabel', { name: dir.name })}
            onClick={() => ctx.onDownload(dir.path, false)}
            disabled={ctx.busy || dir.pending}
            testid="folder-download"
            data-prefix={dir.path}
          />
          {manage ? (
            <MenuButton
              label={t('dirs.menu', { name: dir.name })}
              testid="dir-menu"
              items={manage.menu(dir)}
            />
          ) : deletable ? (
            <IconButton
              icon="trash"
              label={t('files.deleteFolderLabel', { name: dir.name })}
              onClick={() => ctx.onDelete(deleteTarget(dir, false))}
              testid="folder-delete"
              data-prefix={dir.path}
            />
          ) : (
            <span class="size-10 sm:size-7" aria-hidden="true" />
          )}
        </div>
      </div>
      {open && (
        <ul id={groupId} role="group" class={divided}>
          <DirChildren dir={dir} depth={depth + 1} ctx={ctx} />
        </ul>
      )}
    </li>
  )
}

/** `files` and `uploads`: the ones to list, when not all of the folder's own. */
function DirChildren({
  dir,
  files = dir.files,
  uploads = dir.uploads,
  depth,
  ctx
}: {
  dir: DirNode
  files?: readonly FileDto[]
  uploads?: readonly string[]
  depth: number
  ctx: TreeCtx
}): JSX.Element {
  return (
    <>
      <Rows
        items={dir.dirs}
        render={(d) => (
          <DirRow key={`d:${d.path}`} dir={d} depth={depth} ctx={ctx} />
        )}
      />
      <LiveRows paths={uploads} depth={depth} live={ctx.live} />
      <FileRows files={files} depth={depth} ctx={ctx} />
    </>
  )
}

function LiveRows({
  paths,
  depth,
  live
}: {
  paths: readonly string[]
  depth: number
  live: Live
}): JSX.Element {
  return (
    <Rows
      items={paths}
      render={(path) => {
        const upload = live.byPath.get(path)

        return (
          upload && (
            <LiveRow
              key={`u:${path}`}
              upload={upload}
              depth={depth}
              onDiscard={live.onDiscard(upload)}
            />
          )
        )
      }}
    />
  )
}

function FileRows({
  files,
  depth,
  ctx
}: {
  files: readonly FileDto[]
  depth: number
  ctx: Pick<TreeCtx, 'onDelete' | 'onWatch' | 'manage'> & {
    showUploader?: boolean
  }
}): JSX.Element {
  return (
    <Rows
      items={files}
      render={(f) => (
        <FileRow
          key={f.id}
          file={f}
          depth={depth}
          showUploader={ctx.showUploader}
          onDelete={(f) => ctx.onDelete({ path: f.path, files: [f] })}
          onWatch={ctx.onWatch}
          move={ctx.manage?.move}
        />
      )}
    />
  )
}

/** List items, at most ROWS_STEP at first: thousands of rows at once make the page slow. */
function Rows<T>({
  items,
  render
}: {
  items: readonly T[]
  render: (item: T) => JSX.Element | undefined
}): JSX.Element {
  const [limit, setLimit] = useState(ROWS_STEP)
  const rest = items.length - limit

  return (
    <>
      {(rest > 0 ? items.slice(0, limit) : items).map(render)}
      {rest > 0 && (
        <li class="py-3 sm:py-2.5">
          <button
            type="button"
            class={btnSm.ghost}
            onClick={() => setLimit(limit + ROWS_STEP)}
            data-testid="rows-more"
          >
            <span class={touchTarget} aria-hidden="true" />
            {t('files.showMore', {
              count: formatNumber(Math.min(rest, ROWS_STEP)),
              rest: formatNumber(rest)
            })}
          </button>
        </li>
      )}
    </>
  )
}

/** Which folders are unfolded in place. */
function useExpanded(fileCount: number) {
  const [defaultOpen, setDefaultOpen] = useState(
    () => fileCount <= EXPAND_ALL_LIMIT
  )

  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set())

  return {
    allOpen: defaultOpen && toggled.size === 0,
    isOpen: (p: string) => defaultOpen !== toggled.has(p),
    toggle: (p: string) =>
      setToggled((cur) => {
        const next = new Set(cur)

        if (next.has(p)) {
          next.delete(p)
        } else {
          next.add(p)
        }

        return next
      }),
    setAll: (open: boolean) => {
      setDefaultOpen(open)
      setToggled(new Set())
    }
  }
}

function totalSize(files: readonly FileDto[]): number {
  let total = 0

  for (const f of files) {
    total += f.size
  }

  return total
}

function SectionHead({
  id,
  title,
  count,
  size,
  children
}: {
  id: string
  title: string
  count: number
  size: number
  children?: ComponentChildren
}): JSX.Element {
  return (
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id={id} class={h2}>
          {title}
        </h2>
        {count > 0 && (
          <p class={`${credit} tabular-nums`}>
            {tn('share.fileCount', count, { count: formatNumber(count) })}
            <span aria-hidden="true"> · </span>
            {formatBytes(size)}
          </p>
        )}
      </div>
      {children}
    </div>
  )
}

function readHintSeen(): boolean {
  try {
    return localStorage.getItem(HINT_KEY) === '1'
  } catch {
    return true
  }
}

/** First-use hint for Download all: shown until the first download starts. */
export function useDownloadHint(): { seen: boolean; markSeen: () => void } {
  const [seen, setSeen] = useState(readHintSeen)

  const markSeen = () => {
    if (seen) {
      return
    }

    setSeen(true)

    try {
      localStorage.setItem(HINT_KEY, '1')
    } catch {}
  }

  return { seen, markSeen }
}

export interface DownloadAllProps {
  /** The folder to download: the root, or the open subfolder. */
  node: DirNode
  downloads: DownloadStore
  onDownload: (prefix: string, zip: boolean) => void
}

/** Download as ZIP + Download all (buttons only; the hint is DownloadHint). */
export function DownloadAll({
  node,
  downloads,
  onDownload
}: DownloadAllProps): JSX.Element {
  const busy = downloads.isBusy()
  const root = node.path === ''

  return (
    <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
      <button
        type="button"
        class={`${root ? btnLead.primary : btnLead.secondary} whitespace-nowrap`}
        onClick={() => onDownload(node.path, false)}
        disabled={busy}
        data-testid={root ? 'download-all' : 'dir-download'}
      >
        <Icon
          name="arrow-down-tray"
          class={root ? 'fill-on-accent' : 'fill-muted'}
        />
        {t(root ? 'files.downloadAllSize' : 'files.downloadFolderSize', {
          size: formatBytes(node.size)
        })}
      </button>
      {downloads.directorySupported && (
        <button
          type="button"
          class={`${btnSmLead.ghost} whitespace-nowrap max-sm:self-start`}
          onClick={() => onDownload(node.path, true)}
          disabled={busy}
          data-testid={root ? 'download-all-zip' : 'dir-download-zip'}
        >
          <span class={touchTarget} aria-hidden="true" />
          <Icon name="archive-box" class="fill-muted" />
          {t('files.downloadZip')}
        </button>
      )}
    </div>
  )
}

/** "Saves the folders where you choose…": only where Download all saves into a folder. */
export function DownloadHint({
  allFiles,
  downloads,
  seen
}: {
  allFiles: readonly FileDto[]
  downloads: DownloadStore
  seen: boolean
}): JSX.Element | null {
  if (seen || allFiles.length === 0 || !downloads.directorySupported) {
    return null
  }

  return (
    <p class={`${credit} max-w-[60ch] text-pretty`}>
      {t('files.downloadHint')}
    </p>
  )
}

export interface FileTreeProps {
  /** The open folder. Its own files from the owner are in OwnerFiles; everything in its folders is here. */
  node: DirNode
  dirUrl: (path: string) => string
  downloads: DownloadStore
  onDownload: (prefix: string, zip: boolean) => void
  onDelete: (target: DeleteTarget) => void
  onWatch: (file: FileDto) => void
  live: Live
  manage?: Manage
  /** Set for people who may create folders. */
  onNewDir?: () => void
}

export function FileTree({
  node,
  dirUrl,
  downloads,
  onDownload,
  onDelete,
  onWatch,
  live,
  manage,
  onNewDir
}: FileTreeProps): JSX.Element {
  const tree = useExpanded(node.fileCount)
  const received = node.files.filter((f) => f.uploader.kind !== 'team')
  const owned = node.files.filter((f) => f.uploader.kind === 'team')

  const uploads = node.uploads.filter(
    (path) => live.byPath.get(path)?.uploader.kind !== 'team'
  )

  const ctx: TreeCtx = {
    isOpen: tree.isOpen,
    toggle: tree.toggle,
    dirUrl,
    busy: downloads.isBusy(),
    onDownload,
    onDelete,
    onWatch,
    live,
    manage
  }

  return (
    <section
      data-testid="file-tree"
      aria-labelledby="file-tree-title"
      class="flex flex-col gap-4"
    >
      <SectionHead
        id="file-tree-title"
        title={t('files.title')}
        count={node.fileCount - owned.length}
        size={node.size - totalSize(owned)}
      >
        <div class="flex items-center gap-2 max-sm:-ml-2 sm:ml-auto">
          {node.dirs.some(
            (d) => d.fileCount + d.uploadCount + d.dirs.length > 0
          ) && (
            <button
              type="button"
              class={btnSm.ghost}
              onClick={() => tree.setAll(!tree.allOpen)}
            >
              <span class={touchTarget} aria-hidden="true" />
              {tree.allOpen ? t('files.collapseAll') : t('files.expandAll')}
            </button>
          )}
          {onNewDir && (
            <button
              type="button"
              class={btnSmLead.ghost}
              onClick={onNewDir}
              data-testid="dir-new"
            >
              <span class={touchTarget} aria-hidden="true" />
              <Icon name="folder-plus" class="fill-muted" />
              {t('dirs.new')}
            </button>
          )}
        </div>
      </SectionHead>
      {node.dirs.length + received.length + uploads.length === 0 ? (
        <p class={`${credit} border-t border-line pt-3`}>
          {t(
            owned.length > 0
              ? 'files.emptyReceived'
              : node.path !== ''
                ? 'dirs.emptyHere'
                : onNewDir
                  ? 'files.empty'
                  : 'files.emptyView'
          )}
        </p>
      ) : (
        <ul role="list" class={divided} aria-label={t('files.title')}>
          <DirChildren
            key={node.path}
            dir={node}
            files={received}
            uploads={uploads}
            depth={0}
            ctx={ctx}
          />
        </ul>
      )}
    </section>
  )
}

export interface OwnerFilesProps {
  /** The open folder: its own files from the owner are listed. */
  node: DirNode
  displayName: string
  isOwner: boolean
  onDelete: (target: DeleteTarget) => void
  onWatch: (file: FileDto) => void
  live: Live
  manage?: Manage
}

export function OwnerFiles({
  node,
  displayName,
  isOwner,
  onDelete,
  onWatch,
  live,
  manage
}: OwnerFilesProps): JSX.Element | null {
  const files = node.files.filter((f) => f.uploader.kind === 'team')

  const uploads = node.uploads.filter(
    (path) => live.byPath.get(path)?.uploader.kind === 'team'
  )

  if (files.length + uploads.length === 0) {
    return null
  }

  const title = isOwner
    ? t(
        [...files, ...uploads.map((path) => live.byPath.get(path)!)].every(
          (f) => f.uploader.you
        )
          ? 'ownerFiles.titleOwner'
          : 'ownerFiles.titleTeam'
      )
    : displayName
      ? t('ownerFiles.titleNamed', { ownerName: displayName })
      : t('ownerFiles.title')

  return (
    <section
      data-testid="owner-files"
      aria-labelledby="owner-files-title"
      class="flex flex-col gap-4"
    >
      <SectionHead
        id="owner-files-title"
        title={title}
        count={files.length}
        size={totalSize(files)}
      />
      <ul role="list" class={divided} aria-label={title}>
        <LiveRows paths={uploads} depth={0} live={live} />
        <FileRows
          key={node.path}
          files={files}
          depth={0}
          ctx={{ showUploader: isOwner, onDelete, onWatch, manage }}
        />
      </ul>
    </section>
  )
}

/** What the checkboxes selected. Stays in view while scrolling through a long list. */
export function SelectionBar({
  count,
  total,
  onSelectAll,
  onMove,
  onClear
}: {
  count: number
  /** Files lying directly in the open folder. */
  total: number
  onSelectAll: () => void
  onMove: () => void
  onClear: () => void
}): JSX.Element {
  return (
    <div
      role="region"
      aria-label={t('dirs.selection')}
      data-testid="selection-bar"
      class={`${floating} sticky bottom-4 z-10 flex flex-wrap items-center gap-2 p-3 sm:self-center`}
    >
      <p
        class="px-1 text-base/6 font-medium text-ink tabular-nums sm:text-sm/6"
        role="status"
      >
        {tn('dirs.selected', count, { count: formatNumber(count) })}
      </p>
      <button
        type="button"
        class={btnSmLead.primary}
        onClick={onMove}
        data-testid="selection-move"
      >
        <span class={touchTarget} aria-hidden="true" />
        <Icon name="folder" class="fill-on-accent" />
        {t('dirs.moveItem')}
      </button>
      {count < total && (
        <button type="button" class={btnSm.ghost} onClick={onSelectAll}>
          <span class={touchTarget} aria-hidden="true" />
          {t('dirs.selectAll')}
        </button>
      )}
      <button type="button" class={btnSm.ghost} onClick={onClear}>
        <span class={touchTarget} aria-hidden="true" />
        {t('dirs.clearSelection')}
      </button>
    </div>
  )
}
