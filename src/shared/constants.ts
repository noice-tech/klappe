/**
 * Shared constants and pure algorithms used by BOTH the Worker and the browser.
 * Changing anything here changes the protocol.
 */

export const KiB = 1024
export const MiB = 1024 * KiB
export const GiB = 1024 * MiB

/** Workers request body limit on workers.dev / Free & Pro zones is 100 MB (decimal). */
export const MAX_REQUEST_BODY_BYTES = 100_000_000

/** R2 multipart: max number of parts. */
export const MAX_PARTS = 10_000

/** R2 multipart: minimum size of every part except the last. */
export const R2_MIN_PART_BYTES = 5 * MiB

/**
 * Smallest part size we use. Large enough to keep the request count reasonable (100k requests/day on Free → 1.6 TB/day at 16 MiB).
 */
export const MIN_PART_BYTES = 16 * MiB

/** Largest part size: stays well under MAX_REQUEST_BODY_BYTES (95.37 MiB) incl. headers. */
export const MAX_PART_BYTES = 90 * MiB

/** Largest file we accept: MAX_PART_BYTES × MAX_PARTS = 943,718,400,000 bytes (~879 GiB). */
export const MAX_FILE_BYTES = MAX_PART_BYTES * MAX_PARTS

/**
 * Protocol version of the upload/part-size algorithm. Bump it whenever MIN_PART_BYTES,
 * MAX_PART_BYTES or partSizeFor() change. Existing sessions keep their stored part_size: after init
 * the engine MUST use `upload.partSize` (never a recomputed value) for every partRange/partLength,
 * and init carries the `partSize` the fingerprints were computed with.
 */
export const UPLOAD_PROTOCOL_VERSION = 1

/**
 * Part size for a NEW session of a file of `size` bytes. Deterministic; the client computes it
 * before init and the server checks it (a new session is only created with this value).
 *   partSize = clamp(ceilToMiB(size / MAX_PARTS), MIN_PART_BYTES, MAX_PART_BYTES)
 * Throws RangeError for size < 0 or size > MAX_FILE_BYTES.
 */
export function partSizeFor(size: number): number {
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX_FILE_BYTES) {
    throw new RangeError(`invalid file size ${size}`)
  }

  const perPart = Math.ceil(size / MAX_PARTS)
  const rounded = Math.ceil(perPart / MiB) * MiB

  return Math.min(MAX_PART_BYTES, Math.max(MIN_PART_BYTES, rounded))
}

/**
 * Number of parts for a file. A 0-byte file has exactly 1 (empty) part.
 * `partSize` defaults to partSizeFor(size); pass the session's stored part size for existing sessions.
 */
export function partCountFor(
  size: number,
  partSize: number = partSizeFor(size)
): number {
  if (!Number.isSafeInteger(partSize) || partSize <= 0) {
    throw new RangeError(`invalid part size ${partSize}`)
  }

  return Math.max(1, Math.ceil(size / partSize))
}

/** [start, end) byte range of a 1-based part. Pass the session's `partSize` for existing sessions. */
export function partRange(
  size: number,
  partNumber: number,
  partSize: number = partSizeFor(size)
): { start: number; end: number } {
  const ps = partSize
  const count = partCountFor(size, ps)

  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > count) {
    throw new RangeError(`part ${partNumber} out of range 1..${count}`)
  }

  const start = (partNumber - 1) * ps

  return { start, end: Math.min(size, start + ps) }
}

/** Expected Content-Length of a part. */
export function partLength(
  size: number,
  partNumber: number,
  partSize: number = partSizeFor(size)
): number {
  const { start, end } = partRange(size, partNumber, partSize)

  return end - start
}

/** SHA-256 of the empty input (fingerprint of a 0-byte file). */
export const SHA256_EMPTY =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'

// ---- upload engine defaults (browser) -----------------------------------------------------------
export const UPLOAD_DEFAULTS = {
  /** Files that are being hashed/uploaded at the same time. */
  fileConcurrency: 2,
  /** Part PUT requests in flight across all files. */
  partConcurrency: 4,
  /** Retry backoff: min(maxDelayMs, baseDelayMs * 2^attempt) * random(0.5..1). */
  baseDelayMs: 1_000,
  maxDelayMs: 60_000,
  /** Attempts per part for retryable HTTP errors (network errors retry without limit while online). */
  maxAttemptsPerPart: 8,
  /** Wait before retrying PART_IN_PROGRESS. */
  inProgressRetryMs: 5_000,
  /** XMLHttpRequest.timeout for one part PUT. MUST stay well below PART_CLAIM_TTL_MS. */
  partRequestTimeoutMs: 60 * 60 * 1000,
  /**
   * A part PUT whose upload progress (or response) has not moved for this long is aborted and retried
   * as a network error: after sleep or a network switch connections can stay half-open without error.
   */
  partStallTimeoutMs: 90_000,
  /** Timeout of one JSON request (init/status/complete), including reading the body. */
  jsonRequestTimeoutMs: 120_000,
  /** Status refreshes after part network errors: at most one per file per this interval (D1 reads). */
  statusRefreshMinIntervalMs: 15_000,
  /** A gap this long between 1 s engine ticks means the machine slept: reset in-flight requests. */
  sleepGapMs: 180_000
} as const

// ---- download engine defaults (browser, File System Access) ------------------------------------
export const DOWNLOAD_DEFAULTS = {
  fileConcurrency: 2,
  /** Commit (close + reopen) a writable when uncommitted bytes ≥ max(minCheckpointBytes, committedBytes). */
  minCheckpointBytes: 2 * GiB,
  baseDelayMs: 1_000,
  maxDelayMs: 60_000
} as const

// ---- server-side limits ---------------------------------------------------------------------------
/**
 * Max files per ZIP archive. Each file in a response costs one R2 subrequest. Workers Free allows
 * 1,000 "subrequests to internal services" per invocation (50 is the limit for EXTERNAL fetches;
 * developers.cloudflare.com/workers/platform/limits, checked 2026-12-08). D1 has its own limit of
 * 50 queries per invocation. Folders with more files are split into several archives.
 */
export const ZIP_MAX_FILES_PER_ARCHIVE = 900

/** Owner session lifetime. */
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const SESSION_COOKIE = 'klappe_owner'

/** Upload sessions idle longer than this are aborted by the cron. */
export const UPLOAD_IDLE_TTL_MS = 7 * 24 * 60 * 60 * 1000

/**
 * A 'pending' part claim older than this may be taken over by ANOTHER client (the same client,
 * identified by X-Upload-Client, may take over its own claim at once). Far above any plausible
 * part duration (90 MiB at 1 Mbit/s ≈ 13 min; 4 parallel parts ≈ 50 min).
 */
export const PART_CLAIM_TTL_MS = 2 * 60 * 60 * 1000

/**
 * The cron only processes r2_deletions / folder_purges rows older than this, so a write that was
 * already streaming when its session/folder was deleted lands before the delete.
 */
export const R2_DELETION_GRACE_MS = PART_CLAIM_TTL_MS

export const MAX_LOGO_BYTES = 512 * KiB

/** No SVG: an SVG served from the app origin could run script */
export const LOGO_CONTENT_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp'
] as const

export const RATE_LIMITS = {
  /** Owner login ATTEMPTS per client key (counted before the password check, atomically). */
  loginPerIp: { limit: 10, windowMs: 15 * 60 * 1000 },
  /**
   * Failed owner logins instance-wide. Never a hard block: while it is exceeded, every client key
   * is limited by loginStrictPerIp instead of loginPerIp.
   */
  loginGlobal: { limit: 200, windowMs: 60 * 60 * 1000 },
  /** Per-client-key limit that applies while loginGlobal is exceeded. */
  loginStrictPerIp: { limit: 3, windowMs: 15 * 60 * 1000 },
  /** Unknown/expired link codes per client key. */
  linkPerIp: { limit: 30, windowMs: 10 * 60 * 1000 }
} as const

/**
 * folders.last_activity_at is bumped at most this often (`… WHERE last_activity_at < now − this`),
 * both for uploads (per part) and downloads. Keeps D1 rows written low (Free: 100k/day).
 */
export const ACTIVITY_DEBOUNCE_MS = 10 * 60 * 1000

/**
 * D1 Free plan daily quotas (developers.cloudflare.com/d1/platform/pricing, checked 2026-12-08).
 * Exceeding either blocks ALL D1 queries until 00:00 UTC → API answers 503 DAILY_LIMIT.
 * Budget estimates: ~4 rows written per multipart part, ~10 per small file.
 */
export const D1_FREE_ROWS_WRITTEN_PER_DAY = 100_000
export const D1_FREE_ROWS_READ_PER_DAY = 5_000_000
