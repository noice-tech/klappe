/**
 * ZIP downloads.
 * Mounted by src/worker/index.ts AFTER the share has been resolved (code valid, not expired).
 *
 * D1 budget per request: two queries (file list incl. the settings timezone, folder list) plus, for a GET download, one
 * debounced activity bump in waitUntil. R2: at most one ranged `get` per non-empty file of the
 * requested archive (≤ ZIP_MAX_FILES_PER_ARCHIVE).
 */
import type { Context } from 'hono'
import type { ZipArchiveDto, ZipManifestDto } from '../../shared/api'
import { ZIP_MAX_FILES_PER_ARCHIVE } from '../../shared/constants'
import {
  assignDiskPaths,
  baseName,
  canonicalizeClientPath,
  diskSafeSegment,
  emptyDirs,
  foldedDirRange,
  foldPath,
  isUnderPrefix,
  joinPath,
  validatePath,
  withoutPrefix
} from '../../shared/paths'
import type { AppEnv } from '../env'
import { activityBump, type ShareContext } from '../db'
import { ApiError } from '../lib/errors'
import {
  contentDisposition,
  contentRange,
  httpDate,
  resolveRange
} from '../lib/range'
import {
  archiveFilename,
  buildLayout,
  chunkArchives,
  isDirectory,
  type ZipEntryInput,
  type ZipLayout
} from './layout'
import { streamZipRange } from './stream'

export { buildLayout, computeLayout } from './layout'

const ZIP64_SIZE_THRESHOLD = 0xffffffff
const DEFAULT_TIMEZONE = 'Europe/Berlin'

let maxFilesPerArchive = ZIP_MAX_FILES_PER_ARCHIVE

/**
 * Test hook: override the archive split size (integration tests use a small value). Pass no argument
 * to restore `ZIP_MAX_FILES_PER_ARCHIVE`. Not used by production code paths.
 */
export function setZipMaxFilesPerArchiveForTesting(
  n: number = ZIP_MAX_FILES_PER_ARCHIVE
): void {
  if (!Number.isInteger(n) || n < 1) {
    throw new RangeError('must be a positive integer')
  }

  maxFilesPerArchive = n
}

/** One selected file or empty folder, in archive order, with its final entry name. */
interface SelectedEntry extends ZipEntryInput {
  createdAt: number
}

interface Selection {
  prefix: string
  timezone: string
  fileCount: number
  totalFileBytes: number
  /** Ordered runs of entries, one per archive. */
  archives: SelectedEntry[][]
  base: string
  /** Built layouts by archive index (filled lazily; reused while the selection is cached). */
  layouts: Map<number, Promise<ZipLayout>>
}

type FileTuple = [
  id: string,
  path: string,
  size: number,
  crc32: number,
  lastModified: number,
  r2Key: string,
  createdAt: number,
  zipTimezone: string | null
]

/** `prefix` query → canonical directory path ("" = whole folder). */
function parsePrefix(raw: string | undefined): string {
  const prefix = canonicalizeClientPath(raw ?? '')

  if (prefix === '') {
    return ''
  }

  const problem = validatePath(prefix)

  if (problem !== null) {
    throw new ApiError(400, 'INVALID_PATH', 'Invalid prefix', {
      reason: problem
    })
  }

  return prefix
}

/** Folder name / last prefix segment as a single safe filename stem. */
function archiveBase(folderName: string, prefix: string): string {
  const raw = prefix === '' ? folderName : baseName(prefix)

  return diskSafeSegment(raw.replace(/\//g, '_').trim())
}

const SELECTION_CACHE_MAX_ENTRIES = 8
const SELECTION_CACHE_MAX_FILES = 150_000

interface CachedSelection {
  tuples: FileTuple[]
  dirs: string[]
  folderName: string
  maxFiles: number
  sel: Selection
}

/**
 * Per-isolate cache of the disk names, archive split and layouts of a selection, reused while its D1
 * rows are identical, so archive requests (GET, HEAD, each resume Range) do not redo per-folder work.
 */
const selectionCache = new Map<string, CachedSelection>()

function sameTuples(a: readonly FileTuple[], b: readonly FileTuple[]): boolean {
  if (a.length !== b.length) {
    return false
  }

  for (let i = 0; i < a.length; i++) {
    const x = a[i]!
    const y = b[i]!

    for (let j = 0; j < 8; j++) {
      if (x[j] !== y[j]) {
        return false
      }
    }
  }

  return true
}

function cacheSelection(key: string, entry: CachedSelection): void {
  selectionCache.delete(key)

  if (entry.tuples.length > SELECTION_CACHE_MAX_FILES) {
    return
  }

  selectionCache.set(key, entry)
  let total = 0

  for (const e of selectionCache.values()) {
    total += e.tuples.length
  }

  for (const [k, e] of selectionCache) {
    if (
      selectionCache.size <= SELECTION_CACHE_MAX_ENTRIES &&
      total <= SELECTION_CACHE_MAX_FILES
    ) {
      break
    }

    selectionCache.delete(k)
    total -= e.tuples.length
  }
}

async function loadSelection<E extends AppEnv>(
  c: Context<E>,
  share: ShareContext
): Promise<Selection> {
  const prefix = parsePrefix(c.req.query('prefix'))
  const db = c.env.DB
  const folderId = share.folder.id

  const cols =
    'id, path, size, crc32, last_modified, r2_key, created_at, (SELECT zip_timezone FROM settings WHERE id = 1)'

  const inPrefix = prefix === '' ? '' : ' AND path_fold >= ? AND path_fold < ?'
  const range = prefix === '' ? [] : foldedDirRange(prefix)

  const [tuples, dirRows] = await Promise.all([
    db
      .prepare(
        `SELECT ${cols} FROM files WHERE folder_id = ?${inPrefix} ORDER BY (size >= ?), path`
      )
      .bind(folderId, ...range, ZIP64_SIZE_THRESHOLD)
      .raw<FileTuple>(),
    db
      .prepare(
        `SELECT path, (SELECT zip_timezone FROM settings WHERE id = 1) FROM folder_dirs WHERE folder_id = ? ORDER BY path`
      )
      .bind(folderId)
      .raw<[path: string, zipTimezone: string | null]>()
  ])

  const dirs = emptyDirs(
    dirRows
      .map(([path]) => path)
      .filter(
        (d) => isUnderPrefix(d, prefix) || foldPath(d) === foldPath(prefix)
      ),
    tuples.map(([, path]) => path)
  )

  if (tuples.length === 0 && dirs.length === 0) {
    throw new ApiError(404, 'FILE_NOT_FOUND', 'No files under this prefix')
  }

  const timezone = tuples[0]?.[7] || dirRows[0]?.[1] || DEFAULT_TIMEZONE
  const cacheKey = `${folderId}\u0000${prefix}`
  const cached = selectionCache.get(cacheKey)

  if (
    cached &&
    cached.folderName === share.folder.name &&
    cached.maxFiles === maxFilesPerArchive &&
    cached.sel.timezone === timezone &&
    sameTuples(cached.tuples, tuples) &&
    cached.dirs.length === dirs.length &&
    cached.dirs.every((d, i) => d === dirs[i])
  ) {
    cacheSelection(cacheKey, cached)

    return cached.sel
  }

  /** Below the prefix, entry names start with its last segment. */
  const entryPath = (path: string) =>
    prefix === ''
      ? path
      : joinPath(baseName(prefix), withoutPrefix(path, prefix))

  const rel = tuples.map(([id, path]) => ({ id, path: entryPath(path) }))
  const relDirs = dirs.map(entryPath)
  const names = assignDiskPaths(rel, relDirs)

  let totalFileBytes = 0

  const entries: SelectedEntry[] = tuples.map(
    ([id, , size, crc32, lastModified, key, createdAt]) => {
      totalFileBytes += size

      return { name: names.get(id)!, size, crc32, lastModified, key, createdAt }
    }
  )

  for (const dir of relDirs) {
    entries.push({
      name: `${names.get(`${dir}/`)!}/`,
      size: 0,
      crc32: 0,
      lastModified: share.folder.createdAt,
      key: '',
      createdAt: share.folder.createdAt
    })
  }

  const sel: Selection = {
    prefix,
    timezone,
    fileCount: tuples.length,
    totalFileBytes,
    archives: chunkArchives(entries, maxFilesPerArchive),
    base: archiveBase(share.folder.name, prefix),
    layouts: new Map()
  }

  cacheSelection(cacheKey, {
    tuples,
    dirs,
    folderName: share.folder.name,
    maxFiles: maxFilesPerArchive,
    sel
  })

  return sel
}

function archiveLayout(sel: Selection, index: number): Promise<ZipLayout> {
  let p = sel.layouts.get(index)

  if (!p) {
    p = buildLayout(sel.archives[index - 1]!, {
      timezone: sel.timezone,
      archiveIndex: index,
      archiveCount: sel.archives.length
    })
    sel.layouts.set(index, p)
    p.catch(() => sel.layouts.delete(index))
  }

  return p
}

function archiveUrl(
  code: string,
  prefix: string,
  index: number,
  version: string
): string {
  return `/api/s/${encodeURIComponent(code)}/zip/${index}?prefix=${encodeURIComponent(prefix)}&v=${version}`
}

/** GET /api/s/:code/zip?prefix= → ZipManifestDto. Touches no R2. */
export async function handleZipManifest<E extends AppEnv>(
  c: Context<E>,
  share: ShareContext
): Promise<ZipManifestDto> {
  const sel = await loadSelection(c, share)
  const archives: ZipArchiveDto[] = []

  for (let i = 1; i <= sel.archives.length; i++) {
    const layout = await archiveLayout(sel, i)
    archives.push({
      index: i,
      fileCount: layout.entries.filter((e) => !isDirectory(e)).length,
      size: layout.total,
      etag: layout.etag,
      filename: archiveFilename(sel.base, i, sel.archives.length),
      url: archiveUrl(share.code, sel.prefix, i, layout.version)
    })
  }

  return {
    prefix: sel.prefix,
    fileCount: sel.fileCount,
    totalFileBytes: sel.totalFileBytes,
    archives
  }
}

/** GET|HEAD /api/s/:code/zip/:index?prefix=&v= → archive bytes (200/206/416). */
export async function handleZipDownload<E extends AppEnv>(
  c: Context<E>,
  share: ShareContext,
  index: number
): Promise<Response> {
  const sel = await loadSelection(c, share)

  if (!Number.isInteger(index) || index < 1 || index > sel.archives.length) {
    throw new ApiError(404, 'ZIP_ARCHIVE_NOT_FOUND', 'No such archive', {
      archives: sel.archives.length
    })
  }

  const layout = await archiveLayout(sel, index)
  const v = c.req.query('v')

  if (v !== undefined && v !== '' && v !== layout.version) {
    throw new ApiError(
      412,
      'ZIP_CHANGED',
      'The folder changed; fetch the ZIP manifest again',
      { etag: layout.etag }
    )
  }

  let lastModified = 0

  for (const f of sel.archives[index - 1]!) {
    if (f.createdAt > lastModified) {
      lastModified = f.createdAt
    }
  }

  const headers = new Headers({
    'content-type': 'application/zip',
    'content-disposition': contentDisposition(
      archiveFilename(sel.base, index, sel.archives.length)
    ),
    'accept-ranges': 'bytes',
    etag: layout.etag,
    'last-modified': httpDate(lastModified),
    'cache-control': 'private, no-transform'
  })

  const range = resolveRange(c.req.raw, layout.total, layout.etag, NaN)

  if (range.kind === 'unsatisfiable') {
    headers.set('content-range', `bytes */${layout.total}`)

    return new Response(null, { status: 416, headers })
  }

  const start = range.kind === 'partial' ? range.start : 0
  const end = range.kind === 'partial' ? range.end : layout.total - 1
  const status = range.kind === 'partial' ? 206 : 200

  if (range.kind === 'partial') {
    headers.set('content-range', contentRange(start, end, layout.total))
  }

  if (c.req.method === 'HEAD') {
    headers.set('content-length', String(end - start + 1))

    return new Response(null, { status, headers })
  }

  c.executionCtx.waitUntil(
    activityBump(c.var.db, share.folder.id, c.var.now).catch((e: unknown) =>
      console.warn('zip activity bump failed', e)
    )
  )
  const { readable, done } = streamZipRange(layout, c.env.FILES, start, end)
  c.executionCtx.waitUntil(
    done.catch((e: unknown) =>
      console.warn('zip stream aborted', e instanceof Error ? e.message : e)
    )
  )

  return new Response(readable, { status, headers })
}
