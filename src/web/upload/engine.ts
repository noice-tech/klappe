/**
 * Upload engine.
 *
 * Per file: fingerprint (first/last part SHA-256) → init (skip | hash_required | upload) →
 * single-part PUT, or a sequential whole-file hash pass that feeds part PUTs (only parts the server
 * does not have) → complete. The server is the authority on done parts; IndexedDB only caches the
 * whole-file hash state so a resume need not re-read the uploaded prefix.
 *
 * This module has no DOM dependencies: XHR, the hash Worker, IndexedDB and online/offline events
 * come in through `EngineDeps` (ports.ts). index.ts wires the browser implementations.
 */
import type {
  AnyErrorCode,
  FileDto,
  IncompleteUploadDto,
  InitUploadRequest,
  InitUploadResponse,
  PartUploadResponse,
  UploadSessionDto
} from '../../shared/api'
import {
  MAX_FILE_BYTES,
  MAX_PARTS,
  UPLOAD_DEFAULTS,
  partCountFor,
  partLength,
  partRange,
  partSizeFor
} from '../../shared/constants'
import { validatePath } from '../../shared/paths'
import { isUnreadableSource } from './collect-walk'
import type { SavedHashState } from './hash-protocol'
import {
  HashFailure,
  type EngineDeps,
  type EngineTiming,
  type HashPass,
  type PartHashEvent
} from './ports'
import {
  HASH_STATE_SAVE_INTERVAL_BYTES,
  IN_PROGRESS_MAX_WAIT_MS,
  MAX_FILE_RESTARTS,
  SpeedMeter,
  backoffDelay,
  classifyFailure,
  etaSeconds,
  fileKey,
  nextHashCredit,
  type FailureInfo
} from './policy'
import type {
  FileUploadState,
  FileUploadStatus,
  UploadEngine,
  UploadEngineOptions,
  UploadSnapshot,
  UploadSource
} from './types'

// ------------------------------------------------------------------------------------------------
// Small async helpers
// ------------------------------------------------------------------------------------------------

function abortError(): DOMException {
  return new DOMException('aborted', 'AbortError')
}

function isAbortError(e: unknown): boolean {
  return (e as { name?: unknown } | null)?.name === 'AbortError'
}

function isApiFailure(
  e: unknown
): e is FailureInfo & { details?: Record<string, unknown> } {
  if (!e || typeof e !== 'object') {
    return false
  }

  const o = e as { status?: unknown; code?: unknown }

  return typeof o.status === 'number' && typeof o.code === 'string'
}

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      return reject(abortError())
    }

    const t = setTimeout(
      () => {
        signal.removeEventListener('abort', onAbort)
        resolve()
      },
      Math.max(0, ms)
    )

    const onAbort = () => {
      clearTimeout(t)
      reject(abortError())
    }

    signal.addEventListener('abort', onAbort, { once: true })
  })
}

/** Resolve/reject with `p`, or reject with AbortError as soon as `signal` aborts. */
function abortable<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    p.catch(() => undefined)

    return Promise.reject(abortError())
  }

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError())
    signal.addEventListener('abort', onAbort, { once: true })
    p.then(
      (v) => {
        signal.removeEventListener('abort', onAbort)
        resolve(v)
      },
      (e) => {
        signal.removeEventListener('abort', onAbort)
        reject(e)
      }
    )
  })
}

/** Broadcast wake-up for every loop that waits for "something changed". */
class Pulse {
  private waiters = new Set<() => void>()
  wait(signal: AbortSignal, timeoutMs?: number): Promise<void> {
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        return reject(abortError())
      }

      let timer: ReturnType<typeof setTimeout> | undefined

      const done = () => {
        this.waiters.delete(done)
        signal.removeEventListener('abort', onAbort)

        if (timer !== undefined) {
          clearTimeout(timer)
        }

        resolve()
      }

      const onAbort = () => {
        this.waiters.delete(done)

        if (timer !== undefined) {
          clearTimeout(timer)
        }

        reject(abortError())
      }

      this.waiters.add(done)
      signal.addEventListener('abort', onAbort, { once: true })

      if (timeoutMs !== undefined) {
        timer = setTimeout(done, Math.max(0, timeoutMs))
      }
    })
  }
  fire(): void {
    const w = [...this.waiters]
    this.waiters.clear()

    for (const f of w) {
      f()
    }
  }
}

/** FIFO counting semaphore (global part-request slots). */
class Semaphore {
  private waiters: Array<{
    grant: () => void
    signal: AbortSignal
    onAbort: () => void
  }> = []
  constructor(private free: number) {}
  acquire(signal: AbortSignal): Promise<() => void> {
    if (signal.aborted) {
      return Promise.reject(abortError())
    }

    const release = this.releaser()

    if (this.free > 0) {
      this.free--

      return Promise.resolve(release)
    }

    return new Promise((resolve, reject) => {
      const entry = {
        signal,
        grant: () => {
          signal.removeEventListener('abort', entry.onAbort)
          resolve(release)
        },
        onAbort: () => {
          const i = this.waiters.indexOf(entry)

          if (i >= 0) {
            this.waiters.splice(i, 1)
          }

          reject(abortError())
        }
      }

      signal.addEventListener('abort', entry.onAbort, { once: true })
      this.waiters.push(entry)
    })
  }
  private releaser(): () => void {
    let released = false

    return () => {
      if (released) {
        return
      }

      released = true
      const next = this.waiters.shift()

      if (next) {
        next.grant()
      } else {
        this.free++
      }
    }
  }
}

// ------------------------------------------------------------------------------------------------
// Control-flow errors inside a file run
// ------------------------------------------------------------------------------------------------

/** Give up on this file with a user-facing code. */
class FatalError extends Error {
  constructor(
    readonly code: AnyErrorCode,
    message?: string
  ) {
    super(message ?? code)
  }
}

/** The server lost the session: restart the file from init. */
class RestartError extends Error {
  constructor(readonly code: AnyErrorCode) {
    super(code)
  }
}

/** complete() answered PARTS_MISSING: refresh doneParts and send what is missing. */
class PartsMissingError extends Error {}

/** LINK_INVALID: the whole engine stops. */
class LinkInvalidError extends Error {}

// ------------------------------------------------------------------------------------------------
// Engine state
// ------------------------------------------------------------------------------------------------

type Phase = 'hashing' | 'init' | 'uploading' | 'finishing'

interface Fingerprint {
  partSize: number
  first: string
  last: string
  /** Single-part files: whole-file sha256 + crc32 (same read). */
  whole: { sha256: string; crc32: number } | null
}

class Run {
  readonly ac = new AbortController()
  /** Set when the user cancelled (vs. dispose/link invalid). */
  cancelled = false
  phase: Phase = 'hashing'
  uploadId: string | null = null
  /** Bytes of parts the server confirmed. */
  doneBytes = 0
  /** Part number → bytes handed to the network in the current attempt. */
  readonly inflight = new Map<number, number>()
  /** Loops waiting in a backoff / in-progress / connectivity wait. */
  retryWaits = 0
  retryError: AnyErrorCode | null = null
  passActive = false
  /** Per-request controllers of in-flight part PUTs (aborted on pause). */
  readonly requests = new Set<AbortController>()
  /** Hooks for the current hash pass (pause/resume/flush). */
  passControl: { pause(): void; resume(): void; flush(): void } | null = null
  fingerprint: Fingerprint | null = null
  /** Ignore the part size of a listed unfinished session (it vanished; init rejected the size). */
  forceDefaultPartSize = false

  get signal(): AbortSignal {
    return this.ac.signal
  }
  throwIfAborted(): void {
    if (this.ac.signal.aborted) {
      throw abortError()
    }
  }
  inflightBytes(): number {
    let s = 0

    for (const v of this.inflight.values()) {
      s += v
    }

    return s
  }
}

interface Task {
  key: string
  source: UploadSource
  state: FileUploadState
  /** Last published immutable copy (reused while nothing changed). */
  published: FileUploadState | null
  dirty: boolean
  run: Run | null
  /** Placeholder for an entry that could not be read (collect-walk.ts). */
  unreadable: boolean
}

const FINAL: ReadonlySet<FileUploadStatus> = new Set([
  'done',
  'skipped',
  'error',
  'cancelled'
])

function defaultClientId(random: () => number): string {
  const alphabet =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-'

  const bytes = new Uint8Array(22)

  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.getRandomValues === 'function'
  ) {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(random() * 256)
    }
  }

  let out = ''

  for (const b of bytes) {
    out += alphabet[b & 63]
  }

  return out
}

function validPartSize(size: number, ps: unknown): ps is number {
  return (
    typeof ps === 'number' &&
    Number.isSafeInteger(ps) &&
    ps > 0 &&
    partCountFor(size, ps) <= MAX_PARTS
  )
}

// ------------------------------------------------------------------------------------------------
// Engine
// ------------------------------------------------------------------------------------------------

export function createEngine(
  opts: UploadEngineOptions,
  deps: EngineDeps
): UploadEngine {
  const timing: EngineTiming = {
    baseDelayMs: UPLOAD_DEFAULTS.baseDelayMs,
    maxDelayMs: UPLOAD_DEFAULTS.maxDelayMs,
    maxAttemptsPerPart: UPLOAD_DEFAULTS.maxAttemptsPerPart,
    inProgressRetryMs: UPLOAD_DEFAULTS.inProgressRetryMs,
    inProgressMaxWaitMs: IN_PROGRESS_MAX_WAIT_MS,
    partRequestTimeoutMs: UPLOAD_DEFAULTS.partRequestTimeoutMs,
    partStallTimeoutMs: UPLOAD_DEFAULTS.partStallTimeoutMs,
    jsonRequestTimeoutMs: UPLOAD_DEFAULTS.jsonRequestTimeoutMs,
    statusRefreshMinIntervalMs: UPLOAD_DEFAULTS.statusRefreshMinIntervalMs,
    sleepGapMs: UPLOAD_DEFAULTS.sleepGapMs,
    publishIntervalMs: 150,
    ...deps.timing
  }

  const now = deps.now ?? Date.now
  const random = deps.random ?? Math.random
  const clientId = deps.clientId ?? defaultClientId(random)

  const fileConcurrency = Math.max(
    1,
    Math.floor(opts.fileConcurrency ?? UPLOAD_DEFAULTS.fileConcurrency)
  )

  const partConcurrency = Math.max(
    1,
    Math.floor(opts.partConcurrency ?? UPLOAD_DEFAULTS.partConcurrency)
  )

  const code = opts.code
  const { api, hasher, cache } = deps

  const tasks = new Map<string, Task>()
  const queue: Task[] = []
  const listeners = new Set<(s: UploadSnapshot) => void>()
  const pulse = new Pulse()
  const partSlots = new Semaphore(partConcurrency)
  const speed = new SpeedMeter()
  /** Never aborted except by dispose(); used for engine-level waits. */
  const engineAc = new AbortController()

  let running = 0
  let paused = false
  let disposed = false
  let linkInvalid = false
  let online = deps.connectivity.isOnline()
  /** DAILY_LIMIT: no request before this time. */
  let blockedUntil = 0
  let snapshot: UploadSnapshot = buildSnapshot()
  let publishTimer: ReturnType<typeof setTimeout> | null = null
  let tickTimer: ReturnType<typeof setInterval> | null = null
  /** ShareViewDto.incompleteUploads, fetched once (part size of existing sessions). */
  let incompletePromise: Promise<Map<string, number>> | null = null

  /** In-flight JSON requests (init/status/complete), aborted by resetConnections(). */
  const jsonRequests = new Set<AbortController>()
  /** Last engine tick (sleep detection). */
  let lastTickAt = 0

  /**
   * Abort every in-flight request so it is sent again on a fresh connection. Used when connectivity
   * comes back and after the machine slept: half-open connections often never fail on their own.
   * Part PUTs aborted this way are resent at once (like after pause); JSON requests retry as a
   * network error.
   */
  function resetConnections(): void {
    for (const r of [...jsonRequests]) {
      r.abort()
    }

    for (const task of tasks.values()) {
      const run = task.run

      if (run) {
        for (const r of [...run.requests]) {
          r.abort()
        }
      }
    }
  }

  const unsubscribeConnectivity = deps.connectivity.subscribe((isOnline) => {
    const wasOnline = online
    online = isOnline

    if (isOnline && !wasOnline) {
      resetConnections()
    }

    pulse.fire()
    schedulePublish()
  })

  // ---- snapshot ---------------------------------------------------------------------------------

  function deriveRunning(
    task: Task,
    run: Run
  ): Pick<FileUploadState, 'status' | 'error' | 'sentBytes'> {
    const sentBytes = Math.min(
      task.state.size,
      run.doneBytes + run.inflightBytes()
    )

    if (paused) {
      return { status: 'paused', error: null, sentBytes }
    }

    if (run.retryWaits > 0 && run.inflight.size === 0) {
      return { status: 'retrying', error: run.retryError, sentBytes }
    }

    if (run.phase === 'finishing') {
      return { status: 'finishing', error: null, sentBytes }
    }

    if (run.phase === 'hashing' || run.phase === 'init') {
      return { status: 'hashing', error: null, sentBytes }
    }

    if (run.inflight.size === 0 && run.passActive) {
      return { status: 'hashing', error: null, sentBytes }
    }

    return { status: 'uploading', error: null, sentBytes }
  }

  function buildSnapshot(): UploadSnapshot {
    const files: FileUploadState[] = []
    let totalBytes = 0
    let sentBytes = 0
    let active = false

    for (const task of tasks.values()) {
      let view: FileUploadState

      if (task.run && !FINAL.has(task.state.status)) {
        const d = deriveRunning(task, task.run)
        const prev = task.published

        if (
          !task.dirty &&
          prev &&
          prev.status === d.status &&
          prev.error === d.error &&
          prev.sentBytes === d.sentBytes &&
          prev.hashedBytes === task.state.hashedBytes
        ) {
          view = prev
        } else {
          view = Object.freeze({ ...task.state, ...d })
        }
      } else if (task.dirty || !task.published) {
        view = Object.freeze({ ...task.state })
      } else {
        view = task.published
      }

      task.published = view
      task.dirty = false
      files.push(view)

      if (view.status === 'cancelled') {
        continue
      }

      totalBytes += view.size
      sentBytes += view.sentBytes

      if (!FINAL.has(view.status)) {
        active = true
      }
    }

    const bps = paused ? 0 : speed.bytesPerSecond

    return Object.freeze({
      files: Object.freeze(files),
      totalBytes,
      sentBytes,
      bytesPerSecond: bps,
      etaSeconds:
        paused || !active ? null : etaSeconds(totalBytes - sentBytes, bps),
      active,
      paused,
      online
    })
  }

  function publishNow(): void {
    if (publishTimer !== null) {
      clearTimeout(publishTimer)
      publishTimer = null
    }

    snapshot = buildSnapshot()

    for (const l of [...listeners]) {
      try {
        l(snapshot)
      } catch (e) {
        console.error('upload snapshot listener failed', e)
      }
    }

    updateTicker()
  }

  function schedulePublish(): void {
    if (disposed || publishTimer !== null) {
      return
    }

    publishTimer = setTimeout(() => {
      publishTimer = null
      publishNow()
    }, timing.publishIntervalMs)
  }

  function touch(task: Task): void {
    task.dirty = true
    schedulePublish()
  }

  /** Periodic speed sampling while anything is active. */
  function updateTicker(): void {
    const want = snapshot.active && !disposed

    if (want && tickTimer === null) {
      lastTickAt = now()
      speed.tick(lastTickAt)
      tickTimer = setInterval(() => {
        const t = now()

        // Timers stop while the machine sleeps: a long gap means connections may be half-open.
        if (t - lastTickAt > timing.sleepGapMs) {
          resetConnections()
        }

        lastTickAt = t
        speed.tick(t)
        publishNow()
      }, 1000)
    } else if (!want && tickTimer !== null) {
      clearInterval(tickTimer)
      tickTimer = null
      speed.reset()
    }
  }

  // ---- task bookkeeping -------------------------------------------------------------------------

  function newState(source: UploadSource, key: string): FileUploadState {
    return {
      key,
      clientPath: source.clientPath,
      targetPath: null,
      renamed: false,
      resumed: false,
      size: source.file.size,
      sentBytes: 0,
      skippedBytes: 0,
      hashedBytes: 0,
      status: 'queued',
      error: null,
      uploadId: null,
      file: null
    }
  }

  /** Client-side checks that make a server round trip pointless. */
  function precheck(task: Task): AnyErrorCode | null {
    if (linkInvalid) {
      return 'LINK_INVALID'
    }

    if (task.unreadable) {
      return 'FILE_UNREADABLE'
    }

    if (validatePath(task.source.clientPath) !== null) {
      return 'INVALID_PATH'
    }

    if (task.source.file.size > MAX_FILE_BYTES) {
      return 'FILE_TOO_LARGE'
    }

    return null
  }

  function enqueue(task: Task): void {
    const err = precheck(task)

    if (err) {
      task.state.status = 'error'
      task.state.error = err
      touch(task)

      return
    }

    task.state.status = 'queued'
    task.state.error = null
    queue.push(task)
    touch(task)
  }

  function resetProgress(task: Task): void {
    Object.assign(task.state, {
      targetPath: null,
      renamed: false,
      resumed: false,
      sentBytes: 0,
      skippedBytes: 0,
      hashedBytes: 0,
      error: null,
      uploadId: null,
      file: null
    } satisfies Partial<FileUploadState>)
  }

  function pump(): void {
    if (disposed || linkInvalid || paused) {
      return
    }

    while (running < fileConcurrency && queue.length > 0) {
      const task = queue.shift()!

      if (task.state.status !== 'queued' || !tasks.has(task.key)) {
        continue
      }

      running++
      const run = new Run()
      task.run = run
      touch(task)
      void runTask(task, run).finally(() => {
        running--

        if (task.run === run) {
          task.run = null
        }

        touch(task)
        pump()
      })
    }
  }

  function finish(
    task: Task,
    run: Run,
    status: 'done' | 'skipped',
    file: FileDto
  ): void {
    if (run.signal.aborted) {
      return
    }

    Object.assign(task.state, {
      status,
      error: null,
      file,
      targetPath: file.path,
      renamed: file.path !== task.source.clientPath,
      sentBytes: task.state.size,
      skippedBytes:
        status === 'skipped' ? task.state.size : task.state.skippedBytes
    } satisfies Partial<FileUploadState>)
    touch(task)

    try {
      opts.onFileReady?.(file)
    } catch (e) {
      console.error('onFileReady failed', e)
    }
  }

  function fail(task: Task, code: AnyErrorCode): void {
    task.state.status = 'error'
    task.state.error = code
    touch(task)
  }

  function haltLinkInvalid(): void {
    if (linkInvalid) {
      return
    }

    linkInvalid = true

    for (const task of tasks.values()) {
      if (FINAL.has(task.state.status)) {
        continue
      }

      task.run?.ac.abort()
      fail(task, 'LINK_INVALID')
    }

    queue.length = 0

    try {
      opts.onLinkInvalid?.()
    } catch (e) {
      console.error('onLinkInvalid failed', e)
    }
  }

  // ---- waiting ----------------------------------------------------------------------------------

  /**
   * Block while paused, offline or over the D1 daily limit. `signal` is the run's signal, or a
   * narrower one (a file's upload loop) that also ends the wait when that loop stops.
   */
  async function gate(
    task: Task,
    run: Run,
    signal: AbortSignal = run.signal
  ): Promise<void> {
    for (;;) {
      if (signal.aborted) {
        throw abortError()
      }

      if (linkInvalid) {
        throw new LinkInvalidError()
      }

      if (paused) {
        touch(task)
        await pulse.wait(signal)
        continue
      }

      const wait = blockedUntil - now()

      if (wait > 0) {
        await retryWait(task, run, 'DAILY_LIMIT', () =>
          pulse.wait(signal, Math.min(wait, 60_000))
        )
        continue
      }

      if (!online) {
        await retryWait(task, run, 'NETWORK', () => pulse.wait(signal, 30_000))
        continue
      }

      return
    }
  }

  async function retryWait(
    task: Task,
    run: Run,
    error: AnyErrorCode,
    wait: () => Promise<void>
  ): Promise<void> {
    run.retryWaits++
    run.retryError = error
    touch(task)

    try {
      await wait()
    } finally {
      run.retryWaits--
      touch(task)
    }
  }

  function blockEngine(delayMs: number): void {
    blockedUntil = Math.max(blockedUntil, now() + Math.max(1000, delayMs))
  }

  /**
   * JSON request with the retry policy of policy.ts. Restart/PartsMissing/LinkInvalid/Fatal are thrown as
   * control-flow errors. `fn` gets a per-request signal that fires on the request timeout and on
   * resetConnections(); both count as network errors. The run's own abort does NOT cancel the
   * request (an init must finish so a session it created can be aborted); only the wait is abortable.
   */
  async function callApi<T>(
    task: Task,
    run: Run,
    fn: (signal: AbortSignal) => Promise<T>,
    waitSignal: AbortSignal = run.signal
  ): Promise<T> {
    let counted = 0
    let network = 0
    let inProgressSince: number | null = null

    for (;;) {
      await gate(task, run, waitSignal)
      const req = new AbortController()
      const timer = setTimeout(() => req.abort(), timing.jsonRequestTimeoutMs)
      jsonRequests.add(req)
      let f: FailureInfo

      try {
        return await abortable(fn(req.signal), waitSignal)
      } catch (e) {
        if (isAbortError(e)) {
          if (waitSignal.aborted || !req.signal.aborted) {
            throw e
          }

          f = { status: 0, code: 'NETWORK' } // timed out or reset
        } else if (isApiFailure(e)) {
          f = e
        } else if (e instanceof TypeError || e instanceof SyntaxError) {
          // Connection lost while a body was read (fetch rejects with these): a network failure.
          f = { status: 0, code: 'NETWORK' }
        } else {
          throw e
        }
      } finally {
        clearTimeout(timer)
        jsonRequests.delete(req)
      }

      const d = classifyFailure(f, now())

      switch (d.kind) {
        case 'network':
          await retryWait(task, run, 'NETWORK', () =>
            sleep(backoffDelay(network++, random(), timing), waitSignal)
          )
          continue
        case 'backoff':
          if (d.counted && ++counted >= timing.maxAttemptsPerPart) {
            throw new FatalError(f.code)
          }

          await retryWait(task, run, f.code, () =>
            sleep(
              d.delayMs ?? backoffDelay(counted, random(), timing),
              waitSignal
            )
          )
          continue
        case 'daily_limit':
          blockEngine(d.delayMs)
          continue
        case 'in_progress':
          inProgressSince ??= now()

          if (now() - inProgressSince > timing.inProgressMaxWaitMs) {
            throw new FatalError(f.code)
          }

          await retryWait(task, run, f.code, () =>
            sleep(timing.inProgressRetryMs, waitSignal)
          )
          continue
        case 'link_invalid':
          haltLinkInvalid()
          throw new LinkInvalidError()
        case 'restart':
          throw new RestartError(f.code)
        case 'refresh':
          throw new PartsMissingError()
        case 'rehash':
          throw new FatalError(f.code)
        case 'fatal':
          throw new FatalError(d.code)
      }
    }
  }

  // ---- hashing ----------------------------------------------------------------------------------

  async function hashSlice(
    run: Run,
    blob: Blob,
    withCrc: boolean
  ): Promise<{ sha256: string; crc32?: number }> {
    return abortable(hasher.sha256Slice(blob, withCrc), run.signal)
  }

  let providedList: IncompleteUploadDto[] | null = null
  let providedMap = new Map<string, number>()

  function partSizeMap(
    list: readonly IncompleteUploadDto[]
  ): Map<string, number> {
    const m = new Map<string, number>()

    for (const u of list) {
      if (validPartSize(u.size, u.partSize)) {
        m.set(fileKey(u.clientPath, u.size, u.lastModified), u.partSize)
      }
    }

    return m
  }

  async function incompletePartSize(
    clientPath: string,
    size: number,
    lastModified: number
  ): Promise<number | null> {
    const provided = opts.getIncompleteUploads?.() ?? null

    if (provided) {
      if (provided !== providedList) {
        providedList = provided
        providedMap = partSizeMap(provided)
      }

      return providedMap.get(fileKey(clientPath, size, lastModified)) ?? null
    }

    if (!incompletePromise) {
      incompletePromise = api.share(code, engineAc.signal).then(
        (view) => partSizeMap(view.incompleteUploads),
        (e: unknown) => {
          if (isApiFailure(e) && e.code === 'LINK_INVALID') {
            haltLinkInvalid()
          }

          // Unknown → the default part size; resume still works whenever it equals partSizeFor().
          incompletePromise = null

          return new Map<string, number>()
        }
      )
    }

    const m = await incompletePromise

    return m.get(fileKey(clientPath, size, lastModified)) ?? null
  }

  async function fingerprint(task: Task, run: Run): Promise<Fingerprint> {
    if (run.fingerprint) {
      return run.fingerprint
    }

    const file = task.source.file
    const size = file.size

    const known = run.forceDefaultPartSize
      ? null
      : await abortable(
          incompletePartSize(task.source.clientPath, size, file.lastModified),
          run.signal
        )

    if (linkInvalid) {
      throw new LinkInvalidError()
    }

    const partSize = known ?? partSizeFor(size)
    const count = partCountFor(size, partSize)
    let fp: Fingerprint

    if (count === 1) {
      const r = await hashSlice(run, file.slice(0, size), true)
      fp = {
        partSize,
        first: r.sha256,
        last: r.sha256,
        whole: { sha256: r.sha256, crc32: r.crc32 ?? 0 }
      }
      task.state.hashedBytes = size
    } else {
      const a = partRange(size, 1, partSize)
      const b = partRange(size, count, partSize)

      const first = (await hashSlice(run, file.slice(a.start, a.end), false))
        .sha256

      const last = (await hashSlice(run, file.slice(b.start, b.end), false))
        .sha256

      fp = { partSize, first, last, whole: null }
    }

    touch(task)
    run.fingerprint = fp

    return fp
  }

  /** Whole-file pass without uploads (hash_required). Returns every part hash. */
  async function fullPass(
    task: Task,
    run: Run,
    partSize: number
  ): Promise<{
    sha256: string
    crc32: number
    parts: string[]
    md5s: string[]
  }> {
    const file = task.source.file
    const count = partCountFor(file.size, partSize)
    const parts: string[] = []
    const md5s: string[] = []
    let highest = 0
    run.phase = 'hashing'
    run.passActive = true

    const pass = hasher.startPass({
      file,
      partSize,
      maxPart: paused ? 0 : count,
      onPart: (ev) => {
        parts[ev.partNumber] = ev.sha256
        md5s[ev.partNumber] = ev.md5
        highest = ev.partNumber
        task.state.hashedBytes = ev.hashedBytes
        touch(task)
      }
    })

    run.passControl = {
      pause: () => pass.setCredit(highest),
      resume: () => pass.setCredit(count),
      flush: () => undefined
    }
    const onAbort = () => pass.cancel()
    run.signal.addEventListener('abort', onAbort, { once: true })

    try {
      const r = await abortable(pass.done, run.signal)

      return { ...r, parts, md5s }
    } finally {
      run.signal.removeEventListener('abort', onAbort)
      run.passControl = null
      run.passActive = false
    }
  }

  // ---- part PUT -----------------------------------------------------------------------------------

  interface PartContext {
    task: Task
    run: Run
    upload: UploadSessionDto
    done: Set<number>
    /** Server-side done parts and their hashes. */
    doneSha: Map<number, string>
    hashes: string[]
    /** Part MD5s (multipart only), sent so the Worker can check R2's part ETag. */
    md5s: string[]
    onDone(n: number, sha: string): void
    /** Re-sync done parts after a network error (coalesced and rate-limited per file). */
    refresh(): Promise<void>
    /** True once the file's upload loop gave up (fatal error, restart): stop without retrying. */
    stopped(): boolean
    /** Aborted when the run aborts or the file's upload loop stops: ends every wait of the part. */
    signal: AbortSignal
  }

  /** Send one part with the retry policy of policy.ts. Returns the response (null when already done). */
  async function sendPart(
    ctx: PartContext,
    n: number,
    crc32?: number
  ): Promise<PartUploadResponse | null> {
    const { task, run, upload } = ctx
    const file = task.source.file
    const { start, end } = partRange(upload.size, n, upload.partSize)
    const len = end - start
    let counted = 0
    let network = 0
    let rehashed = false
    let inProgressSince: number | null = null
    const signal = ctx.signal

    for (;;) {
      if (ctx.stopped() || signal.aborted) {
        throw abortError()
      }

      await gate(task, run, signal)

      if (ctx.stopped()) {
        throw abortError()
      }

      if (ctx.done.has(n) && crc32 === undefined) {
        return null
      }

      const sha = ctx.hashes[n]

      if (!sha) {
        throw new FatalError('UNKNOWN', `no hash for part ${n}`)
      }

      const release = await partSlots.acquire(signal)

      // The wait for a slot can be long (other files hold them): re-check before sending.
      if (ctx.stopped() || signal.aborted) {
        release()
        throw abortError()
      }

      if (ctx.done.has(n) && crc32 === undefined) {
        release()

        return null
      }

      const req = new AbortController()
      const onRunAbort = () => req.abort()
      signal.addEventListener('abort', onRunAbort, { once: true })
      run.requests.add(req)
      let loadedPrev = 0
      run.inflight.set(n, 0)
      touch(task)

      try {
        if (paused) {
          throw abortError()
        }

        const res = await deps.putPart({
          code,
          uploadId: upload.id,
          partNumber: n,
          body: file.slice(start, end),
          sha256: sha,
          md5: crc32 === undefined ? ctx.md5s[n] : undefined,
          clientId,
          crc32,
          timeoutMs: timing.partRequestTimeoutMs,
          stallTimeoutMs: timing.partStallTimeoutMs,
          signal: req.signal,
          onProgress: (loaded) => {
            const l = Math.min(len, Math.max(0, loaded))

            if (l > loadedPrev) {
              speed.add(l - loadedPrev)
            }

            loadedPrev = l
            run.inflight.set(n, l)
            schedulePublish()
          }
        })

        run.inflight.delete(n)
        ctx.onDone(n, sha)

        return res
      } catch (e) {
        run.inflight.delete(n)
        // Free the request slot before any backoff/status refresh so other parts keep flowing.
        release()
        touch(task)

        if (run.signal.aborted || signal.aborted || ctx.stopped()) {
          throw abortError()
        }

        if (isAbortError(e)) {
          // Aborted by pause() (the gate holds the loop until resume(), then the part is resent) or by
          // resetConnections() (resent at once on a fresh connection).
          continue
        }

        if (!isApiFailure(e)) {
          throw e
        }

        const d = classifyFailure(e, now())

        switch (d.kind) {
          case 'network': {
            network++
            await retryWait(task, run, 'NETWORK', () =>
              sleep(backoffDelay(network - 1, random(), timing), signal)
            )

            // The lost response may have been a success (already_done is answered without reading the body).
            try {
              // Shared with other parts; this part stops waiting for it as soon as the file stops.
              await abortable(ctx.refresh(), signal)
            } catch (re) {
              if (
                re instanceof RestartError ||
                re instanceof LinkInvalidError ||
                isAbortError(re)
              ) {
                throw re
              }
            }

            if (ctx.done.has(n) && crc32 === undefined) {
              return null
            }

            // A file that changed or vanished on disk also fails as a network error: re-read it.
            if (network % 3 === 0 && online) {
              const again = await rehash(run, file, start, end)

              if (again !== sha) {
                throw new FatalError('FILE_CHANGED')
              }
            }

            continue
          }

          case 'backoff':
            if (d.counted && ++counted >= timing.maxAttemptsPerPart) {
              throw new FatalError(e.code)
            }

            await retryWait(task, run, e.code, () =>
              sleep(
                d.delayMs ?? backoffDelay(counted, random(), timing),
                signal
              )
            )
            continue
          case 'daily_limit':
            blockEngine(d.delayMs)
            continue
          case 'in_progress':
            inProgressSince ??= now()

            if (now() - inProgressSince > timing.inProgressMaxWaitMs) {
              throw new FatalError(e.code)
            }

            await retryWait(task, run, e.code, () =>
              sleep(timing.inProgressRetryMs, signal)
            )
            continue
          case 'rehash': {
            if (rehashed) {
              throw new FatalError(e.code)
            }

            rehashed = true
            const again = await rehash(run, file, start, end)

            if (again !== sha) {
              throw new FatalError('FILE_CHANGED')
            }

            continue
          }

          case 'link_invalid':
            haltLinkInvalid()
            throw new LinkInvalidError()
          case 'restart':
            throw new RestartError(e.code)
          case 'refresh':
            throw new FatalError(e.code)
          case 'fatal':
            throw new FatalError(d.code)
        }
      } finally {
        signal.removeEventListener('abort', onRunAbort)
        run.requests.delete(req)
        release()
      }
    }
  }

  async function rehash(
    run: Run,
    file: File,
    start: number,
    end: number
  ): Promise<string> {
    return (await hashSlice(run, file.slice(start, end), false)).sha256
  }

  // ---- per-file flow ----------------------------------------------------------------------------

  async function runTask(task: Task, run: Run): Promise<void> {
    let restarts = 0

    try {
      for (;;) {
        try {
          await runOnce(task, run)

          return
        } catch (e) {
          if (!(e instanceof RestartError)) {
            throw e
          }

          const oldId = run.uploadId

          if (oldId) {
            void cache.remove(oldId)
          }

          if (restarts >= MAX_FILE_RESTARTS) {
            throw new FatalError(e.code)
          }

          restarts++
          run.uploadId = null
          run.doneBytes = 0
          run.inflight.clear()
          resetProgress(task)
          touch(task)
        }
      }
    } catch (e) {
      if (run.signal.aborted || isAbortError(e)) {
        return
      }

      if (e instanceof LinkInvalidError) {
        fail(task, 'LINK_INVALID')

        return
      }

      if (e instanceof FatalError) {
        fail(task, e.code)

        return
      }

      if (e instanceof HashFailure) {
        fail(task, e.code)

        return
      }

      console.error('upload failed', task.source.clientPath, e)
      fail(task, 'UNKNOWN')
    }
  }

  async function runOnce(task: Task, run: Run): Promise<void> {
    const file = task.source.file
    const size = file.size
    run.phase = 'hashing'
    touch(task)
    await gate(task, run)
    const fp = await fingerprint(task, run)

    const initBody: InitUploadRequest = {
      clientPath: task.source.clientPath,
      size,
      lastModified: file.lastModified,
      firstPartSha256: fp.first,
      lastPartSha256: fp.last,
      partSize: fp.partSize
    }

    if (fp.whole) {
      initBody.sha256 = fp.whole.sha256
      initBody.crc32 = fp.whole.crc32
    }

    run.phase = 'init'
    touch(task)
    let resp: InitUploadResponse

    try {
      resp = await initUpload(task, run, initBody)
    } catch (e) {
      // A listed unfinished session with a non-default part size disappeared meanwhile: a new session
      // needs partSizeFor(size) at init, so fingerprint again with that size.
      if (
        e instanceof FatalError &&
        e.code === 'BAD_REQUEST' &&
        fp.partSize !== partSizeFor(size) &&
        !run.forceDefaultPartSize
      ) {
        run.forceDefaultPartSize = true
        run.fingerprint = null

        return runOnce(task, run)
      }

      throw e
    }

    let passHashes: { sha256: string[]; md5: string[] } | null = null
    let whole = fp.whole

    if (resp.action === 'hash_required') {
      if (initBody.sha256) {
        throw new FatalError(
          'UNKNOWN',
          'hash_required although sha256 was sent'
        )
      }

      const r = await fullPass(task, run, fp.partSize)
      const count = partCountFor(size, fp.partSize)

      if (r.parts[1] !== fp.first || r.parts[count] !== fp.last) {
        throw new FatalError('FILE_CHANGED')
      }

      passHashes = { sha256: r.parts, md5: r.md5s }
      whole = { sha256: r.sha256, crc32: r.crc32 }
      run.phase = 'init'
      touch(task)
      resp = await initUpload(task, run, {
        ...initBody,
        sha256: r.sha256,
        crc32: r.crc32
      })

      if (resp.action === 'hash_required') {
        throw new FatalError('UNKNOWN', 'hash_required twice')
      }
    }

    if (resp.action === 'skip') {
      finish(task, run, 'skipped', resp.file)

      return
    }

    const upload = resp.upload
    Object.assign(task.state, {
      uploadId: upload.id,
      targetPath: upload.path,
      renamed: upload.renamed,
      resumed: resp.resumed
    } satisfies Partial<FileUploadState>)

    if (upload.partSize !== fp.partSize) {
      // Never happens with a consistent server; the hashes of the pass would not line up.
      passHashes = null

      if (upload.partCount === 1) {
        whole = null
      }
    }

    run.phase = 'uploading'
    touch(task)

    if (upload.partCount === 1) {
      await uploadSinglePart(task, run, upload, whole)
    } else {
      await uploadMultipart(task, run, upload, fp, passHashes, whole)
    }
  }

  async function initUpload(
    task: Task,
    run: Run,
    body: InitUploadRequest
  ): Promise<InitUploadResponse> {
    const resp = await callApi(task, run, (sig) => {
      const p = api.initUpload(code, body, sig)
      // The request is not aborted mid-flight: if the user cancels while it runs, the session it
      // creates must be aborted as soon as its id is known.
      p.then(
        (r) => {
          if (
            r.action === 'upload' &&
            run.cancelled &&
            r.upload.id !== task.state.uploadId
          ) {
            void api.abortUpload(code, r.upload.id).catch(() => undefined)
          }
        },
        () => undefined
      )

      return p
    })

    if (resp.action === 'upload') {
      run.uploadId = resp.upload.id
    }

    return resp
  }

  async function uploadSinglePart(
    task: Task,
    run: Run,
    upload: UploadSessionDto,
    whole: { sha256: string; crc32: number } | null
  ): Promise<void> {
    const file = task.source.file
    let w = whole

    if (!w) {
      run.phase = 'hashing'
      touch(task)
      const r = await hashSlice(run, file.slice(0, upload.size), true)
      w = { sha256: r.sha256, crc32: r.crc32 ?? 0 }
      run.phase = 'uploading'
    }

    const ctx: PartContext = {
      task,
      run,
      upload,
      done: new Set(),
      doneSha: new Map(),
      hashes: [],
      md5s: [],
      onDone: () => {
        run.doneBytes = upload.size
        touch(task)
      },
      // Single-part sessions have no part rows: nothing to refresh, the PUT is idempotent.
      refresh: async () => undefined,
      stopped: () => false,
      signal: run.signal
    }

    ctx.hashes[1] = w.sha256
    const res = await sendPart(ctx, 1, w.crc32)

    if (res?.file) {
      finish(task, run, 'done', res.file)

      return
    }

    // The PUT succeeded but did not return the file (should not happen): init again resolves to skip.
    throw new RestartError('UPLOAD_NOT_FOUND')
  }

  async function uploadMultipart(
    task: Task,
    run: Run,
    initial: UploadSessionDto,
    fp: Fingerprint,
    passHashes: { sha256: string[]; md5: string[] } | null,
    knownWhole: { sha256: string; crc32: number } | null
  ): Promise<void> {
    const file = task.source.file
    const size = initial.size
    const ps = initial.partSize
    const count = initial.partCount
    const uploadId = initial.id
    const done = new Set<number>()
    const doneSha = new Map<number, string>()
    const hashes: string[] = passHashes ? passHashes.sha256.slice() : []
    const md5s: string[] = passHashes ? passHashes.md5.slice() : []
    let fatal: unknown = null
    let stopped = false
    const queue: number[] = []
    let donePrefix = 0

    // Hash-state cache bookkeeping.
    let bestState: PartHashEvent | null = null
    const heldStates = new Map<number, PartHashEvent>()
    let lastSavedBytes = 0

    /** Ends every wait and request of this file's part jobs (run abort, fatal error, loop exit). */
    const fileAc = new AbortController()
    const onRunAbortFile = () => fileAc.abort()

    if (run.signal.aborted) {
      fileAc.abort()
    } else {
      run.signal.addEventListener('abort', onRunAbortFile, { once: true })
    }

    const setFatal = (e: unknown) => {
      if (fatal) {
        return
      }

      fatal = e
      fileAc.abort()

      for (const r of run.requests) {
        r.abort()
      }

      pulse.fire()
    }

    const advancePrefix = () => {
      const old = donePrefix

      while (done.has(donePrefix + 1)) {
        donePrefix++
      }

      for (let n = old + 1; n <= donePrefix; n++) {
        const ev = heldStates.get(n)

        if (ev) {
          bestState = ev
          heldStates.delete(n)
        }
      }

      if (
        bestState &&
        bestState.hashedBytes - lastSavedBytes >= HASH_STATE_SAVE_INTERVAL_BYTES
      ) {
        saveState()
      }
    }

    const saveState = () => {
      const s = bestState

      if (!s || s.hashedBytes <= lastSavedBytes) {
        return
      }

      lastSavedBytes = s.hashedBytes
      void cache.save(uploadId, { partSize: ps, size, state: s.state })
    }

    const markDone = (n: number, sha: string) => {
      if (done.has(n)) {
        return
      }

      done.add(n)
      doneSha.set(n, sha)
      run.doneBytes += partLength(size, n, ps)
      advancePrefix()
      touch(task)
      pulse.fire()
    }

    const applySession = (s: UploadSessionDto) => {
      if (s.partSize !== ps || s.partCount !== count) {
        throw new RestartError('UPLOAD_NOT_FOUND')
      }

      for (let i = 0; i < s.doneParts.length; i++) {
        const n = s.doneParts[i]!
        const sha = s.donePartSha256[i]

        if (sha && hashes[n] && hashes[n] !== sha) {
          throw new FatalError('FILE_CHANGED')
        }

        if (!done.has(n)) {
          done.add(n)

          if (sha) {
            doneSha.set(n, sha)
          }

          run.doneBytes += partLength(size, n, ps)
        }
      }

      advancePrefix()
      touch(task)
    }

    // Status refreshes read every done-part row on the server: share one in-flight request between
    // all parts of this file, and after part network errors refresh at most once per interval.
    let refreshing: Promise<void> | null = null
    let lastRefreshAt = Number.NEGATIVE_INFINITY

    const refresh = (): Promise<void> => {
      refreshing ??= (async () => {
        try {
          const s = await callApi(task, run, (sig) =>
            api.uploadStatus(code, uploadId, sig)
          )

          lastRefreshAt = now()
          applySession(s)
          pulse.fire()
        } finally {
          refreshing = null
        }
      })()

      return refreshing
    }

    const refreshAfterNetworkError = (): Promise<void> => {
      if (refreshing) {
        return refreshing
      }

      if (now() - lastRefreshAt < timing.statusRefreshMinIntervalMs) {
        return Promise.resolve()
      }

      return refresh()
    }

    applySession(initial)
    task.state.skippedBytes = run.doneBytes
    touch(task)

    // ---- hash pass (unless the hash_required pass already produced every part hash) ----
    let passResult: { sha256: string; crc32: number } | null =
      passHashes && knownWhole ? knownWhole : null

    let pass: HashPass | null = null
    let credit = 0
    let highestHashed = 0

    const refillCredit = () => {
      if (!pass || paused || passResult) {
        return
      }

      let waiting = queue.length

      for (let n = highestHashed + 1; n <= credit; n++) {
        if (!done.has(n)) {
          waiting++
        }
      }

      const r = nextHashCredit(credit, count, (n) => !done.has(n), waiting)

      if (r.credit !== credit) {
        credit = r.credit
        pass.setCredit(credit)
      }
    }

    if (passResult) {
      for (let n = 1; n <= count; n++) {
        if (!done.has(n)) {
          queue.push(n)
        }
      }
    } else {
      let state: SavedHashState | undefined
      const cached = await abortable(cache.load(uploadId), run.signal)

      if (
        cached &&
        cached.partSize === ps &&
        cached.size === size &&
        cached.state.partsHashed >= 1 &&
        cached.state.partsHashed <= donePrefix
      ) {
        state = cached.state
        highestHashed = state.partsHashed
        credit = state.partsHashed
        lastSavedBytes = Math.min(size, state.partsHashed * ps)
        task.state.hashedBytes = lastSavedBytes
      }

      run.passActive = true

      const p = hasher.startPass({
        file,
        partSize: ps,
        state,
        maxPart: credit,
        onPart: (ev) => {
          if (fatal) {
            return
          }

          const n = ev.partNumber
          hashes[n] = ev.sha256
          md5s[n] = ev.md5
          highestHashed = Math.max(highestHashed, n)
          task.state.hashedBytes = ev.hashedBytes

          if (
            (n === 1 && ev.sha256 !== fp.first) ||
            (n === count && ev.sha256 !== fp.last)
          ) {
            setFatal(new FatalError('FILE_CHANGED'))

            return
          }

          if (done.has(n)) {
            const known = doneSha.get(n)

            if (known && known !== ev.sha256) {
              setFatal(new FatalError('FILE_CHANGED'))

              return
            }
          } else {
            queue.push(n)
          }

          if (n <= donePrefix) {
            bestState = ev

            if (
              ev.hashedBytes - lastSavedBytes >=
              HASH_STATE_SAVE_INTERVAL_BYTES
            ) {
              saveState()
            }
          } else {
            heldStates.set(n, ev)
          }

          touch(task)
          refillCredit()
          pulse.fire()
        }
      })

      pass = p
      p.done.then(
        (r) => {
          passResult = r
          run.passActive = false
          touch(task)
          pulse.fire()
        },
        (e) => {
          run.passActive = false

          if (!isAbortError(e)) {
            setFatal(e)
          }
        }
      )
      const onAbort = () => p.cancel()
      run.signal.addEventListener('abort', onAbort, { once: true })
      run.passControl = {
        pause: () => {
          credit = highestHashed
          p.setCredit(credit)
          saveState()
        },
        resume: () => refillCredit(),
        flush: () => saveState()
      }
      refillCredit()
    }

    // ---- upload loop + complete ----
    const active = new Map<number, Promise<void>>()

    try {
      for (;;) {
        // Upload every part, until the pass is finished and the server has them all.
        for (;;) {
          run.throwIfAborted()

          if (fatal) {
            throw fatal
          }

          while (!paused && active.size < partConcurrency && queue.length > 0) {
            const n = queue.shift()!

            if (done.has(n)) {
              continue
            }

            const ctx: PartContext = {
              task,
              run,
              upload: initial,
              done,
              doneSha,
              hashes,
              md5s,
              onDone: markDone,
              refresh: refreshAfterNetworkError,
              stopped: () => stopped || fatal !== null,
              signal: fileAc.signal
            }

            const job = sendPart(ctx, n).then(
              () => undefined,
              (e) => {
                if (
                  isAbortError(e) &&
                  (run.signal.aborted || stopped || fatal !== null)
                ) {
                  return
                }

                setFatal(isAbortError(e) ? new FatalError('UNKNOWN') : e)
              }
            )

            active.set(
              n,
              job.finally(() => {
                active.delete(n)
                refillCredit()
                pulse.fire()
              })
            )
          }

          refillCredit()

          if (passResult && done.size >= count && active.size === 0) {
            break
          }

          if (passResult && queue.length === 0 && active.size === 0) {
            // Every hashed part was sent but the server still misses some: re-sync.
            await refresh()
            const missing: number[] = []

            for (let n = 1; n <= count; n++) {
              if (!done.has(n)) {
                missing.push(n)
              }
            }

            if (missing.length === 0) {
              break
            }

            for (const n of missing) {
              if (!hashes[n]) {
                throw new RestartError('UPLOAD_NOT_FOUND')
              }

              queue.push(n)
            }

            continue
          }

          await pulse.wait(run.signal)
        }

        const result = passResult as { sha256: string; crc32: number } | null

        if (!result) {
          throw new FatalError('UNKNOWN', 'hash pass missing')
        }

        run.phase = 'finishing'
        touch(task)

        try {
          const res = await callApi(task, run, (sig) =>
            api.completeUpload(
              code,
              uploadId,
              { sha256: result.sha256, crc32: result.crc32 },
              sig
            )
          )

          void cache.remove(uploadId)
          finish(task, run, 'done', res.file)

          return
        } catch (e) {
          if (!(e instanceof PartsMissingError)) {
            throw e
          }

          run.phase = 'uploading'
          await refresh()
          let queued = false

          for (let n = 1; n <= count; n++) {
            if (done.has(n)) {
              continue
            }

            if (!hashes[n]) {
              throw new RestartError('UPLOAD_NOT_FOUND')
            }

            queue.push(n)
            queued = true
          }

          if (!queued) {
            // The server now lists every part: complete again after a short pause.
            await sleep(backoffDelay(0, random(), timing), run.signal)
          }
        }
      }
    } finally {
      stopped = true

      // Paused/disposed (not cancelled, not failed): keep the hash state for the next resume.
      if (run.signal.aborted && !run.cancelled && fatal === null) {
        saveState()
      }

      if (!passResult && pass) {
        pass.cancel()
      }

      run.passControl = null
      fileAc.abort()

      for (const r of run.requests) {
        r.abort()
      }

      pulse.fire()
      await Promise.allSettled([...active.values()])
      run.signal.removeEventListener('abort', onRunAbortFile)
    }
  }

  // ---- public API -------------------------------------------------------------------------------

  const engine: UploadEngine = {
    add(sources) {
      if (disposed) {
        return
      }

      for (const source of sources) {
        const file = source.file
        const key = fileKey(source.clientPath, file.size, file.lastModified)
        const existing = tasks.get(key)

        if (existing) {
          // Same file again: a cancelled or failed row starts over with the new selection.
          if (
            existing.state.status === 'cancelled' ||
            (existing.state.status === 'error' && !existing.run)
          ) {
            existing.source = source
            existing.unreadable = isUnreadableSource(source)
            resetProgress(existing)
            enqueue(existing)
          }

          continue
        }

        const task: Task = {
          key,
          source,
          state: newState(source, key),
          published: null,
          dirty: true,
          run: null,
          unreadable: isUnreadableSource(source)
        }

        tasks.set(key, task)
        enqueue(task)
      }

      publishNow()
      pump()
    },

    pause() {
      if (paused || disposed) {
        return
      }

      paused = true

      for (const task of tasks.values()) {
        const run = task.run

        if (!run) {
          continue
        }

        for (const r of run.requests) {
          r.abort()
        }

        run.passControl?.pause()
        touch(task)
      }

      speed.reset()
      publishNow()
    },

    resume() {
      if (!paused || disposed) {
        return
      }

      paused = false

      for (const task of tasks.values()) {
        task.run?.passControl?.resume()

        if (task.run) {
          touch(task)
        }
      }

      pulse.fire()
      publishNow()
      pump()
    },

    async cancelFile(key) {
      const task = tasks.get(key)

      if (!task) {
        return
      }

      const st = task.state.status

      if (st === 'done' || st === 'skipped' || st === 'cancelled') {
        return
      }

      const run = task.run
      const uploadId = task.state.uploadId ?? run?.uploadId ?? null

      if (run) {
        run.cancelled = true
        run.ac.abort()
      }

      const qi = queue.indexOf(task)

      if (qi >= 0) {
        queue.splice(qi, 1)
      }

      resetProgress(task)
      task.state.status = 'cancelled'
      task.state.uploadId = uploadId
      touch(task)
      publishNow()

      if (uploadId) {
        void cache.remove(uploadId)

        try {
          await api.abortUpload(code, uploadId)
        } catch (e) {
          if (isApiFailure(e) && e.code === 'LINK_INVALID') {
            haltLinkInvalid()
          }
          // Otherwise best effort: the session stays listed as unfinished and the cron removes it.
        }
      }

      task.state.uploadId = null
      touch(task)
    },

    retryFile(key) {
      const task = tasks.get(key)

      if (!task || task.state.status !== 'error' || task.run || disposed) {
        return
      }

      resetProgress(task)
      enqueue(task)
      publishNow()
      pump()
    },

    clearFinished() {
      for (const [key, task] of tasks) {
        const st = task.state.status

        if (
          (st === 'done' || st === 'skipped' || st === 'cancelled') &&
          !task.run
        ) {
          tasks.delete(key)
        }
      }

      publishNow()
    },

    subscribe(listener) {
      listeners.add(listener)
      listener(snapshot)

      return () => {
        listeners.delete(listener)
      }
    },

    getSnapshot() {
      return snapshot
    },

    dispose() {
      if (disposed) {
        return
      }

      for (const task of tasks.values()) {
        task.run?.passControl?.flush()
        task.run?.ac.abort()
      }

      disposed = true
      queue.length = 0
      engineAc.abort()
      unsubscribeConnectivity()

      if (publishTimer !== null) {
        clearTimeout(publishTimer)
      }

      publishTimer = null

      if (tickTimer !== null) {
        clearInterval(tickTimer)
      }

      tickTimer = null
      hasher.dispose()
      listeners.clear()
    }
  }

  return engine
}
