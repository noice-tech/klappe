/**
 * Pure upload-engine policy: retry classification, backoff, speed/ETA,
 * resume bookkeeping. No DOM access, so it is unit-tested in workerd (test/unit/upload-*.test.ts).
 */
import type { AnyErrorCode } from '../../shared/api'
import { UPLOAD_DEFAULTS } from '../../shared/constants'

/** Engine key of a file. */
export function fileKey(
  clientPath: string,
  size: number,
  lastModified: number
): string {
  return `${clientPath}\u0000${size}\u0000${lastModified}`
}

/** Parts hashed ahead of their upload, per file. */
export const HASH_AHEAD_PARTS = 2

/** The hash state is cached in IndexedDB at most once per this many hashed bytes. */
export const HASH_STATE_SAVE_INTERVAL_BYTES = 1024 * 1024 * 1024

/** UPLOAD_NOT_FOUND / UPLOAD_STORAGE_EXPIRED restart a file from init at most this often. */
export const MAX_FILE_RESTARTS = 2

/** PART_IN_PROGRESS keeps waiting at most this long per part. */
export const IN_PROGRESS_MAX_WAIT_MS = 30 * 60 * 1000

/** Speed EMA time constant (~10 s window). */
export const SPEED_WINDOW_MS = 10_000

export interface BackoffTiming {
  baseDelayMs: number
  maxDelayMs: number
}

/** `min(max, base·2^attempt)·rand(0.5..1)`; `attempt` starts at 0. */
export function backoffDelay(
  attempt: number,
  random: number,
  timing: BackoffTiming = UPLOAD_DEFAULTS
): number {
  const exp = Math.min(
    timing.maxDelayMs,
    timing.baseDelayMs * 2 ** Math.min(Math.max(0, attempt), 30)
  )

  const r = Math.min(1, Math.max(0, random))

  return Math.round(exp * (0.5 + 0.5 * r))
}

/** What the engine knows about a failed request (ApiClientError is structurally compatible). */
export interface FailureInfo {
  /** HTTP status, 0 for network errors and timeouts. */
  status: number
  code: AnyErrorCode
  retryAfterSeconds?: number
}

export type RetryDecision =
  /** Network error / timeout: wait for connectivity, back off, refresh the session status, no attempt limit. */
  | { kind: 'network' }
  /** Retry after a delay. `counted` = counts against maxAttemptsPerPart. `delayMs` overrides the backoff. */
  | { kind: 'backoff'; counted: boolean; delayMs?: number }
  /** D1 daily quota exhausted: pause the whole engine until `delayMs` from now; attempts not counted. */
  | { kind: 'daily_limit'; delayMs: number }
  /** Another request (tab/browser) streams this part: wait inProgressRetryMs, cap IN_PROGRESS_MAX_WAIT_MS. */
  | { kind: 'in_progress' }
  /** Bytes did not match the part hash: re-read + re-hash the part once. */
  | { kind: 'rehash' }
  /** Session vanished: drop cached state and restart the file from init (≤ MAX_FILE_RESTARTS). */
  | { kind: 'restart' }
  /** complete() was early: refresh doneParts and upload the missing ones. */
  | { kind: 'refresh' }
  /** The share link is gone: stop everything, tell the UI. */
  | { kind: 'link_invalid' }
  /** Give up on this file with `code`. */
  | { kind: 'fatal'; code: AnyErrorCode }

/** Seconds until the next 00:00 UTC (fallback for DAILY_LIMIT without Retry-After). */
export function secondsUntilUtcMidnight(nowMs: number): number {
  const d = new Date(nowMs)
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)

  return Math.max(1, Math.ceil((next - nowMs) / 1000))
}

/** Map a failure to the engine's reaction. */
export function classifyFailure(f: FailureInfo, nowMs: number): RetryDecision {
  if (f.status === 0 || f.code === 'NETWORK') {
    return { kind: 'network' }
  }

  switch (f.code) {
    case 'LINK_INVALID':
      return { kind: 'link_invalid' }
    case 'DAILY_LIMIT':
      return {
        kind: 'daily_limit',
        delayMs: (f.retryAfterSeconds ?? secondsUntilUtcMidnight(nowMs)) * 1000
      }
    case 'RATE_LIMITED':
      return {
        kind: 'backoff',
        counted: false,
        delayMs:
          f.retryAfterSeconds !== undefined
            ? f.retryAfterSeconds * 1000
            : undefined
      }
    case 'PART_IN_PROGRESS':
      return { kind: 'in_progress' }
    case 'PART_HASH_MISMATCH':
      return { kind: 'rehash' }
    case 'UPLOAD_NOT_FOUND':
    case 'UPLOAD_STORAGE_EXPIRED':
      return { kind: 'restart' }
    case 'PARTS_MISSING':
      return { kind: 'refresh' }
    case 'STORAGE_ERROR':
      return { kind: 'backoff', counted: true }
    case 'FINGERPRINT_MISMATCH':
    case 'PART_CONFLICT':
    case 'QUOTA_FOLDER':
    case 'QUOTA_INSTANCE':
    case 'FILE_TOO_LARGE':
    case 'INVALID_PATH':
      return { kind: 'fatal', code: f.code }
    default:
      break
  }

  if (f.status === 429) {
    return {
      kind: 'backoff',
      counted: false,
      delayMs:
        f.retryAfterSeconds !== undefined
          ? f.retryAfterSeconds * 1000
          : undefined
    }
  }

  if (f.status >= 500 && f.status !== 501 && f.status !== 507) {
    return {
      kind: 'backoff',
      counted: true,
      delayMs:
        f.retryAfterSeconds !== undefined
          ? f.retryAfterSeconds * 1000
          : undefined
    }
  }

  return { kind: 'fatal', code: f.code }
}

/**
 * Largest k such that parts 1..k are all in `done` (sorted or not). A cached hash state after
 * `partsHashed` parts is usable only when partsHashed ≤ this.
 */
export function contiguousDonePrefix(done: ReadonlySet<number>): number {
  let k = 0

  while (done.has(k + 1)) {
    k++
  }

  return k
}

/**
 * Hash-ahead credit: the highest part number the hash pass may read next.
 * Parts the server already has never wait for an upload slot, so they do not consume credit; at most
 * `ahead` parts that still need a PUT may be hashed but not yet started.
 *
 * @param current  credit granted so far (monotonic while not paused)
 * @param partCount parts in the file
 * @param needsUpload whether part n still has to be sent
 * @param waiting  hashed-or-granted parts that need a PUT that has not started yet
 * @param maxScan  bound on how many consecutive already-done parts are granted per call
 */
export function nextHashCredit(
  current: number,
  partCount: number,
  needsUpload: (n: number) => boolean,
  waiting: number,
  ahead: number = HASH_AHEAD_PARTS,
  maxScan = 64
): { credit: number; waiting: number } {
  let credit = current
  let w = waiting
  let scanned = 0

  while (credit < partCount && scanned < maxScan) {
    const n = credit + 1

    if (needsUpload(n)) {
      if (w >= ahead) {
        break
      }

      w++
    }

    credit = n
    scanned++
  }

  return { credit, waiting: w }
}

/**
 * Exponential moving average of network throughput with a ~10 s time constant. Feed it raw byte
 * counts as they go out (`add`) and sample it periodically (`tick`).
 */
export class SpeedMeter {
  private pending = 0
  private last: number | null = null
  private ema = 0
  private primed = false

  constructor(private readonly windowMs: number = SPEED_WINDOW_MS) {}

  add(bytes: number): void {
    if (bytes > 0) {
      this.pending += bytes
    }
  }

  /** Update the average at time `now` (ms) and return bytes/second. */
  tick(now: number): number {
    if (this.last === null) {
      this.last = now

      return this.ema
    }

    const dt = now - this.last

    if (dt <= 0) {
      return this.ema
    }

    const rate = (this.pending * 1000) / dt
    this.pending = 0
    this.last = now

    if (!this.primed && rate > 0) {
      this.ema = rate
      this.primed = true
    } else {
      const alpha = 1 - Math.exp(-dt / this.windowMs)
      this.ema += alpha * (rate - this.ema)
    }

    if (this.ema < 1) {
      this.ema = 0
    }

    return this.ema
  }

  get bytesPerSecond(): number {
    return this.ema
  }

  reset(): void {
    this.pending = 0
    this.last = null
    this.ema = 0
    this.primed = false
  }
}

/** Remaining seconds, or null when unknown. */
export function etaSeconds(
  remainingBytes: number,
  bytesPerSecond: number
): number | null {
  if (remainingBytes <= 0) {
    return 0
  }

  if (!(bytesPerSecond > 0)) {
    return null
  }

  return Math.ceil(remainingBytes / bytesPerSecond)
}

/** Map a read error (DOMException name) to the engine's error code. */
export function readErrorCode(
  err: unknown
): 'FILE_CHANGED' | 'FILE_UNREADABLE' {
  const name = (err as { name?: unknown } | null)?.name

  return name === 'NotReadableError' ? 'FILE_CHANGED' : 'FILE_UNREADABLE'
}
