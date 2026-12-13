/**
 * Klappe HTTP API contract. Shared by the Worker (src/worker) and the web app (src/web).
 * This file is the single source of truth for request/response shapes and error codes.
 *
 * Conventions:
 *  - All timestamps are Unix epoch milliseconds (number).
 *  - All byte sizes are numbers (safe up to 2^53-1).
 *  - Hashes: lowercase hex. sha256 = 64 chars. crc32 = unsigned 32-bit integer (number).
 *  - Paths: canonical relative paths, "/"-separated, NFC (see src/shared/paths.ts).
 *  - JSON bodies only, except: part upload (raw bytes), logo upload (raw image), downloads (bytes).
 */

// ------------------------------------------------------------------------------------------------
// Errors
// ------------------------------------------------------------------------------------------------

/** Stable machine-readable error codes returned by the Worker. i18n key: `error.<CODE>`. */
export const ERROR_CODES = [
  // generic
  "BAD_REQUEST", // 400 malformed JSON / invalid field (details.field)
  "NOT_FOUND", // 404 unknown API route or resource
  "METHOD_NOT_ALLOWED", // 405
  "FORBIDDEN_ORIGIN", // 403 state-changing request with a foreign Origin header
  "PAYLOAD_TOO_LARGE", // 413 body larger than allowed for this route
  "RATE_LIMITED", // 429 (Retry-After header + details.retryAfterSeconds)
  "NOT_IMPLEMENTED", // 501 scaffold stub
  "INTERNAL", // 500 unexpected
  "STORAGE_ERROR", // 502 R2 failure that is worth retrying
  "DAILY_LIMIT", // 503 D1 Free daily quota exhausted; Retry-After = seconds until 00:00 UTC. Pause, do not burn retries.
  // owner auth
  "UNAUTHORIZED", // 401 owner session required / invalid
  "LOGIN_DISABLED", // 503 OWNER_PASSWORD secret not configured
  "INVALID_PASSWORD", // 401 wrong password
  // share links
  "LINK_INVALID", // 404 unknown code OR expired folder (deliberately indistinguishable)
  // uploads
  "INVALID_PATH", // 400 path fails src/shared/paths.ts validation
  "FILE_TOO_LARGE", // 400 size > MAX_FILE_BYTES
  "QUOTA_FOLDER", // 507 folder quota (used + reserved) would be exceeded
  "QUOTA_INSTANCE", // 507 instance cap would be exceeded
  "UPLOAD_NOT_FOUND", // 404 upload session unknown/cancelled/cleaned up → client restarts the file
  "UPLOAD_STORAGE_EXPIRED", // 410 R2 dropped the multipart upload (10024) → session deleted, restart file
  "PART_OUT_OF_RANGE", // 400 part number not in 1..partCount
  "PART_SIZE_MISMATCH", // 400 Content-Length != expected part size
  "PART_HASH_MISSING", // 400 X-Part-Sha256 header missing/invalid
  "PART_HASH_MISMATCH", // 422 bytes received do not hash to X-Part-Sha256 (not recorded)
  "PART_IN_PROGRESS", // 409 another request is streaming this part right now (retry later)
  "PART_CONFLICT", // 409 part already done with a DIFFERENT sha256 (never overwritten)
  "FINGERPRINT_MISMATCH", // 409 part 1 / last part hash differs from the session fingerprint
  "PARTS_MISSING", // 409 complete called before all parts are done (details.missing: number[])
  "HASH_REQUIRED", // 400 complete called without sha256/crc32
  // downloads
  "FILE_NOT_FOUND", // 404
  "ZIP_ARCHIVE_NOT_FOUND", // 404 archive index outside 1..archives.length
  "ZIP_CHANGED", // 412 the archive's `v` (ETag) no longer matches: files were added/removed → re-fetch the manifest
  // settings
  "LOGO_INVALID", // 415 unsupported image type
  "LOGO_TOO_LARGE", // 413 > MAX_LOGO_BYTES
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

/** Error codes produced only in the browser (never by the Worker). i18n key: `error.<CODE>`. */
export const CLIENT_ERROR_CODES = [
  "NETWORK", // request failed without an HTTP response (offline, connection reset)
  "FILE_CHANGED", // the local file changed since selection (NotReadableError / hash mismatch twice)
  "FILE_UNREADABLE", // the local file could not be read (permissions, broken entry)
  "DISK_WRITE_FAILED", // File System Access write failed (disk full, permission revoked)
  "PERMISSION_DENIED", // File System Access permission not granted
  "UNKNOWN", // anything else
] as const;
export type ClientErrorCode = (typeof CLIENT_ERROR_CODES)[number];
export type AnyErrorCode = ErrorCode | ClientErrorCode;

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    /** English developer message. UI must translate `code` instead of showing this. */
    message: string;
    details?: Record<string, unknown>;
  };
}

// ------------------------------------------------------------------------------------------------
// Branding & owner session (public)
// ------------------------------------------------------------------------------------------------

/** GET /api/branding — public. */
export interface BrandingDto {
  studioName: string;
  /** "#rrggbb" lowercase */
  accentColor: string;
  /** Same-origin URL of the logo (cache-busted), or null. */
  logoUrl: string | null;
}

/** POST /api/owner/login */
export interface LoginRequest {
  password: string;
}

/** GET /api/owner/session — public. */
export interface SessionDto {
  authenticated: boolean;
  /** false when OWNER_PASSWORD is not configured → UI shows the setup message. */
  loginAvailable: boolean;
}

// ------------------------------------------------------------------------------------------------
// Settings (owner)
// ------------------------------------------------------------------------------------------------

/** GET /api/admin/settings, PUT /api/admin/settings, PUT|DELETE /api/admin/settings/logo */
export interface SettingsDto extends BrandingDto {
  /** null = never */
  defaultExpiryDays: number | null;
  defaultQuotaBytes: number;
  instanceCapBytes: number;
  /** IANA zone used for DOS timestamps inside ZIP downloads. */
  zipTimezone: string;
  usage: {
    usedBytes: number;
    reservedBytes: number;
    folderCount: number;
  };
}

/** PUT /api/admin/settings — every field optional; omitted = unchanged. */
export interface SettingsUpdateRequest {
  studioName?: string; // 0..100 chars, trimmed
  accentColor?: string; // /^#[0-9a-f]{6}$/i, stored lowercase
  defaultExpiryDays?: number | null; // 1..3650 or null
  defaultQuotaBytes?: number; // > 0
  instanceCapBytes?: number; // > 0
  zipTimezone?: string; // must be accepted by Intl.DateTimeFormat
}

// ------------------------------------------------------------------------------------------------
// Folders (owner)
// ------------------------------------------------------------------------------------------------

export type ExpiryInput =
  | { kind: "days"; days: number } // 1..3650, counted from now
  | { kind: "date"; at: number } // absolute ms timestamp (UI sends end of the chosen local day)
  | { kind: "never" };

/** POST /api/admin/folders */
export interface CreateFolderRequest {
  name: string; // 1..200 chars, trimmed
  /** Omitted → settings.defaultExpiryDays. */
  expiry?: ExpiryInput;
  /** Default true. */
  showSlug?: boolean;
  /** Omitted → settings.defaultQuotaBytes. */
  quotaBytes?: number;
}

/** PATCH /api/admin/folders/:folderId — every field optional. */
export interface UpdateFolderRequest {
  name?: string; // also re-derives slug
  showSlug?: boolean;
  expiry?: ExpiryInput;
  quotaBytes?: number;
}

export interface FolderSummaryDto {
  id: string;
  name: string;
  slug: string;
  showSlug: boolean;
  code: string;
  /** Canonical share path, e.g. "/project-x-ab3k9mzq2c7d" or "/ab3k9mzq2c7d". Absolute URL = origin + sharePath. */
  sharePath: string;
  /** null = never */
  expiresAt: number | null;
  expired: boolean;
  quotaBytes: number;
  usedBytes: number;
  reservedBytes: number;
  fileCount: number;
  incompleteCount: number;
  createdAt: number;
  lastActivityAt: number;
}

/** GET /api/admin/folders */
export interface FolderListDto {
  folders: FolderSummaryDto[]; // ordered by lastActivityAt desc
}

// ------------------------------------------------------------------------------------------------
// Shared folder view (link holder = guest or owner)
// ------------------------------------------------------------------------------------------------

export interface FileDto {
  id: string;
  path: string;
  size: number;
  sha256: string;
  crc32: number;
  /** Client-reported mtime at upload; immutable. */
  lastModified: number;
  /** Completion time. */
  createdAt: number;
  uploadedByOwner: boolean;
  /** Client path that collided, when this file was stored under a "(2)" name. */
  renamedFrom: string | null;
  /** Same-origin URL, stable for the share's lifetime: /api/s/:code/files/:fileId */
  downloadUrl: string;
}

export interface IncompleteUploadDto {
  id: string;
  clientPath: string;
  path: string;
  size: number;
  lastModified: number;
  partSize: number;
  partCount: number;
  doneParts: number;
  doneBytes: number;
  byOwner: boolean;
  createdAt: number;
  updatedAt: number;
}

/** GET /api/s/:code */
export interface ShareViewDto {
  folder: {
    name: string;
    slug: string;
    showSlug: boolean;
    sharePath: string;
    expiresAt: number | null;
    usedBytes: number;
    reservedBytes: number;
    quotaBytes: number;
    fileCount: number;
    createdAt: number;
    lastActivityAt: number;
  };
  branding: BrandingDto;
  /** True when the request carries a valid owner session. */
  isOwner: boolean;
  /** Present only when isOwner: the folder id for /api/admin/folders/:folderId actions. */
  ownerFolderId?: string;
  /** Completed files, sorted by path (UTF-8 byte order). */
  files: FileDto[];
  /** Unfinished upload sessions, sorted by clientPath. */
  incompleteUploads: IncompleteUploadDto[];
  limits: ShareLimitsDto;
}

export interface ShareLimitsDto {
  maxFileBytes: number;
  zipMaxFilesPerArchive: number;
  maxRequestBodyBytes: number;
}

// ------------------------------------------------------------------------------------------------
// Uploads (link holder)
// ------------------------------------------------------------------------------------------------

/** POST /api/s/:code/uploads */
export interface InitUploadRequest {
  /** Relative path as selected/dropped, already canonicalised by the client (paths.ts). */
  clientPath: string;
  size: number;
  /** File.lastModified (ms). */
  lastModified: number;
  /** SHA-256 of part 1 (bytes [0, min(partSize, size))). For size 0: sha256 of empty input. */
  firstPartSha256: string;
  /** SHA-256 of the last part. Equals firstPartSha256 when partCount = 1. */
  lastPartSha256: string;
  /**
   * Part size the fingerprints were computed with. Omitted = partSizeFor(size). A resume match
   * requires it to equal the session's part_size; a NEW session is only created when it equals
   * partSizeFor(size) (else 400 BAD_REQUEST, details.field = "partSize").
   */
  partSize?: number;
  /**
   * Whole-file SHA-256 when the client already knows it (required after a `hash_required` answer).
   * Single-part files (size ≤ partSize) MUST always send sha256 + crc32: the client has read the whole
   * file for the fingerprint anyway.
   */
  sha256?: string;
  /** Whole-file CRC-32 when known (always for single-part files). */
  crc32?: number;
}

export type InitUploadResponse =
  /**
   * Identical file already complete → nothing to send. Decided by (path, size, sha256), or for a
   * reselection by (path, size, lastModified, partSize, first + last part SHA-256).
   */
  | { action: "skip"; file: FileDto }
  /** A completed file with the same path and size (but other mtime/fingerprint) exists; resend with `sha256` (+crc32). */
  | { action: "hash_required"; existingFileId: string }
  /** Upload (new or resumed). Send the parts not in `upload.doneParts`. */
  | { action: "upload"; resumed: boolean; upload: UploadSessionDto };

export interface UploadSessionDto {
  id: string;
  clientPath: string;
  /** Assigned target path; differs from clientPath when renamed ("name (2).ext"). */
  path: string;
  renamed: boolean;
  size: number;
  lastModified: number;
  /** The session's stored part size. After init the engine MUST use it for every partRange (never recompute). */
  partSize: number;
  partCount: number;
  /** Sorted ascending. Server-authoritative. */
  doneParts: number[];
  /**
   * SHA-256 of each done part, parallel to `doneParts` (same index). The engine compares every done
   * part it re-hashes locally; a mismatch → FILE_CHANGED (offer to cancel the session).
   */
  donePartSha256: string[];
  doneBytes: number;
  createdAt: number;
  updatedAt: number;
}

/** Request headers for PUT /api/s/:code/uploads/:uploadId/parts/:partNumber (raw body). */
export const PART_SHA256_HEADER = "X-Part-Sha256";
/** MD5 of a multipart part (hex). R2 returns the part's MD5 as its ETag; the Worker compares them. */
export const PART_MD5_HEADER = "X-Part-Md5";
/**
 * Random id of one upload-engine instance (one per page load). Stored with a part claim so the same
 * client may take over its own pending claim immediately.
 * Required on part PUTs (missing → treated as a client that never matches).
 */
export const UPLOAD_CLIENT_HEADER = "X-Upload-Client";
/**
 * Single-part sessions only (partCount = 1): whole-file CRC-32 (decimal). The part PUT then also
 * completes the upload in the same request (whole-file SHA-256 = X-Part-Sha256) and returns `file`.
 * Required for single-part sessions (missing → 400 HASH_REQUIRED).
 */
export const FILE_CRC32_HEADER = "X-File-Crc32";

/** PUT /api/s/:code/uploads/:uploadId/parts/:partNumber → 200 */
export interface PartUploadResponse {
  partNumber: number;
  /** "stored": bytes verified + recorded now. "already_done": same sha256 was already recorded (body ignored). */
  status: "stored" | "already_done";
  doneParts: number;
  doneBytes: number;
  /** Present when this request completed the upload (single-part sessions). */
  file?: FileDto;
}

/** POST /api/s/:code/uploads/:uploadId/complete */
export interface CompleteUploadRequest {
  sha256: string;
  crc32: number;
}

export interface CompleteUploadResponse {
  file: FileDto;
}

// ------------------------------------------------------------------------------------------------
// ZIP downloads (link holder)
// ------------------------------------------------------------------------------------------------

export interface ZipArchiveDto {
  /** 1-based. */
  index: number;
  fileCount: number;
  /** Exact byte size of the archive (Content-Length of a full GET). */
  size: number;
  /** Strong ETag (quoted), identical to the download response's ETag. */
  etag: string;
  /** Suggested filename, e.g. "Project X.zip" or "Project X (part 2 of 3).zip". */
  filename: string;
  /**
   * Same-origin URL: /api/s/:code/zip/:index?prefix=<encoded>&v=<etag hex, 32 chars>. A request whose
   * `v` does not match the archive's current ETag → 412 ZIP_CHANGED (never splices two archives).
   */
  url: string;
}

/** GET /api/s/:code/zip?prefix=<dir path or empty> */
export interface ZipManifestDto {
  /** "" for the whole folder, else a directory path without trailing slash. */
  prefix: string;
  fileCount: number;
  totalFileBytes: number;
  archives: ZipArchiveDto[];
}

// ------------------------------------------------------------------------------------------------
// Route table (documentation + client helpers). Paths use :params.
// ------------------------------------------------------------------------------------------------

export const API_ROUTES = {
  branding: "GET /api/branding",
  brandingLogo: "GET /api/branding/logo",
  ownerLogin: "POST /api/owner/login",
  ownerLogout: "POST /api/owner/logout",
  ownerSession: "GET /api/owner/session",
  settingsGet: "GET /api/admin/settings",
  settingsPut: "PUT /api/admin/settings",
  logoPut: "PUT /api/admin/settings/logo",
  logoDelete: "DELETE /api/admin/settings/logo",
  foldersList: "GET /api/admin/folders",
  foldersCreate: "POST /api/admin/folders",
  folderGet: "GET /api/admin/folders/:folderId",
  folderUpdate: "PATCH /api/admin/folders/:folderId",
  folderDelete: "DELETE /api/admin/folders/:folderId",
  folderRegenerate: "POST /api/admin/folders/:folderId/regenerate-code",
  folderFileDelete: "DELETE /api/admin/folders/:folderId/files/:fileId",
  share: "GET /api/s/:code",
  uploadInit: "POST /api/s/:code/uploads",
  uploadStatus: "GET /api/s/:code/uploads/:uploadId",
  uploadPart: "PUT /api/s/:code/uploads/:uploadId/parts/:partNumber",
  uploadComplete: "POST /api/s/:code/uploads/:uploadId/complete",
  uploadAbort: "DELETE /api/s/:code/uploads/:uploadId",
  fileDownload: "GET /api/s/:code/files/:fileId",
  zipManifest: "GET /api/s/:code/zip",
  zipDownload: "GET /api/s/:code/zip/:index",
} as const;
export type ApiRouteName = keyof typeof API_ROUTES;
