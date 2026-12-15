/**
 * Download engine entry.
 *
 * Directory mode (Chrome/Edge): `pickDirectory()` from the click, then `startDirectoryDownload()`
 * writes the selection into `<picked>/<rootName>/…`, skipping complete files and resuming partial
 * ones (fsa-writer.ts). ZIP mode (Safari/Firefox): `getZipManifest()` + one link per archive (zip.ts).
 */
import type { AnyErrorCode } from '../../shared/api'
import { DOWNLOAD_DEFAULTS } from '../../shared/constants'
import {
  assignDiskPaths,
  compareUtf8,
  diskSafeSegment,
  isUnderPrefix
} from '../../shared/paths'
import {
  DirectoryResolver,
  DownloadError,
  FileControl,
  StopRequested,
  downloadFile,
  fsError
} from './fsa-writer'
import type { FileJob, WriterContext } from './fsa-writer'
import { openOwnershipStore } from './ownership'
import type { OwnershipStore } from './ownership'
import type {
  DirectoryDownloadEngine,
  DownloadSelection,
  DownloadSnapshot,
  FileDownloadState,
  FileDownloadStatus
} from './types'

export type * from './types'

export { DownloadError } from './fsa-writer'

export { getZipManifest, zipArchiveLinks, isZipArchiveCurrent } from './zip'

export type { ZipLink } from './zip'

interface DirectoryPickerOptions {
  id?: string
  mode?: 'read' | 'readwrite'
  startIn?:
    | FileSystemHandle
    | 'desktop'
    | 'documents'
    | 'downloads'
    | 'music'
    | 'pictures'
    | 'videos'
}

type WindowWithPicker = Window & {
  showDirectoryPicker?: (
    options?: DirectoryPickerOptions
  ) => Promise<FileSystemDirectoryHandle>
}

/** True when showDirectoryPicker + createWritable are available (Chrome/Edge desktop). */
export function supportsDirectoryDownload(): boolean {
  if (typeof window === 'undefined') {
    return false
  }

  if (typeof (window as WindowWithPicker).showDirectoryPicker !== 'function') {
    return false
  }

  return (
    typeof FileSystemFileHandle !== 'undefined' &&
    'createWritable' in FileSystemFileHandle.prototype
  )
}

/**
 * Must be called from a user gesture. Resolves null when the user cancels the picker (or the
 * browser has no picker). Throws DownloadError PERMISSION_DENIED when the browser refuses (no
 * gesture, blocked system folder) and UNKNOWN for anything else.
 */
export async function pickDirectory(): Promise<FileSystemDirectoryHandle | null> {
  const picker =
    typeof window === 'undefined'
      ? undefined
      : (window as WindowWithPicker).showDirectoryPicker

  if (typeof picker !== 'function') {
    return null
  }

  try {
    return await picker.call(window, {
      id: 'klappe-download',
      mode: 'readwrite'
    })
  } catch (e) {
    const name = (e as { name?: string } | null)?.name

    if (name === 'AbortError') {
      return null
    }

    if (name === 'NotAllowedError' || name === 'SecurityError') {
      throw new DownloadError(
        'PERMISSION_DENIED',
        `showDirectoryPicker: ${name}`,
        true
      )
    }

    throw new DownloadError('UNKNOWN', `showDirectoryPicker: ${String(e)}`)
  }
}

/** Start writing `selection` into `<dir>/<rootName>/…` (skip complete files, resume partial ones). */
export function startDirectoryDownload(
  selection: DownloadSelection,
  dir: FileSystemDirectoryHandle
): DirectoryDownloadEngine {
  return new DirectoryEngine(selection, dir)
}

// ---- engine -------------------------------------------------------------------------------------

const FINAL: ReadonlySet<FileDownloadStatus> = new Set<FileDownloadStatus>([
  'skipped',
  'done',
  'error',
  'cancelled'
])

const NOTIFY_INTERVAL_MS = 200
const SPEED_SAMPLE_MS = 1_000
const SPEED_WINDOW_MS = 10_000

class DirectoryEngine implements DirectoryDownloadEngine {
  private readonly jobs: FileJob[]
  /** Indices of jobs waiting to start, ascending (= path order). */
  private pending: number[]
  private readonly running = new Map<number, FileControl>()
  private readonly listeners = new Set<(s: DownloadSnapshot) => void>()
  private ctx: WriterContext | null = null
  private store: OwnershipStore | null = null
  private paused = false
  private cancelled = false
  private fatal: AnyErrorCode | null = null
  private finished = false

  private snapshot: DownloadSnapshot
  private dirty = true
  private notifyTimer: ReturnType<typeof setTimeout> | null = null
  private lastNotify = 0

  private speedTimer: ReturnType<typeof setInterval> | null = null
  private bytesSinceSample = 0
  private lastSampleAt = 0
  private speed: number | null = null

  private readonly onVisibility = () => {
    if (typeof document === 'undefined') {
      return
    }

    const hidden = document.visibilityState === 'hidden'

    for (const ctl of this.running.values()) {
      if (hidden) {
        ctl.requestCommit()
      } else {
        ctl.cancelCommitRequest()
      }
    }
  }

  constructor(
    selection: DownloadSelection,
    private readonly dir: FileSystemDirectoryHandle
  ) {
    const prefix = selection.prefix

    const selected = selection.files
      .filter((f) => isUnderPrefix(f.path, prefix))
      .map((file) => ({
        file,
        rel: prefix === '' ? file.path : file.path.slice(prefix.length + 1)
      }))
      .sort((a, b) => compareUtf8(a.rel, b.rel))

    const disk = assignDiskPaths(
      selected.map((s) => ({ id: s.file.id, path: s.rel }))
    )

    this.jobs = selected.map(({ file }) => {
      const assignedPath = disk.get(file.id)!

      return {
        file,
        assignedPath,
        state: {
          fileId: file.id,
          relPath: assignedPath,
          size: file.size,
          writtenBytes: 0,
          resumedFromBytes: 0,
          status: 'queued',
          error: null
        }
      }
    })
    this.pending = this.jobs.map((_, i) => i)
    this.snapshot = this.buildSnapshot()

    if (this.jobs.length === 0) {
      this.finish()

      return
    }

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibility)
    }

    this.lastSampleAt = performance.now()
    this.speedTimer = setInterval(() => this.sampleSpeed(), SPEED_SAMPLE_MS)
    void this.setup(selection.rootName)
  }

  // ---- public API ----

  pause(): void {
    if (this.finished || this.cancelled || this.paused) {
      return
    }

    this.paused = true

    for (const ctl of this.running.values()) {
      ctl.requestStop('pause')
    }

    this.speed = null
    this.changed(true)
  }

  resume(): void {
    if (this.finished || this.cancelled || !this.paused) {
      return
    }

    this.paused = false
    this.lastSampleAt = performance.now()
    this.bytesSinceSample = 0
    this.changed(true)
    this.pump()
  }

  cancel(): void {
    if (this.finished || this.cancelled) {
      return
    }

    this.cancelled = true

    for (const i of this.pending) {
      this.setFinal(i, 'cancelled', null)
    }

    this.pending = []

    for (const ctl of this.running.values()) {
      ctl.requestStop('cancel')
    }

    this.changed(true)
    this.maybeFinish()
  }

  subscribe(listener: (s: DownloadSnapshot) => void): () => void {
    this.listeners.add(listener)
    listener(this.getSnapshot())

    return () => this.listeners.delete(listener)
  }

  getSnapshot(): DownloadSnapshot {
    if (this.dirty) {
      this.snapshot = this.buildSnapshot()
      this.dirty = false
    }

    return this.snapshot
  }

  // ---- setup and scheduling ----

  private async setup(rootName: string): Promise<void> {
    try {
      // A folder name is free text and may contain "/": keep it one segment.
      const rootSegment = diskSafeSegment(
        rootName.normalize('NFC').replace(/\//g, '_')
      )

      const root = await new DirectoryResolver(this.dir).get(
        rootSegment,
        'klappe'
      )

      this.store = await openOwnershipStore(root.handle)
      this.ctx = {
        store: this.store,
        dirs: new DirectoryResolver(root.handle),
        reserved: new Set(this.jobs.map((j) => j.assignedPath.toLowerCase())),
        claimed: new Map(),
        onBytes: (_state, n) => {
          this.bytesSinceSample += n
          this.changed(false)
        },
        onChange: () => this.changed(false)
      }
    } catch (e) {
      this.failAll(fsError(e, 'open download folder').code)

      return
    }

    if (this.cancelled) {
      this.maybeFinish()

      return
    }

    this.pump()
  }

  private pump(): void {
    const ctx = this.ctx

    if (!ctx) {
      return
    }

    while (
      !this.paused &&
      !this.cancelled &&
      this.fatal === null &&
      this.running.size < DOWNLOAD_DEFAULTS.fileConcurrency &&
      this.pending.length > 0
    ) {
      const index = this.pending.shift()!
      void this.runJob(ctx, index)
    }

    this.maybeFinish()
  }

  private async runJob(ctx: WriterContext, index: number): Promise<void> {
    const job = this.jobs[index]!
    const ctl = new FileControl()
    this.running.set(index, ctl)
    job.state.error = null

    try {
      const result = await downloadFile(ctx, job, ctl)
      this.setFinal(index, result, null)
    } catch (e) {
      if (e instanceof StopRequested) {
        if (this.fatal !== null) {
          this.setFinal(index, 'error', this.fatal)
        } else if (e.kind === 'cancel' || this.cancelled) {
          this.setFinal(index, 'cancelled', null)
        } else {
          this.requeue(index)
        }
      } else {
        const err = e instanceof DownloadError ? e : fsError(e, 'download')
        this.setFinal(index, 'error', err.code)

        if (err.fatal) {
          this.failAll(err.code)
        }
      }
    } finally {
      this.running.delete(index)
      this.changed(true)
      this.pump()
    }
  }

  private requeue(index: number): void {
    const job = this.jobs[index]!
    job.state.status = 'queued'
    // Keep path order: insert before the first pending index that is larger.
    const at = this.pending.findIndex((i) => i > index)

    if (at < 0) {
      this.pending.push(index)
    } else {
      this.pending.splice(at, 0, index)
    }
  }

  private setFinal(
    index: number,
    status: FileDownloadStatus,
    error: AnyErrorCode | null
  ): void {
    const s = this.jobs[index]!.state
    s.status = status
    s.error = error
  }

  /** LINK_INVALID or a lost permission: nothing else can succeed. */
  private failAll(code: AnyErrorCode): void {
    if (this.fatal !== null) {
      return
    }

    this.fatal = code

    for (const i of this.pending) {
      this.setFinal(i, 'error', code)
    }

    this.pending = []

    for (const ctl of this.running.values()) {
      ctl.requestStop('cancel')
    }

    this.changed(true)
    this.maybeFinish()
  }

  private maybeFinish(): void {
    if (this.finished || this.running.size > 0) {
      return
    }

    if (this.pending.length > 0 && !this.cancelled && this.fatal === null) {
      return
    }

    this.finish()
  }

  private finish(): void {
    this.finished = true

    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibility)
    }

    if (this.speedTimer !== null) {
      clearInterval(this.speedTimer)
    }

    this.speedTimer = null
    this.speed = null
    this.store?.close()
    this.store = null
    this.changed(true)
  }

  // ---- progress ----

  private sampleSpeed(): void {
    const now = performance.now()
    const dt = now - this.lastSampleAt

    if (dt <= 0) {
      return
    }

    const rate = (this.bytesSinceSample * 1000) / dt
    this.bytesSinceSample = 0
    this.lastSampleAt = now

    if (this.paused || this.running.size === 0) {
      this.speed = this.paused ? null : this.speed

      return
    }

    // Exponential moving average with a ~10 s time constant (network bytes only).
    const alpha = 1 - Math.exp(-dt / SPEED_WINDOW_MS)
    this.speed =
      this.speed === null ? rate : this.speed + alpha * (rate - this.speed)
    this.changed(false)
  }

  private buildSnapshot(): DownloadSnapshot {
    let totalBytes = 0
    let writtenBytes = 0
    let active = false
    const files: FileDownloadState[] = new Array(this.jobs.length)

    for (let i = 0; i < this.jobs.length; i++) {
      const s = this.jobs[i]!.state
      files[i] = { ...s }
      totalBytes += s.size
      writtenBytes += s.writtenBytes

      if (!FINAL.has(s.status)) {
        active = true
      }
    }

    const bytesPerSecond =
      this.paused || this.finished ? 0 : Math.max(0, this.speed ?? 0)

    const remaining = totalBytes - writtenBytes

    const etaSeconds =
      !active || this.paused
        ? null
        : remaining <= 0
          ? 0
          : bytesPerSecond > 0
            ? Math.ceil(remaining / bytesPerSecond)
            : null

    return {
      files,
      totalBytes,
      writtenBytes,
      bytesPerSecond,
      etaSeconds,
      active,
      paused: this.paused
    }
  }

  /** Mark the snapshot stale and notify listeners (throttled unless `immediate`). */
  private changed(immediate: boolean): void {
    this.dirty = true

    if (this.listeners.size === 0) {
      return
    }

    const now = performance.now()

    if (immediate || now - this.lastNotify >= NOTIFY_INTERVAL_MS) {
      if (this.notifyTimer !== null) {
        clearTimeout(this.notifyTimer)
      }

      this.notifyTimer = null
      this.emit()

      return
    }

    if (this.notifyTimer === null) {
      this.notifyTimer = setTimeout(
        () => {
          this.notifyTimer = null
          this.emit()
        },
        NOTIFY_INTERVAL_MS - (now - this.lastNotify)
      )
    }
  }

  private emit(): void {
    this.lastNotify = performance.now()
    const snap = this.getSnapshot()

    for (const l of [...this.listeners]) {
      try {
        l(snap)
      } catch (e) {
        console.error('download listener failed', e)
      }
    }
  }
}
