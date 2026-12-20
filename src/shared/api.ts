/**
 * Klappe HTTP API contract. Shared by the Worker (src/worker) and the web app (src/web).
 * Response shapes and error codes; request shapes are the Zod schemas in schemas.ts.
 *
 * Conventions:
 *  - All timestamps are Unix epoch milliseconds (number).
 *  - All byte sizes are numbers (safe up to 2^53-1).
 *  - crc32 = unsigned 32-bit integer (number).
 *  - Paths: canonical relative paths, "/"-separated, NFC (see src/shared/paths.ts).
 *  - JSON bodies only, except: part upload (raw bytes), logo upload (raw image), downloads (bytes).
 */

import type { UsdRange } from './constants'
import type {
  FeatureId,
  FeatureRequirement,
  FeatureUnavailableReason
} from './features'
import type { Role } from './roles'

/** Stable machine-readable error codes returned by the Worker. i18n key: `error.<CODE>`. */
export const ERROR_CODES = [
  /** 400 malformed JSON / invalid field (details.field) */
  'BAD_REQUEST',
  /** 404 unknown API route or resource */
  'NOT_FOUND',
  /** 403 state-changing request with a foreign Origin header */
  'FORBIDDEN_ORIGIN',
  /** 413 body larger than allowed for this route */
  'PAYLOAD_TOO_LARGE',
  /** 429 (Retry-After header + details.retryAfterSeconds) */
  'RATE_LIMITED',
  /** 500 unexpected */
  'INTERNAL',
  /** 502 R2 failure that is worth retrying */
  'STORAGE_ERROR',
  /** 503 D1 Free daily quota exhausted; Retry-After = seconds until 00:00 UTC. Pause, do not burn retries. */
  'DAILY_LIMIT',
  /** 401 not signed in, or the session ended */
  'UNAUTHORIZED',
  /** 403 signed in, but this role may not do it */
  'FORBIDDEN',
  /** 503 BETTER_AUTH_SECRET missing or too short: nobody can sign in, links keep working */
  'AUTH_NOT_CONFIGURED',
  /** 403 the feature is switched off or unavailable (details.feature) */
  'FEATURE_DISABLED',
  /** 400 sign-in link unknown, used or expired */
  'INVALID_TOKEN',
  /** 401 from Better Auth: no such account, or a wrong password */
  'INVALID_EMAIL_OR_PASSWORD',
  /** 400 from Better Auth */
  'PASSWORD_TOO_SHORT',
  /** 400 from Better Auth */
  'PASSWORD_TOO_LONG',
  /** 400 from Better Auth: changing it needs the current password */
  'PASSWORD_ALREADY_SET',
  /** 409 the owner has no email address to sign in with yet */
  'OWNER_EMAIL_MISSING',
  /** 503 OWNER_PASSWORD secret not configured */
  'LOGIN_DISABLED',
  /** 401 wrong password */
  'INVALID_PASSWORD',
  /** 404 unknown code OR expired folder (deliberately indistinguishable) */
  'LINK_INVALID',
  /** 400 path fails src/shared/paths.ts validation */
  'INVALID_PATH',
  /** 400 size > MAX_FILE_BYTES */
  'FILE_TOO_LARGE',
  /** 507 folder quota (used + reserved) would be exceeded */
  'QUOTA_FOLDER',
  /** 507 instance cap would be exceeded */
  'QUOTA_INSTANCE',
  /** 404 upload session unknown/cancelled/cleaned up → client restarts the file */
  'UPLOAD_NOT_FOUND',
  /** 410 R2 dropped the multipart upload (10024) → session deleted, restart file */
  'UPLOAD_STORAGE_EXPIRED',
  /** 400 part number not in 1..partCount */
  'PART_OUT_OF_RANGE',
  /** 400 Content-Length != expected part size */
  'PART_SIZE_MISMATCH',
  /** 422 bytes received do not hash to X-Part-Sha256 (not recorded) */
  'PART_HASH_MISMATCH',
  /** 409 complete called before all parts are done (details.missing: number[]) */
  'PARTS_MISSING',
  /** 404 */
  'FILE_NOT_FOUND',
  /** 403 a link holder may delete only files uploaded from the same browser */
  'FILE_NOT_YOURS',
  /** 404 archive index outside 1..archives.length */
  'ZIP_ARCHIVE_NOT_FOUND',
  /** 412 the archive's `v` (ETag) no longer matches: files were added/removed → re-fetch the manifest */
  'ZIP_CHANGED',
  /** 415 unsupported image type */
  'LOGO_INVALID',
  /** 413 > MAX_LOGO_BYTES */
  'LOGO_TOO_LARGE'
] as const

export type ErrorCode = (typeof ERROR_CODES)[number]

/** Error codes produced only in the browser (never by the Worker). i18n key: `error.<CODE>`. */
export const CLIENT_ERROR_CODES = [
  /** request failed without an HTTP response (offline, connection reset) */
  'NETWORK',
  /** the local file changed or could not be read during the upload */
  'FILE_CHANGED',
  /** the local file could not be read (permissions, broken entry) */
  'FILE_UNREADABLE',
  /** File System Access write failed (disk full, permission revoked) */
  'DISK_WRITE_FAILED',
  /** File System Access permission not granted */
  'PERMISSION_DENIED',
  /** anything else */
  'UNKNOWN'
] as const

export type ClientErrorCode = (typeof CLIENT_ERROR_CODES)[number]

export type AnyErrorCode = ErrorCode | ClientErrorCode

export interface ApiErrorBody {
  error: {
    code: ErrorCode
    /** English developer message. UI must translate `code` instead of showing this. */
    message: string
    details?: Record<string, unknown>
  }
}

/** GET /api/branding — public. */
export interface BrandingDto {
  displayName: string
  /** "#rrggbb" lowercase */
  accentColor: string
  /** Same-origin URL of the logo (cache-busted), or null. */
  logoUrl: string | null
}

/** GET /api/session — public. Renews the session of a signed-in person. */
export interface SessionDto {
  /** null when not signed in. `email` is null while OWNER_EMAIL is missing. */
  user: { id: string; name: string; email: string | null; role: Role } | null
  /** false when BETTER_AUTH_SECRET is missing → nobody can sign in. */
  authConfigured: boolean
  /** false when OWNER_PASSWORD is missing → no recovery sign-in. */
  ownerPasswordSet: boolean
}

/** GET /api/sign-in-methods — public: what the sign-in page offers besides the owner password. */
export type SignInMethodsDto = Record<
  Extract<FeatureId, 'passwordSignIn' | 'magicLink'>,
  boolean
>

export interface FeatureDto {
  id: FeatureId
  /** The owner's switch. The feature works when it is on and `unavailableReason` is null. */
  enabled: boolean
  requires: FeatureRequirement[]
  unavailableReason: FeatureUnavailableReason | null
}

/** GET /api/admin/settings, PUT /api/admin/settings, PUT|DELETE /api/admin/settings/logo */
export interface SettingsDto extends BrandingDto {
  /** null = never */
  defaultExpiryDays: number | null
  defaultQuotaBytes: number
  instanceCapBytes: number
  /** IANA zone used for DOS timestamps inside ZIP downloads. */
  zipTimezone: string
  features: FeatureDto[]
  usage: {
    usedBytes: number
    reservedBytes: number
    folderCount: number
  }
}

/** GET /api/admin/storage-cost: an estimate from the folder byte counters and the R2 storage price. */
export interface StorageCostDto {
  /** Stored files plus space reserved by unfinished uploads. */
  totalBytes: number
  monthlyUsd: UsdRange
  /** The same once expired folders and those expiring within EXPIRES_SOON_MS are removed. */
  afterExpiryUsd: UsdRange
}

export interface FolderSummaryDto {
  id: string
  name: string
  slug: string
  showSlug: boolean
  code: string
  /** Canonical share path, e.g. "/project-x-ab3k9mzq2c7d" or "/ab3k9mzq2c7d". Absolute URL = origin + sharePath. */
  sharePath: string
  /** null = never */
  expiresAt: number | null
  expired: boolean
  quotaBytes: number
  usedBytes: number
  reservedBytes: number
  fileCount: number
  incompleteCount: number
  createdAt: number
  lastActivityAt: number
}

/** GET /api/admin/folders */
export interface FolderListDto {
  /** ordered by lastActivityAt desc */
  folders: FolderSummaryDto[]
}

export interface FileDto {
  id: string
  path: string
  size: number
  crc32: number
  /** Client-reported mtime at upload; immutable. */
  lastModified: number
  /** Completion time. */
  createdAt: number
  /** Uploaded by someone signed in. */
  uploadedByOwner: boolean
  /** The requester may delete it: the owner any file, others what this browser uploaded. */
  canDelete: boolean
  /** Client path that collided, when this file was stored under a "(2)" name. */
  renamedFrom: string | null
  /** Same-origin URL, stable for the share's lifetime: /api/s/:code/files/:fileId */
  downloadUrl: string
}

export interface IncompleteUploadDto {
  id: string
  clientPath: string
  path: string
  size: number
  lastModified: number
  doneBytes: number
  byOwner: boolean
  updatedAt: number
}

/** GET /api/s/:code */
export interface ShareViewDto {
  folder: {
    name: string
    slug: string
    showSlug: boolean
    sharePath: string
    expiresAt: number | null
    usedBytes: number
    reservedBytes: number
    quotaBytes: number
    fileCount: number
    createdAt: number
    lastActivityAt: number
  }
  branding: BrandingDto
  /** True for a signed-in owner or team member. */
  isOwner: boolean
  /** Present only when isOwner: the folder id for /api/admin/folders/:folderId actions. */
  ownerFolderId?: string
  /** Completed files, sorted by path (UTF-8 byte order). */
  files: FileDto[]
  /** Unfinished upload sessions, sorted by clientPath. */
  incompleteUploads: IncompleteUploadDto[]
}

/** POST /api/s/:code/uploads */
export type InitUploadResponse =
  /** The same file (path, size, mtime) is already complete: nothing to send. */
  | { action: 'skip'; file: FileDto }
  /** Upload (new or resumed): send the parts not in `upload.parts`. */
  | { action: 'upload'; upload: UploadSessionDto }

export interface UploadSessionDto {
  id: string
  /** Assigned target path; differs from the client path when renamed ("name (2).ext"). */
  path: string
  renamed: boolean
  size: number
  partSize: number
  partCount: number
  /** Parts already stored, ascending, with their CRC-32 (combined into the file's CRC-32). */
  parts: { partNumber: number; crc32: number }[]
}

export interface ZipArchiveDto {
  /** 1-based. */
  index: number
  fileCount: number
  /** Exact byte size of the archive (Content-Length of a full GET). */
  size: number
  /** Strong ETag (quoted), identical to the download response's ETag. */
  etag: string
  /** Suggested filename, e.g. "Project X.zip" or "Project X (part 2 of 3).zip". */
  filename: string
  /**
   * Same-origin URL: /api/s/:code/zip/:index?prefix=<encoded>&v=<etag hex, 32 chars>. A request whose
   * `v` does not match the archive's current ETag → 412 ZIP_CHANGED (never splices two archives).
   */
  url: string
}

/** GET /api/s/:code/zip?prefix=<dir path or empty> */
export interface ZipManifestDto {
  /** "" for the whole folder, else a directory path without trailing slash. */
  prefix: string
  fileCount: number
  totalFileBytes: number
  archives: ZipArchiveDto[]
}
