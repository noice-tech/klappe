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
 * Part size for a NEW session of a file of `size` bytes.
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

export const UPLOAD_DEFAULTS = {
  /** Files uploading at the same time. */
  fileConcurrency: 2,
  /** Part PUT requests in flight across all files. */
  partConcurrency: 4,
  /** Automatic retries of a failed request (network, 5xx, 429) before the file shows an error. */
  retries: 8
} as const

export const DOWNLOAD_DEFAULTS = {
  fileConcurrency: 2,
  /** Commit (close + reopen) a writable when uncommitted bytes ≥ max(minCheckpointBytes, committedBytes). */
  minCheckpointBytes: 2 * GiB,
  baseDelayMs: 1_000,
  maxDelayMs: 60_000
} as const

/**
 * Max files per ZIP archive. Each file in a response costs one R2 subrequest. Workers Free allows
 * 1,000 "subrequests to internal services" per invocation (50 is the limit for EXTERNAL fetches;
 * developers.cloudflare.com/workers/platform/limits, checked 2026-12-08). D1 has its own limit of
 * 50 queries per invocation. Folders with more files are split into several archives.
 */
export const ZIP_MAX_FILES_PER_ARCHIVE = 900

/** Sliding: coming back within a year renews it. */
export const SESSION_TTL_SECONDS = 365 * 24 * 60 * 60

/** On https the name is prefixed with `__Secure-`. */
export const SESSION_COOKIE = 'klappe.session_token'

/** Better Auth's defaults. */
export const MIN_PASSWORD_LENGTH = 8
export const MAX_PASSWORD_LENGTH = 128

export const MAGIC_LINK_TTL_SECONDS = 15 * 60

/**
 * The page an emailed sign-in link opens: `<path>?next=<path>#token=<token>`. It signs in only when the
 * person presses the button (POST /api/auth/magic-link/verify), because mail scanners open links.
 */
export const SIGN_IN_LINK_PATH = '/sign-in/link'
export const ACCOUNT_PATH = '/account'

export const TEAM_PATH = '/admin/settings/team'

/** The account OWNER_PASSWORD and OWNER_EMAIL belong to, while it is an owner. Migration 0005 uses the id too. */
export const OWNER_ID = 'owner'

/** Stands in until OWNER_EMAIL is set. `.invalid` never receives mail. */
export const PLACEHOLDER_EMAIL = 'owner@klappe.invalid'

/** Where guests find the folders shared with them. */
export const SHARED_PATH = '/shared'

/** The page an invite link opens, `<path>#token=<token>`. Like SIGN_IN_LINK_PATH, only its button signs in. */
export const INVITE_PATH = '/invite'
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000

/** The page an unsubscribe link opens, `<path>#token=<token>`. Only its button unsubscribes. */
export const UNSUBSCRIBE_PATH = '/unsubscribe'

/** Takes `?token=<token>`. Mail providers post here by themselves (List-Unsubscribe). */
export const UNSUBSCRIBE_API_PATH = '/api/unsubscribe'

/** An email about new files goes out once no file arrived for this long (checked every 2 minutes). */
export const NOTIFY_QUIET_MS = 3 * 60 * 1000

/** An unfinished upload holds the email back while it made progress this recently. */
export const NOTIFY_STALLED_MS = 15 * 60 * 1000

/** Identifies the uploading browser; renewed on every folder view (browsers cap cookies at 400 days). */
export const UPLOADER_TTL_MS = 400 * 24 * 60 * 60 * 1000
export const UPLOADER_COOKIE = 'klappe_uploader'

/** Files deleted per request; the browser splits bigger folders (D1 and R2 calls stay bounded). */
export const MAX_FILES_PER_DELETE = 500

/** Files moved per request; the browser splits bigger selections. */
export const MAX_FILES_PER_MOVE = 500

export const MAX_COMMENT_LENGTH = 2000

/** Far beyond any recording; the Worker does not know how long a video is. */
export const MAX_TIMECODE_MS = 100 * 60 * 60 * 1000

/** Upload sessions idle longer than this are aborted by the cron. */
export const UPLOAD_IDLE_TTL_MS = 7 * 24 * 60 * 60 * 1000

/**
 * An upload that made progress this recently is in progress: its folder cannot be renamed, moved or deleted.
 * Long enough for a 90 MB part on a slow connection and for a break in the upload.
 */
export const UPLOAD_ACTIVE_MS = 60 * 60 * 1000

/**
 * An upload without progress for this long shows as stalled. Progress is a completed part: four parts of
 * 16 MiB at a time take longer than this below about 4.5 Mbit/s, so a slow upload can look stalled
 * between two parts.
 */
export const UPLOAD_STALLED_MS = 2 * 60 * 1000

/** Paths a page asks about per progress request; it finds out about more by loading the folder again. */
export const MAX_WAITING_FOR = 20

/**
 * A folder also counts as being uploaded into for this long after a file arrived in it: the browser announces
 * the next file only then, so between two files the server sees no upload.
 */
export const UPLOAD_GAP_MS = 15 * 1000

/**
 * The cron only processes r2_deletions / folder_purges rows older than this, so a part that was
 * still streaming when its session or folder was deleted lands before the delete.
 */
export const R2_DELETION_GRACE_MS = 2 * 60 * 60 * 1000

export const MAX_LOGO_BYTES = 512 * KiB

/** No SVG: an SVG served from the app origin could run script */
export const LOGO_CONTENT_TYPES = [
  'image/png',
  'image/jpeg',
  'image/webp'
] as const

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

/** A folder expiring within this time counts as "about to expire". */
export const EXPIRES_SOON_MS = 3 * 24 * 60 * 60 * 1000

/**
 * R2 Standard storage price (R2_PRICING_URL, checked 2026-12-20): $0.015 per GB-month after a free
 * 10 GB-month, rising to $0.0185. Subscriptions from 2027 on pay the new price at once, older ones from
 * 2027-03-15. Per TB so that the numbers stay exact in binary.
 */
export const R2_PRICING_URL = 'https://developers.cloudflare.com/r2/pricing/'
export const R2_FREE_GB_MONTH = 10
export const R2_OLD_USD_PER_TB_MONTH = 15
export const R2_USD_PER_TB_MONTH = 18.5
export const R2_PRICE_CHANGES_AT = Date.UTC(2027, 0, 1)
export const R2_OLD_PRICE_ENDS_AT = Date.UTC(2027, 2, 15)

/** `min` and `max` differ while the price depends on when the subscription started. */
export interface UsdRange {
  min: number
  max: number
}

export const storageUsdPerTb = (now: number): UsdRange => ({
  min:
    now < R2_OLD_PRICE_ENDS_AT ? R2_OLD_USD_PER_TB_MONTH : R2_USD_PER_TB_MONTH,
  max: now < R2_PRICE_CHANGES_AT ? R2_OLD_USD_PER_TB_MONTH : R2_USD_PER_TB_MONTH
})

/**
 * Storage cost in USD of keeping `bytes` for a whole month, to the cent, at the price of `now`. As
 * Cloudflare bills it: 1 GB is 10^9 bytes and a started GB-month counts in full.
 */
export function monthlyStorageUsd(bytes: number, now: number): UsdRange {
  const billableGb = Math.max(0, Math.ceil(bytes / 1e9) - R2_FREE_GB_MONTH)
  const { min, max } = storageUsdPerTb(now)

  const cost = (usdPerTb: number) =>
    Math.round((billableGb * usdPerTb) / 10) / 100

  return { min: cost(min), max: cost(max) }
}
