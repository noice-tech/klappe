/**
 * Completed files. "From {studio}" and "Files" use the same tree: hairline rows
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
import { buildTree, type DirNode } from '../../lib/tree'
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

interface TreeCtx {
  isOpen: (path: string) => boolean
  toggle: (path: string) => void
  isOwner: boolean
  busy: boolean
  /** null = no per-folder download (studio list). */
  onDownload: ((prefix: string, zip: boolean) => void) | null
  onDelete: (file: FileDto) => void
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
  const open = ctx.isOpen(dir.path)
  const groupId = `tree-${dir.path}`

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
          {/* The ⓘ slot of file rows stays empty, so right edges line up. */}
          <span class="size-10 sm:size-7" aria-hidden="true" />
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
          onDelete={ctx.onDelete}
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

export interface DownloadAllProps {
  /** Every completed file of the folder (Download all covers all of them). */
  allFiles: readonly FileDto[]
  downloads: DownloadStore
  onDownload: (prefix: string, zip: boolean) => void
}

/** Download all + Download as ZIP, the first-use hint and the running download's progress. */
export function DownloadAll({
  allFiles,
  downloads,
  onDownload
}: DownloadAllProps): JSX.Element | null {
  const busy = downloads.isBusy()
  const [hintSeen, setHintSeen] = useState(readHintSeen)

  if (allFiles.length === 0) {
    return null
  }

  const download = (zip: boolean) => {
    if (!hintSeen) {
      setHintSeen(true)

      try {
        localStorage.setItem(HINT_KEY, '1')
      } catch {
        /* storage unavailable */
      }
    }

    onDownload('', zip)
  }

  return (
    <div class="flex flex-col gap-2 sm:items-end">
      <div class="flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch">
        {downloads.directorySupported && (
          <button
            type="button"
            class={`${btnSmLead.ghost} max-sm:order-2 max-sm:self-start`}
            onClick={() => download(true)}
            disabled={busy}
            data-testid="download-all-zip"
          >
            <span class={touchTarget} aria-hidden="true" />
            <Icon name="archive-box" class="fill-muted" />
            {t('files.downloadZip')}
          </button>
        )}
        <button
          type="button"
          class={`${btnLead.primary} max-sm:w-full`}
          onClick={() => download(false)}
          disabled={busy}
          data-testid="download-all"
        >
          <Icon name="arrow-down-tray" class="fill-on-accent" />
          {t('files.downloadAllSize', {
            size: formatBytes(totalSize(allFiles))
          })}
        </button>
      </div>
      {downloads.directorySupported && !hintSeen && (
        <p class={`${credit} max-w-[40ch] text-pretty sm:text-right`}>
          {t('files.downloadHint')}
        </p>
      )}
    </div>
  )
}

export interface FileTreeProps {
  /** Files to show in the tree (the client's files; studio files are listed separately). */
  files: readonly FileDto[]
  /** Every completed file of the folder (Download all covers all of them). */
  allFiles: readonly FileDto[]
  isOwner: boolean
  downloads: DownloadStore
  onDownload: (prefix: string, zip: boolean) => void
  onDelete: (file: FileDto) => void
}

export function FileTree({
  files,
  allFiles,
  isOwner,
  downloads,
  onDownload,
  onDelete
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
    onDelete
  }

  return (
    // Hidden (not removed) while the folder is empty: the large drop zone is the empty state.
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
          {t('files.emptyClient')}
        </p>
      ) : (
        <ul role="list" class={divided} aria-label={t('files.title')}>
          <DirChildren dir={tree.root} depth={0} ctx={ctx} />
        </ul>
      )}
    </section>
  )
}

export interface StudioFilesProps {
  files: readonly FileDto[]
  studioName: string
  isOwner: boolean
  onDelete: (file: FileDto) => void
}

export function StudioFiles({
  files,
  studioName,
  isOwner,
  onDelete
}: StudioFilesProps): JSX.Element | null {
  const tree = useTree(files)

  if (files.length === 0) {
    return null
  }

  const ctx: TreeCtx = {
    isOpen: tree.isOpen,
    toggle: tree.toggle,
    isOwner,
    busy: false,
    onDownload: null,
    onDelete
  }

  return (
    <section
      data-testid="studio-files"
      aria-labelledby="studio-files-title"
      class="flex flex-col gap-4"
    >
      <SectionHead
        id="studio-files-title"
        title={
          studioName
            ? t('studio.titleNamed', { studio: studioName })
            : t('studio.title')
        }
        files={files}
      />
      <ul
        role="list"
        class={divided}
        aria-label={
          studioName
            ? t('studio.titleNamed', { studio: studioName })
            : t('studio.title')
        }
      >
        <DirChildren dir={tree.root} depth={0} ctx={ctx} />
      </ul>
    </section>
  )
}
