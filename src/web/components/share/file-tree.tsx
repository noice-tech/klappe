/**
 * Completed files. "From {ownerName}" and "Files" use the same tree: hairline rows
 * directly on the page, folders with a chevron toggle and ↓, files with ↓ and inline details.
 * The Files toolbar holds Collapse/Expand all. Download all (the one primary) and Download as ZIP
 * sit next to the folder title (DownloadAll), so they are above the fold on every screen.
 *
 * Test constraint: inside `file-tree` only folder toggles may carry `aria-expanded` (outside
 * file rows); e2e expands the tree by clicking every `[aria-expanded="false"]` there.
 */
import type { ComponentChildren, JSX } from 'preact'
import { useMemo, useState } from 'preact/hooks'
import type { FileDto } from '../../../shared/api'
import { lang, locale, t, tn } from '../../i18n'
import { formatBytes, formatNumber } from '../../lib/format'
import { buildTree, deletableFiles, type DirNode } from '../../lib/tree'
import type { DownloadStore } from '../../state/downloads'
import { Icon } from '../icon'
import { IconButton } from '../icon-button'
import {
  btnLead,
  btnSm,
  btnSmLead,
  credit,
  divided,
  focusRing,
  h2,
  touchTarget
} from '../ui'
import { FileRow, rowGrid } from './file-row'

/** Above this many files the tree starts collapsed (rendering 10k rows at once is slow). */
const EXPAND_ALL_LIMIT = 500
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

interface TreeCtx {
  isOpen: (path: string) => boolean
  toggle: (path: string) => void
  isOwner: boolean
  busy: boolean
  /** null = no per-folder download (ownerName list). */
  onDownload: ((prefix: string, zip: boolean) => void) | null
  onDelete: (target: DeleteTarget) => void
  onWatch: (file: FileDto) => void
  /** Does the folder at `path` hold more than `count` files, whoever sent them? */
  hasOthers: (path: string, count: number) => boolean
}

const hasOthersIn =
  (all: readonly FileDto[]) =>
  (path: string, count: number): boolean =>
    all.filter((f) => f.path.startsWith(`${path}/`)).length > count

function DirRow({
  dir,
  depth,
  ctx
}: {
  dir: DirNode
  depth: number
  ctx: TreeCtx
}): JSX.Element {
  const open = ctx.isOpen(dir.path)
  const groupId = `tree-${dir.path}`
  const deletable = useMemo(() => deletableFiles(dir), [dir])

  return (
    <li data-testid="tree-folder" data-path={dir.path}>
      <div class={rowGrid}>
        <div
          class="flex min-w-0 flex-col pl-(--indent) [--indent:calc(var(--depth)*--spacing(3))] sm:[--indent:calc(var(--depth)*--spacing(5))]"
          style={{ '--depth': String(depth) }}
        >
          <button
            type="button"
            class={`-mx-1 flex min-w-0 items-start gap-2 self-start rounded-sm px-1 text-left hover:bg-hover ${focusRing}`}
            aria-expanded={open}
            aria-controls={open ? groupId : undefined}
            onClick={() => ctx.toggle(dir.path)}
          >
            <Icon
              name={open ? 'chevron-down' : 'chevron-right'}
              class="fill-muted"
            />
            <Icon name="folder" class="fill-faint" />
            <span class="min-w-0 [overflow-wrap:anywhere]">
              <span class="font-medium text-ink">{dir.name}</span>
              <span class="text-muted">
                <span aria-hidden="true"> · </span>
                {tn('share.fileCount', dir.fileCount, {
                  count: formatNumber(dir.fileCount)
                })}
              </span>
            </span>
          </button>
          <p class={`${credit} pl-12 tabular-nums sm:hidden`}>
            {formatBytes(dir.size)}
          </p>
        </div>
        <p class="text-right text-muted tabular-nums max-sm:hidden">
          {formatBytes(dir.size)}
        </p>
        <span class="max-sm:hidden" aria-hidden="true" />
        <div class="flex justify-end gap-2 sm:-my-1 sm:gap-1">
          {ctx.onDownload ? (
            <IconButton
              icon="arrow-down-tray"
              label={t('files.downloadFolderLabel', { name: dir.name })}
              onClick={() => ctx.onDownload?.(dir.path, false)}
              disabled={ctx.busy}
              testid="folder-download"
              data-prefix={dir.path}
            />
          ) : (
            <span class="size-10 sm:size-7" aria-hidden="true" />
          )}
          {deletable.length > 0 ? (
            <IconButton
              icon="trash"
              label={t('files.deleteFolderLabel', { name: dir.name })}
              onClick={() =>
                ctx.onDelete({
                  path: dir.path,
                  files: deletable,
                  dir: { partial: ctx.hasOthers(dir.path, deletable.length) }
                })
              }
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

function DirChildren({
  dir,
  depth,
  ctx
}: {
  dir: DirNode
  depth: number
  ctx: TreeCtx
}): JSX.Element {
  return (
    <>
      {dir.dirs.map((d) => (
        <DirRow key={`d:${d.path}`} dir={d} depth={depth} ctx={ctx} />
      ))}
      {dir.files.map((f) => (
        <FileRow
          key={f.id}
          file={f}
          depth={depth}
          isOwner={ctx.isOwner}
          onDelete={(f) => ctx.onDelete({ path: f.path, files: [f] })}
          onWatch={ctx.onWatch}
        />
      ))}
    </>
  )
}

function useTree(files: readonly FileDto[]) {
  const currentLocale = locale()
  void lang.value

  const root = useMemo(
    () => buildTree(files, currentLocale),
    [files, currentLocale]
  )

  const [defaultOpen, setDefaultOpen] = useState(
    () => files.length <= EXPAND_ALL_LIMIT
  )

  const [toggled, setToggled] = useState<ReadonlySet<string>>(new Set())

  return {
    root,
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
  files,
  children
}: {
  id: string
  title: string
  files: readonly FileDto[]
  children?: ComponentChildren
}): JSX.Element {
  return (
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
      <div class="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 id={id} class={h2}>
          {title}
        </h2>
        <p class={`${credit} tabular-nums`}>
          {tn('share.fileCount', files.length, {
            count: formatNumber(files.length)
          })}
          <span aria-hidden="true"> · </span>
          {formatBytes(totalSize(files))}
        </p>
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
  /** Every completed file of the folder (Download all covers all of them). */
  allFiles: readonly FileDto[]
  downloads: DownloadStore
  onDownload: (prefix: string, zip: boolean) => void
}

/** Download as ZIP + Download all (buttons only; the hint is DownloadHint). */
export function DownloadAll({
  allFiles,
  downloads,
  onDownload
}: DownloadAllProps): JSX.Element | null {
  const busy = downloads.isBusy()

  if (allFiles.length === 0) {
    return null
  }

  return (
    <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
      <button
        type="button"
        class={`${btnLead.primary} whitespace-nowrap`}
        onClick={() => onDownload('', false)}
        disabled={busy}
        data-testid="download-all"
      >
        <Icon name="arrow-down-tray" class="fill-on-accent" />
        {t('files.downloadAllSize', {
          size: formatBytes(totalSize(allFiles))
        })}
      </button>
      {downloads.directorySupported && (
        <button
          type="button"
          class={`${btnSmLead.ghost} whitespace-nowrap max-sm:self-start`}
          onClick={() => onDownload('', true)}
          disabled={busy}
          data-testid="download-all-zip"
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
  /** Files to show in the tree (files received through the link; the owner's files are listed separately). */
  files: readonly FileDto[]
  /** Every completed file of the folder (Download all covers all of them). */
  allFiles: readonly FileDto[]
  isOwner: boolean
  downloads: DownloadStore
  onDownload: (prefix: string, zip: boolean) => void
  onDelete: (target: DeleteTarget) => void
  onWatch: (file: FileDto) => void
}

export function FileTree({
  files,
  allFiles,
  isOwner,
  downloads,
  onDownload,
  onDelete,
  onWatch
}: FileTreeProps): JSX.Element {
  const tree = useTree(files)
  const busy = downloads.isBusy()
  const totalCount = allFiles.length

  const ctx: TreeCtx = {
    isOpen: tree.isOpen,
    toggle: tree.toggle,
    isOwner,
    busy,
    onDownload,
    onDelete,
    onWatch,
    hasOthers: hasOthersIn(allFiles)
  }

  return (
    <section
      data-testid="file-tree"
      aria-labelledby="file-tree-title"
      class="flex flex-col gap-4"
      hidden={totalCount === 0}
    >
      <SectionHead id="file-tree-title" title={t('files.title')} files={files}>
        {tree.root.dirs.length > 0 && (
          <button
            type="button"
            class={`${btnSm.ghost} max-sm:-ml-2 sm:ml-auto`}
            onClick={() => tree.setAll(!tree.allOpen)}
          >
            <span class={touchTarget} aria-hidden="true" />
            {tree.allOpen ? t('files.collapseAll') : t('files.expandAll')}
          </button>
        )}
      </SectionHead>
      {files.length === 0 ? (
        <p class={`${credit} border-t border-line pt-3`}>
          {t('files.emptyReceived')}
        </p>
      ) : (
        <ul role="list" class={divided} aria-label={t('files.title')}>
          <DirChildren dir={tree.root} depth={0} ctx={ctx} />
        </ul>
      )}
    </section>
  )
}

export interface OwnerFilesProps {
  files: readonly FileDto[]
  /** Every completed file of the folder. */
  allFiles: readonly FileDto[]
  displayName: string
  isOwner: boolean
  onDelete: (target: DeleteTarget) => void
  onWatch: (file: FileDto) => void
}

export function OwnerFiles({
  files,
  allFiles,
  displayName,
  isOwner,
  onDelete,
  onWatch
}: OwnerFilesProps): JSX.Element | null {
  const tree = useTree(files)

  if (files.length === 0) {
    return null
  }

  const title = isOwner
    ? t(
        files.every((f) => f.uploader.you)
          ? 'ownerFiles.titleOwner'
          : 'ownerFiles.titleTeam'
      )
    : displayName
      ? t('ownerFiles.titleNamed', { ownerName: displayName })
      : t('ownerFiles.title')

  const ctx: TreeCtx = {
    isOpen: tree.isOpen,
    toggle: tree.toggle,
    isOwner,
    busy: false,
    onDownload: null,
    onDelete,
    onWatch,
    hasOthers: hasOthersIn(allFiles)
  }

  return (
    <section
      data-testid="owner-files"
      aria-labelledby="owner-files-title"
      class="flex flex-col gap-4"
    >
      <SectionHead id="owner-files-title" title={title} files={files} />
      <ul role="list" class={divided} aria-label={title}>
        <DirChildren dir={tree.root} depth={0} ctx={ctx} />
      </ul>
    </section>
  )
}
