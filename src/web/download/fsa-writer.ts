/**
 * Directory-mode writer: one file of a "Download all" into a File System Access directory
 * Streams `fetch` bodies into a FileSystemWritableFileStream with
 * bounded memory (one coalescing buffer of ≤ WRITE_CHUNK_BYTES per active file), resumes partial
 * files with `Range` + `If-Range`, and commits at geometric checkpoints.
 */
import type { AnyErrorCode, FileDto } from '../../shared/api'
import { baseName, dirName, withCopySuffix } from '../../shared/paths'
import { DOWNLOAD_DEFAULTS } from '../../shared/constants'
import { toApiClientError } from '../lib/api-client'
import type { FileDownloadState, FileDownloadStatus } from './types'
import type { OwnershipStore } from './ownership'

/** Received bytes are coalesced into one write() of up to this size (fewer IPC round trips). */
const WRITE_CHUNK_BYTES = 4 * 1024 * 1024

/** Attempts for retryable HTTP errors (5xx, 429). Network errors retry without limit while online. */
const MAX_HTTP_ATTEMPTS = 8

/** Alternative names tried for a file whose name is taken by a foreign file: "name (1).ext" … */
const MAX_ALTERNATIVE_NAMES = 999

// ---- errors and control -------------------------------------------------------------------------

/** A per-file failure with the error code the UI shows. `fatal` stops the whole engine. */
export class DownloadError extends Error {
  constructor(
    readonly code: AnyErrorCode,
    message: string,
    readonly fatal = false
  ) {
    super(message)
    this.name = 'DownloadError'
  }
}

/** Thrown internally when the engine asked this file to stop (pause or cancel). */
export class StopRequested extends Error {
  constructor(readonly kind: 'pause' | 'cancel') {
    super(kind)
    this.name = 'StopRequested'
  }
}

function domName(e: unknown): string {
  return typeof e === 'object' && e !== null && 'name' in e
    ? String((e as { name: unknown }).name)
    : ''
}

/** File System Access failure → error code. */
export function fsError(e: unknown, what: string): DownloadError {
  if (e instanceof DownloadError) {
    return e
  }

  const name = domName(e)

  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return new DownloadError('PERMISSION_DENIED', `${what}: ${name}`, true)
  }

  return new DownloadError('DISK_WRITE_FAILED', `${what}: ${name || String(e)}`)
}

/** Smallest uncommitted amount a visibilitychange → hidden commit is worth. */
const MIN_VISIBILITY_COMMIT_BYTES = 256 * 1024 * 1024

/**
 * A commit closes the writable (Chromium re-hashes the whole file) and the reopen copies the whole
 * partial file into a new .crswap on Windows/Linux. A commit requested because the tab was hidden is
 * therefore honoured only when the uncommitted part is large compared to what is already committed
 * (≥ max(256 MiB, committed/4)): every tab switch no longer costs a full copy, and the copy work of
 * these extra commits stays geometrically bounded like the regular checkpoints. Pause and cancel
 * always commit.
 */
export function visibilityCommitWorthIt(
  uncommitted: number,
  committed: number
): boolean {
  return (
    uncommitted > 0 &&
    uncommitted >= Math.max(MIN_VISIBILITY_COMMIT_BYTES, committed / 4)
  )
}

/**
 * Per-file control channel between the engine and a running file task: stop requests (pause,
 * cancel), commit requests (visibilitychange → hidden) and abortable waits.
 */
export class FileControl {
  stop: 'pause' | 'cancel' | null = null
  commitRequested = false
  private fetchAbort: AbortController | null = null
  private readonly wakers = new Set<() => void>()

  requestStop(kind: 'pause' | 'cancel'): void {
    if (this.stop === 'cancel') {
      return
    }

    this.stop = kind
    this.fetchAbort?.abort()
    this.wakeAll()
  }

  requestCommit(): void {
    this.commitRequested = true
  }

  /** The tab is visible again: a pending visibility commit is no longer needed. */
  cancelCommitRequest(): void {
    this.commitRequested = false
  }

  throwIfStopped(): void {
    if (this.stop) {
      throw new StopRequested(this.stop)
    }
  }

  newFetchSignal(): AbortSignal {
    this.fetchAbort = new AbortController()

    if (this.stop) {
      this.fetchAbort.abort()
    }

    return this.fetchAbort.signal
  }

  abortFetch(): void {
    this.fetchAbort?.abort()
    this.fetchAbort = null
  }

  /** Resolves after `ms`, or early when a stop is requested. */
  sleep(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      if (this.stop) {
        return resolve()
      }

      const done = () => {
        clearTimeout(timer)
        this.wakers.delete(done)
        resolve()
      }

      const timer = setTimeout(done, ms)
      this.wakers.add(done)
    })
  }

  /** Resolves when the browser reports being online, or early on a stop request. */
  waitOnline(): Promise<void> {
    return new Promise<void>((resolve) => {
      if (
        this.stop ||
        typeof navigator === 'undefined' ||
        navigator.onLine !== false
      ) {
        return resolve()
      }

      const done = () => {
        window.removeEventListener('online', done)
        this.wakers.delete(done)
        resolve()
      }

      window.addEventListener('online', done)
      this.wakers.add(done)
    })
  }

  private wakeAll(): void {
    for (const w of [...this.wakers]) {
      w()
    }
  }
}

// ---- directories ----------------------------------------------------------------------------------

export interface ResolvedDir {
  handle: FileSystemDirectoryHandle
  /** Actual relative disk path of this directory below the root ("" = root). */
  diskPath: string
}

/**
 * Creates (or opens) the directories of the assigned disk paths once per run. When a name is taken
 * by a foreign FILE, the directory goes to "name (1)", "name (2)"… (deterministic, because the
 * foreign file stays where it is). A name the browser rejects (TypeError) becomes "_<fileId>".
 */
export class DirectoryResolver {
  private readonly cache = new Map<string, Promise<ResolvedDir>>()
  constructor(private readonly root: FileSystemDirectoryHandle) {}

  get(assignedDir: string, fileId: string): Promise<ResolvedDir> {
    if (assignedDir === '') {
      return Promise.resolve({ handle: this.root, diskPath: '' })
    }

    let p = this.cache.get(assignedDir)

    if (!p) {
      p = (async () => {
        const parent = await this.get(dirName(assignedDir), fileId)

        return openChildDir(parent, baseName(assignedDir), fileId)
      })()
      this.cache.set(assignedDir, p)
      // A failure (e.g. permission) must not be cached forever: a retry after re-picking may work.
      p.catch(() => this.cache.delete(assignedDir))
    }

    return p
  }
}

async function openChildDir(
  parent: ResolvedDir,
  name: string,
  fileId: string
): Promise<ResolvedDir> {
  let base = name
  let fellBack = false

  for (let k = 0; k <= MAX_ALTERNATIVE_NAMES; k++) {
    const candidate = k === 0 ? base : `${base} (${k})`

    try {
      const handle = await parent.handle.getDirectoryHandle(candidate, {
        create: true
      })

      return {
        handle,
        diskPath: parent.diskPath
          ? `${parent.diskPath}/${candidate}`
          : candidate
      }
    } catch (e) {
      const n = domName(e)

      if (n === 'TypeMismatchError') {
        continue
      } // a file with that name exists

      if (n === 'TypeError' && !fellBack) {
        fellBack = true
        base = `_${fileId}`
        k = -1
        continue
      }

      throw fsError(e, `open directory "${candidate}"`)
    }
  }

  throw new DownloadError(
    'DISK_WRITE_FAILED',
    `no free directory name for "${name}"`
  )
}

// ---- one file -------------------------------------------------------------------------------------

/** Shared state of one engine run that the per-file tasks need. */
export interface WriterContext {
  store: OwnershipStore
  dirs: DirectoryResolver
  /** Folded assigned disk paths of every file in the selection (never used as alternative names). */
  reserved: ReadonlySet<string>
  /** Folded disk paths chosen in this run → fileId (prevents two tasks picking the same "(1)"). */
  claimed: Map<string, string>
  /** Called after bytes reached the writable (network bytes, for progress and speed). */
  onBytes(state: FileDownloadState, networkBytes: number): void
  /** Called after any status change of `state`. */
  onChange(state: FileDownloadState): void
}

export interface FileJob {
  file: FileDto
  /** Disk path from assignDiskPaths (relative to the root). */
  assignedPath: string
  /** Mutable state; the engine snapshots it. */
  state: FileDownloadState
}

type Target =
  | { kind: 'new'; dir: ResolvedDir; name: string; relDiskPath: string }
  | {
      kind: 'owned'
      handle: FileSystemFileHandle
      relDiskPath: string
      existing: number
    }

const fold = (p: string) => p.toLowerCase()

function setStatus(
  ctx: WriterContext,
  job: FileJob,
  status: FileDownloadStatus
): void {
  if (job.state.status === status) {
    return
  }

  job.state.status = status
  ctx.onChange(job.state)
}

function claim(ctx: WriterContext, job: FileJob, relDiskPath: string): boolean {
  const key = fold(relDiskPath)
  const holder = ctx.claimed.get(key)

  if (holder !== undefined && holder !== job.file.id) {
    return false
  }

  ctx.claimed.set(key, job.file.id)

  return true
}

/** Find the file on disk that this job may write (its own name, or the next free alternative). */
async function resolveTarget(
  ctx: WriterContext,
  job: FileJob
): Promise<Target> {
  const dir = await ctx.dirs.get(dirName(job.assignedPath), job.file.id)
  let leaf = baseName(job.assignedPath)

  // Never produce (or touch) a Chrome swap file name.
  if (/\.crswap$/i.test(leaf)) {
    leaf += '_'
  }

  let fellBack = false

  for (let k = 0; k <= MAX_ALTERNATIVE_NAMES; k++) {
    const name = k === 0 ? leaf : withCopySuffix(leaf, k)
    const relDiskPath = dir.diskPath ? `${dir.diskPath}/${name}` : name
    const own = relDiskPath === job.assignedPath

    if (!own && ctx.reserved.has(fold(relDiskPath))) {
      continue
    } // belongs to another file of the selection

    if (!claim(ctx, job, relDiskPath)) {
      continue
    }

    let handle: FileSystemFileHandle

    try {
      handle = await dir.handle.getFileHandle(name)
    } catch (e) {
      const n = domName(e)

      if (n === 'NotFoundError') {
        return { kind: 'new', dir, name, relDiskPath }
      }

      ctx.claimed.delete(fold(relDiskPath))

      if (n === 'TypeMismatchError') {
        continue
      } // a directory has this name

      if (n === 'TypeError' && !fellBack) {
        // The browser rejects this name: use "_<fileId>".
        fellBack = true
        leaf = `_${job.file.id}`
        k = -1
        continue
      }

      throw fsError(e, `open "${relDiskPath}"`)
    }

    let existing: number

    try {
      existing = (await handle.getFile()).size
    } catch (e) {
      ctx.claimed.delete(fold(relDiskPath))
      throw fsError(e, `read "${relDiskPath}"`)
    }

    const rec = await ctx.store.get(relDiskPath)

    if (rec && rec.fileId === job.file.id && rec.sha256 === job.file.sha256) {
      return { kind: 'owned', handle, relDiskPath, existing }
    }

    // A foreign file (or an older version): never overwrite or append — try the next name.
    ctx.claimed.delete(fold(relDiskPath))
  }

  throw new DownloadError(
    'DISK_WRITE_FAILED',
    `no free file name for "${job.assignedPath}"`
  )
}

async function openWritable(
  handle: FileSystemFileHandle,
  keepExistingData: boolean,
  position: number
): Promise<FileSystemWritableFileStream> {
  let w: FileSystemWritableFileStream

  try {
    w = await handle.createWritable({ keepExistingData })
  } catch (e) {
    throw fsError(e, 'createWritable')
  }

  if (position > 0) {
    try {
      await w.seek(position)
    } catch (e) {
      await w.abort().catch(() => undefined)
      throw fsError(e, 'seek')
    }
  }

  return w
}

function backoffMs(attempt: number, retryAfterSeconds?: number): number {
  const exp =
    Math.min(
      DOWNLOAD_DEFAULTS.maxDelayMs,
      DOWNLOAD_DEFAULTS.baseDelayMs * 2 ** attempt
    ) *
    (0.5 + Math.random() * 0.5)

  return retryAfterSeconds !== undefined
    ? Math.max(exp, retryAfterSeconds * 1000)
    : exp
}

const CONTENT_RANGE = /^bytes (\d+)-(\d+)\/(\d+|\*)$/

/**
 * Download one file of the selection into the directory. Resolves "done" or "skipped"; throws
 * DownloadError (failure) or StopRequested (pause/cancel; everything written so far is committed).
 */
export async function downloadFile(
  ctx: WriterContext,
  job: FileJob,
  ctl: FileControl
): Promise<'done' | 'skipped'> {
  const { file, state } = job
  const size = file.size
  setStatus(ctx, job, 'checking')
  ctl.throwIfStopped()

  const target = await resolveTarget(ctx, job)
  state.relPath = target.relDiskPath // differs from the assigned path → "saved as …"
  ctx.onChange(state)

  let handle: FileSystemFileHandle
  let start: number

  if (target.kind === 'new') {
    // The record goes first: it is the only proof that the file on disk is ours.
    await ctx.store.put(target.relDiskPath, {
      fileId: file.id,
      sha256: file.sha256,
      size
    })

    try {
      handle = await target.dir.handle.getFileHandle(target.name, {
        create: true
      })
    } catch (e) {
      throw fsError(e, `create "${target.relDiskPath}"`)
    }

    start = 0
  } else {
    handle = target.handle

    if (target.existing === size) {
      state.writtenBytes = size
      state.resumedFromBytes = size

      return 'skipped'
    }

    // existing > size: Klappe wrote it, so it may be truncated and rewritten.
    start = target.existing < size ? target.existing : 0
  }

  state.resumedFromBytes = start
  state.writtenBytes = start
  ctx.onChange(state)

  if (size === 0) {
    // createWritable() without keepExistingData starts empty; close() commits the empty file.
    const w = await openWritable(handle, false, 0)

    try {
      await w.close()
    } catch (e) {
      throw fsError(e, 'close')
    }

    return 'done'
  }

  // In the target.kind === "new" case the file exists empty; keepExistingData only matters for resume.
  let w: FileSystemWritableFileStream | null = await openWritable(
    handle,
    start > 0,
    start
  )

  let committed = start // bytes durable in the real file (a valid prefix)
  let pos = start // next byte offset to write
  let httpAttempts = 0
  let netAttempts = 0
  const url = file.downloadUrl
  const etag = `"${file.sha256}"`

  const commit = async () => {
    if (!w) {
      return
    }

    setStatus(ctx, job, 'committing')
    const cur = w
    w = null

    try {
      await cur.close()
    } catch (e) {
      throw fsError(e, 'close')
    }

    committed = pos
  }

  try {
    while (pos < size) {
      ctl.throwIfStopped()

      if (!w) {
        w = await openWritable(handle, pos > 0, pos)
      }

      const signal = ctl.newFetchSignal()

      const headers: Record<string, string> =
        pos > 0 ? { Range: `bytes=${pos}-`, 'If-Range': etag } : {}

      // --- request ---
      let res: Response

      try {
        res = await fetch(url, {
          headers,
          signal,
          cache: 'no-store',
          credentials: 'same-origin'
        })
      } catch {
        ctl.throwIfStopped()
        setStatus(ctx, job, 'retrying')
        await ctl.waitOnline()
        await ctl.sleep(backoffMs(netAttempts++))
        continue
      }

      if (res.status === 206) {
        const m = CONTENT_RANGE.exec(res.headers.get('content-range') ?? '')

        if (
          !m ||
          Number(m[1]) !== pos ||
          Number(m[2]) !== size - 1 ||
          (m[3] !== '*' && Number(m[3]) !== size)
        ) {
          await res.body?.cancel().catch(() => undefined)
          throw new DownloadError(
            'UNKNOWN',
            `unexpected Content-Range "${res.headers.get('content-range')}" at ${pos}/${size}`
          )
        }
      } else if (res.status === 200) {
        const len = res.headers.get('content-length')

        if (len !== null && Number(len) !== size) {
          await res.body?.cancel().catch(() => undefined)
          throw new DownloadError(
            'UNKNOWN',
            `unexpected Content-Length ${len} (expected ${size})`
          )
        }

        if (pos > 0) {
          // The validator did not match (If-Range) or the server ignored Range: rewrite from 0.
          try {
            await w.truncate(0)
            await w.seek(0)
          } catch (e) {
            await res.body?.cancel().catch(() => undefined)
            throw fsError(e, 'truncate')
          }

          pos = 0
          committed = 0
          state.writtenBytes = 0
          state.resumedFromBytes = 0
          ctx.onChange(state)
        }
      } else {
        const err = await toApiClientError(res)

        if (err.code === 'LINK_INVALID') {
          throw new DownloadError('LINK_INVALID', err.message, true)
        }

        if (
          err.code === 'DAILY_LIMIT' ||
          (err.retryable && httpAttempts < MAX_HTTP_ATTEMPTS)
        ) {
          if (err.code !== 'DAILY_LIMIT') {
            httpAttempts++
          }

          setStatus(ctx, job, 'retrying')
          await ctl.sleep(backoffMs(httpAttempts, err.retryAfterSeconds))
          continue
        }

        throw new DownloadError(err.code, `HTTP ${res.status}: ${err.message}`)
      }

      if (!res.body) {
        setStatus(ctx, job, 'retrying')
        await ctl.sleep(backoffMs(netAttempts++))
        continue
      }

      // --- body ---
      setStatus(ctx, job, 'downloading')
      const before = pos

      const outcome = await pumpBody(res.body, {
        size,
        getPos: () => pos,
        write: async (chunk, n) => {
          try {
            await w!.write(chunk)
          } catch (e) {
            throw fsError(e, 'write')
          }

          pos += n
          state.writtenBytes = pos
          ctx.onBytes(state, n)
        },
        shouldInterrupt: () =>
          ctl.stop !== null ||
          (ctl.commitRequested &&
            visibilityCommitWorthIt(pos - committed, committed)) ||
          pos - committed >=
            Math.max(DOWNLOAD_DEFAULTS.minCheckpointBytes, committed)
      })

      ctl.abortFetch()

      if (pos > before) {
        netAttempts = 0
        httpAttempts = 0
      }

      if (outcome === 'overflow') {
        throw new DownloadError(
          'UNKNOWN',
          `server sent more than ${size} bytes`
        )
      }

      if (pos >= size) {
        break
      }

      ctl.throwIfStopped()

      if (outcome === 'interrupted') {
        // Geometric checkpoint or visibilitychange → hidden: commit, then continue with a new Range request.
        ctl.commitRequested = false
        await commit()
        setStatus(ctx, job, 'downloading')
        continue
      }

      // "eof" before the end (truncated body) or a network error mid-body: retry from pos in the same writable.
      setStatus(ctx, job, 'retrying')
      await ctl.waitOnline()
      await ctl.sleep(backoffMs(netAttempts++))
    }

    await commit()
    let finalSize: number

    try {
      finalSize = (await handle.getFile()).size
    } catch (e) {
      throw fsError(e, 'verify')
    }

    if (finalSize !== size) {
      throw new DownloadError(
        'DISK_WRITE_FAILED',
        `file on disk has ${finalSize} bytes, expected ${size}`
      )
    }

    return 'done'
  } finally {
    ctl.abortFetch()

    if (w) {
      // Pause, cancel or failure: keep what was written (resumable next time). If the commit
      // itself fails (disk full), discard the swap file instead.
      const cur: FileSystemWritableFileStream = w
      w = null
      setStatus(ctx, job, 'committing')

      try {
        await cur.close()
      } catch {
        await cur.abort().catch(() => undefined)
      }
    }
  }
}

interface PumpOptions {
  size: number
  getPos(): number
  write(chunk: Blob | Uint8Array<ArrayBuffer>, n: number): Promise<void>
  shouldInterrupt(): boolean
}

/**
 * Read `body` and write it in coalesced chunks. Returns
 *  - "eof": the body ended (complete or short),
 *  - "interrupted": shouldInterrupt() became true (stop, commit request, checkpoint),
 *  - "network": reading failed (connection lost, fetch aborted),
 *  - "overflow": the server sent more than the file size.
 * Write errors propagate. Buffered bytes are always written before returning (they are valid).
 */
async function pumpBody(
  body: ReadableStream<Uint8Array<ArrayBuffer>>,
  o: PumpOptions
): Promise<'eof' | 'interrupted' | 'network' | 'overflow'> {
  const reader = body.getReader()
  let parts: Uint8Array<ArrayBuffer>[] = []
  let buffered = 0

  const flush = async () => {
    if (buffered === 0) {
      return
    }

    const chunk = parts.length === 1 ? parts[0]! : new Blob(parts)
    const n = buffered
    parts = []
    buffered = 0
    await o.write(chunk, n)
  }

  let outcome: 'eof' | 'interrupted' | 'network' | 'overflow' = 'eof'

  try {
    for (;;) {
      let r: ReadableStreamReadResult<Uint8Array<ArrayBuffer>>

      try {
        r = await reader.read()
      } catch {
        outcome = 'network'
        break
      }

      if (r.done) {
        break
      }

      const value = r.value

      if (o.getPos() + buffered + value.byteLength > o.size) {
        outcome = 'overflow'
        break
      }

      parts.push(value)
      buffered += value.byteLength

      if (buffered >= WRITE_CHUNK_BYTES) {
        await flush()
      }

      if (o.shouldInterrupt()) {
        outcome = 'interrupted'
        break
      }
    }

    if (outcome !== 'overflow') {
      await flush()
    }
  } finally {
    reader.cancel().catch(() => undefined)
    reader.releaseLock()
  }

  return outcome
}
