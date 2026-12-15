/**
 * ZIP downloads.
 * Mounted by src/worker/index.ts AFTER the share has been resolved (code valid, not expired).
 *
 * D1 budget per request: one query (file list incl. the settings timezone) plus, for a GET download, one
 * debounced activity bump in waitUntil. R2: at most one ranged `get` per non-empty file of the
 * requested archive (≤ ZIP_MAX_FILES_PER_ARCHIVE).
 */
import type { Context } from 'hono'
import type { ZipArchiveDto, ZipManifestDto } from '../../shared/api'
import {
  ACTIVITY_DEBOUNCE_MS,
  ZIP_MAX_FILES_PER_ARCHIVE
} from '../../shared/constants'
import {
  assignDiskPaths,
  baseName,
  canonicalizeClientPath,
  diskSafeSegment,
  validatePath
} from '../../shared/paths'
import type { AppEnv } from '../env'
import type { ShareContext } from '../types'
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

/** One selected file, in archive order, with its final entry name. */
interface SelectedFile extends ZipEntryInput {
  createdAt: number
}

interface Selection {
  prefix: string
  timezone: string
  files: SelectedFile[]
  totalFileBytes: number
  /** Ordered runs of files, one per archive. */
  archives: SelectedFile[][]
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

// ---- per-isolate selection cache ----------------------------------------------------------------
// Entry names come from assignDiskPaths over the WHOLE selection, so every archive request
// (GET, HEAD, each browser resume Range request) would otherwise redo the naming of every file in
// the folder and rebuild/hash the layout — CPU that grows with the folder, not the archive. The D1
// query still runs on every request (it is the source of truth); when its rows are identical to the
// cached ones, the computed names, archive split and layouts are reused. Comparing the tuples is a
// cheap allocation-free scan. Bounded by entry count and total files so memory stays small.
const SELECTION_CACHE_MAX_ENTRIES = 8
const SELECTION_CACHE_MAX_FILES = 150_000

interface CachedSelection {
  tuples: FileTuple[]
  folderName: string
  maxFiles: number
  sel: Selection
}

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

    selectionCache.delete(k) // oldest first (Map keeps insertion order)
    total -= e.tuples.length
  }
}

async function loadSelection(
  c: Context<AppEnv>,
  share: ShareContext
): Promise<Selection> {
  const prefix = parsePrefix(c.req.query('prefix'))
  const db = c.env.DB
  const folderId = share.folder.id

  // One D1 call: the file list as raw tuples, with the instance ZIP timezone as a scalar column
  // (ShareContext carries no settings). Directory range on the exact (case-sensitive) path: "0"
  // (0x30) is the byte after "/" (0x2F). Ordered by (needs ZIP64 size, UTF-8 path bytes), so
  // no JS sort is needed.
  const cols =
    'id, path, size, crc32, last_modified, r2_key, created_at, (SELECT zip_timezone FROM settings WHERE id = 1)'

  const stmt =
    prefix === ''
      ? db
          .prepare(
            `SELECT ${cols} FROM files WHERE folder_id = ? ORDER BY (size >= ?), path`
          )
          .bind(folderId, ZIP64_SIZE_THRESHOLD)
      : db
          .prepare(
            `SELECT ${cols} FROM files WHERE folder_id = ? AND path >= ? AND path < ? ORDER BY (size >= ?), path`
          )
          .bind(folderId, prefix + '/', prefix + '0', ZIP64_SIZE_THRESHOLD)

  const tuples = await stmt.raw<FileTuple>()

  if (tuples.length === 0) {
    throw new ApiError(404, 'FILE_NOT_FOUND', 'No files under this prefix')
  }

  const cacheKey = `${folderId}\u0000${prefix}`
  const cached = selectionCache.get(cacheKey)

  if (
    cached &&
    cached.folderName === share.folder.name &&
    cached.maxFiles === maxFilesPerArchive &&
    sameTuples(cached.tuples, tuples)
  ) {
    cacheSelection(cacheKey, cached) // mark as recently used

    return cached.sel
  }

  const tz = tuples[0]![7]
  const timezone = typeof tz === 'string' && tz !== '' ? tz : DEFAULT_TIMEZONE

  const dirName = prefix === '' ? '' : baseName(prefix)
  const strip = prefix.length + 1

  const rel = tuples.map(([id, path]) => ({
    id,
    path: prefix === '' ? path : `${dirName}/${path.slice(strip)}`
  }))

  const names = assignDiskPaths(rel)

  let totalFileBytes = 0

  const files: SelectedFile[] = tuples.map(
    ([id, , size, crc32, lastModified, key, createdAt]) => {
      totalFileBytes += size

      return { name: names.get(id)!, size, crc32, lastModified, key, createdAt }
    }
  )

  const sel: Selection = {
    prefix,
    timezone,
    files,
    totalFileBytes,
    archives: chunkArchives(files, maxFilesPerArchive),
    base: archiveBase(share.folder.name, prefix),
    layouts: new Map()
  }

  cacheSelection(cacheKey, {
    tuples,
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

/** GET /api/s/:code/zip?prefix= → ZipManifestDto (JSON). Touches no R2. */
export async function handleZipManifest(
  c: Context<AppEnv>,
  share: ShareContext
): Promise<Response> {
  const sel = await loadSelection(c, share)
  const archives: ZipArchiveDto[] = []

  for (let i = 1; i <= sel.archives.length; i++) {
    const layout = await archiveLayout(sel, i)
    archives.push({
      index: i,
      fileCount: layout.entries.length,
      size: layout.total,
      etag: layout.etag,
      filename: archiveFilename(sel.base, i, sel.archives.length),
      url: archiveUrl(share.code, sel.prefix, i, layout.version)
    })
  }

  const body: ZipManifestDto = {
    prefix: sel.prefix,
    fileCount: sel.files.length,
    totalFileBytes: sel.totalFileBytes,
    archives
  }

  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    }
  })
}

function bumpActivity(c: Context<AppEnv>, share: ShareContext): void {
  const now = c.get('now') ?? Date.now()

  const task = c.env.DB.prepare(
    'UPDATE folders SET last_activity_at = ? WHERE id = ? AND last_activity_at < ?'
  )
    .bind(now, share.folder.id, now - ACTIVITY_DEBOUNCE_MS)
    .run()
    .then(
      () => undefined,
      (e: unknown) => console.warn('zip activity bump failed', e)
    )

  waitUntil(c, task)
}

function waitUntil(c: Context<AppEnv>, p: Promise<unknown>): void {
  let ctx: ExecutionContext | undefined

  try {
    ctx = c.executionCtx as ExecutionContext
  } catch {
    ctx = undefined // no execution context (e.g. app.request in tests): the promise still runs
  }

  ctx?.waitUntil(p)
}

/** GET|HEAD /api/s/:code/zip/:index?prefix=&v= → archive bytes (200/206/416). */
export async function handleZipDownload(
  c: Context<AppEnv>,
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

  bumpActivity(c, share)
  const { readable, done } = streamZipRange(layout, c.env.FILES, start, end)
  waitUntil(
    c,
    done.catch((e: unknown) =>
      console.warn('zip stream aborted', e instanceof Error ? e.message : e)
    )
  )

  return new Response(readable, { status, headers })
}
