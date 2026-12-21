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
import type { FolderRole, Role, TeamRole } from './roles'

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
  /** 403 signed in, but the folder is not shared with this person. Says nothing about the folder. */
  'NO_ACCESS',
  /** 409 inviting an owner or team member, who can open every folder already */
  'ALREADY_ON_TEAM',
  /** 409 removing the last owner or changing their role */
  'LAST_OWNER',
  /** 503 BETTER_AUTH_SECRET missing or too short: nobody can sign in, links keep working */
  'AUTH_NOT_CONFIGURED',
  /** 403 the feature is switched off or unavailable (details.feature) */
  'FEATURE_DISABLED',
  /** 400 sign-in or invite link unknown, used or expired */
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
  /** 403 the right OWNER_PASSWORD, but the owner it belonged to was removed or is no owner any more */
  'OWNER_PASSWORD_RETIRED',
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
  /** 403 only the team may delete files somebody else uploaded */
  'FILE_NOT_YOURS',
  /** 404 deleted, or on another file */
  'COMMENT_NOT_FOUND',
  /** 404 a folder inside the transfer folder is gone: deleted, renamed or moved by someone else */
  'DIR_NOT_FOUND',
  /** 409 files are being uploaded into this folder right now */
  'DIR_BUSY',
  /** 409 a file, a folder or an unfinished upload already has this name there */
  'NAME_TAKEN',
  /** 400 a folder cannot be moved into itself */
  'DIR_INTO_ITSELF',
  /** 404 archive index outside 1..archives.length */
  'ZIP_ARCHIVE_NOT_FOUND',
  /** 412 the archive's `v` (ETag) no longer matches: files were added, moved or removed → re-fetch the manifest */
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

/** GET /api/admin/folder-defaults: all a team member gets to know of the settings. */
export interface FolderDefaultsDto {
  /** null = never */
  defaultExpiryDays: number | null
  defaultQuotaBytes: number
  /** Folders can be open for anyone with the link. */
  anyoneWithLink: boolean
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
  /** The folder's own switch. It also needs the feature `anyoneWithLink`. */
  anyoneWithLink: boolean
  /** null: a former team member. */
  createdBy: string | null
  /** The last change to the folder itself, not to its files. `name` is null for a former team member. */
  updated: { name: string | null; at: number } | null
}

/** GET /api/admin/folders */
export interface FolderListDto {
  /** ordered by lastActivityAt desc */
  folders: FolderSummaryDto[]
}

/** Somebody a folder is shared with. */
export interface FolderPersonDto {
  userId: string
  name: string
  email: string
  role: FolderRole
  /** They have never signed in. */
  pending: boolean
  /** Their invite to this folder that is still open, also when they already have an account. */
  invite: { expiresAt: number } | null
}

/** GET /api/admin/folders/:folderId/access */
export interface FolderAccessDto {
  /** In the order they were invited. */
  people: FolderPersonDto[]
}

/** POST /api/admin/folders/:folderId/access, POST .../access/:userId/invite */
export interface InviteResultDto {
  person: FolderPersonDto
  /**
   * How they learn about it. `link`: no email went out, send `path` yourself; it signs them in once.
   * `folder`: no email went out, and they have to sign in themselves, so `path` is the folder's own link.
   */
  delivery: 'email' | 'link' | 'folder'
  path: string | null
  /** Email is set up, but Cloudflare refused the message. */
  emailFailed: boolean
}

/** POST /api/auth/accept-invite */
export interface AcceptInviteDto {
  /** The page to open: the folder, or the dashboard for a new team member. */
  path: string
}

/** Somebody with an account on this instance. */
export interface TeamPersonDto {
  userId: string
  name: string
  /** null: the owner without OWNER_EMAIL. */
  email: string | null
  /** What they are now; an invite changes it only once it is used. */
  role: Role
  you: boolean
  /** They have never signed in. */
  pending: boolean
  /** Their invite to the team, until it is used or withdrawn. */
  invite: { role: TeamRole; expiresAt: number; expired: boolean } | null
  /** Without email, a new link is their only way back in. */
  canSendLink: boolean
  /** OWNER_PASSWORD signs in to this account, and ends when they leave or get another role. */
  ownerPassword: boolean
}

/** GET /api/admin/team (owners only) */
export interface TeamDto {
  /** Owners, team members, then guests, each in the order they were added. */
  people: TeamPersonDto[]
}

/** POST /api/admin/team, POST /api/admin/team/:userId/invite */
export interface TeamInviteResultDto {
  person: TeamPersonDto
  /**
   * `link`: no email went out, send `path` yourself; it signs them in once. `account`: the same, but they
   * have to sign in themselves.
   */
  delivery: 'email' | 'link' | 'account'
  path: string | null
  /** Email is set up, but Cloudflare refused the message. */
  emailFailed: boolean
}

/** GET /api/shared-folders: what is shared with the signed-in person. */
export interface SharedFolderListDto {
  /** ordered by lastActivityAt desc, without expired ones */
  folders: {
    name: string
    sharePath: string
    role: FolderRole
    expiresAt: number | null
    lastActivityAt: number
  }[]
}

/** GET, PUT /api/notifications: emails about new files. */
export interface NotificationsDto {
  /**
   * Why nothing is sent, whatever is chosen. `NO_ADDRESS`: the owner's account has no email address yet.
   */
  unavailable: 'NO_EMAIL' | 'SWITCHED_OFF' | 'NO_ADDRESS' | null
  /** For every folder without a setting of its own. */
  enabled: boolean
}

/** GET, PUT /api/s/:code/notifications */
export interface FolderNotificationsDto extends NotificationsDto {
  /** null = as set for the account */
  folder: boolean | null
}

/**
 * Who uploaded a file, as far as the requester may know. Only the team gets the name of a team member;
 * everybody else gets the instance's display name. Never an id, an email address or an instance role.
 */
export interface UploaderDto {
  /** `link`: not signed in. Their `name` is whatever they typed: always show it as not verified. */
  kind: 'team' | 'guest' | 'link'
  /** null when there is none, or when the requester may not know it. */
  name: string | null
  /** The requester: this account, or this browser. */
  you: boolean
  /** Only for the team: the account is gone. */
  former?: true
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
  uploader: UploaderDto
  /** The requester may delete it: the team any file, others their own unless they can only view. */
  canDelete: boolean
  /** Client path that collided, when this file was stored under a "(2)" name. */
  renamedFrom: string | null
  commentCount: number
  /** Same-origin URL, stable for the share's lifetime: /api/s/:code/files/:fileId */
  downloadUrl: string
}

export interface CommentDto {
  id: string
  /** Position in the video. */
  timecodeMs: number
  /** Plain text with line breaks. */
  body: string
  /** Named by the same rules as uploads, never `link`. null once the account is gone. */
  author: UploaderDto
  createdAt: number
  edited: boolean
  /** Only their own. */
  canEdit: boolean
  /** The team any comment, guests their own. */
  canDelete: boolean
}

/** GET /api/s/:code/files/:fileId/comments */
export interface CommentListDto {
  /** In the order of the video. */
  comments: CommentDto[]
  /** False for people who only have the open link, signed in or not. */
  canComment: boolean
}

export interface IncompleteUploadDto {
  id: string
  clientPath: string
  path: string
  size: number
  lastModified: number
  doneBytes: number
  uploader: UploaderDto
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
  viewer: {
    /** `guest`: the folder is shared with them. `link`: signed in or not, they only have the open link. */
    kind: 'team' | 'guest' | 'link'
    /** Upload, and delete their own files. */
    canUpload: boolean
  }
  /** Only for the team: what /api/admin/folders/:folderId needs, and the folder's own link switch. */
  manage?: { folderId: string; anyoneWithLink: boolean }
  /** Completed files, sorted by path (UTF-8 byte order). */
  files: FileDto[]
  /**
   * Paths of folders that exist without files in them, sorted. The others follow from the file paths; a folder
   * can be in both.
   */
  dirs: string[]
  /** Unfinished uploads the requester may resume or cancel, sorted by clientPath. */
  incompleteUploads: IncompleteUploadDto[]
}

/** An upload as everybody with access to the folder sees it. */
export interface UploadInProgressDto {
  /** Only for whoever started it. */
  id?: string
  path: string
  size: number
  /** Grows when a part of 16 MiB or more is complete, so a smaller file stays at 0. */
  doneBytes: number
  /** Last progress, by the server's clock. */
  updatedAt: number
  uploader: UploaderDto
}

/** POST /api/s/:code/progress */
export interface UploadProgressDto {
  /** The server's clock: `updatedAt` is compared with this, never with the browser's. */
  now: number
  /** Sorted by path. */
  uploads: UploadInProgressDto[]
  /** The files that exist at the paths in `waitingFor`. */
  finished: FileDto[]
  /** Differs from the number of files the page knows when its list is out of date. */
  fileCount: number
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
  /** Differs from the requested one when the folder was renamed since the upload started. */
  clientPath: string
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
  /** Without the entries of empty folders. */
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
