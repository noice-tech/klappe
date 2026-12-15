/**
 * D1 row → API DTO mappers. Pure functions.
 */
import type {
  BrandingDto,
  FileDto,
  FolderSummaryDto,
  IncompleteUploadDto,
  SettingsDto,
  UploadSessionDto
} from '../../shared/api'
import { sharePath } from '../../shared/slug'
import type { FileRow, FolderRow, SettingsRow, UploadRow } from '../types'

const LOGO_KEY_PREFIX = 'branding/logo-'

/** The logo id (cache-buster) from its R2 key. */
export function logoIdOf(key: string): string {
  return key.startsWith(LOGO_KEY_PREFIX)
    ? key.slice(LOGO_KEY_PREFIX.length)
    : key
}

export function toBranding(s: SettingsRow): BrandingDto {
  return {
    studioName: s.studio_name,
    accentColor: s.accent_color,
    logoUrl: s.logo_r2_key
      ? `/api/branding/logo?v=${encodeURIComponent(logoIdOf(s.logo_r2_key))}`
      : null
  }
}

export interface UsageRow {
  used: number | null
  reserved: number | null
  folders: number
}

export function toSettings(s: SettingsRow, usage: UsageRow): SettingsDto {
  return {
    ...toBranding(s),
    defaultExpiryDays: s.default_expiry_days,
    defaultQuotaBytes: s.default_quota_bytes,
    instanceCapBytes: s.instance_cap_bytes,
    zipTimezone: s.zip_timezone,
    usage: {
      usedBytes: usage.used ?? 0,
      reservedBytes: usage.reserved ?? 0,
      folderCount: usage.folders
    }
  }
}

export function isExpired(expiresAt: number | null, now: number): boolean {
  return expiresAt !== null && expiresAt <= now
}

export function toFolderSummary(
  f: FolderRow,
  incompleteCount: number,
  now: number
): FolderSummaryDto {
  return {
    id: f.id,
    name: f.name,
    slug: f.slug,
    showSlug: f.show_slug === 1,
    code: f.code,
    sharePath: sharePath(f.slug, f.show_slug === 1, f.code),
    expiresAt: f.expires_at,
    expired: isExpired(f.expires_at, now),
    quotaBytes: f.quota_bytes,
    usedBytes: f.used_bytes,
    reservedBytes: f.reserved_bytes,
    fileCount: f.file_count,
    incompleteCount,
    createdAt: f.created_at,
    lastActivityAt: f.last_activity_at
  }
}

export function downloadUrl(code: string, fileId: string): string {
  return `/api/s/${code}/files/${fileId}`
}

export function toFileDto(
  f: Pick<
    FileRow,
    | 'id'
    | 'path'
    | 'size'
    | 'sha256'
    | 'crc32'
    | 'last_modified'
    | 'created_at'
    | 'uploaded_by_owner'
    | 'renamed_from'
  >,
  code: string
): FileDto {
  return {
    id: f.id,
    path: f.path,
    size: f.size,
    sha256: f.sha256,
    crc32: f.crc32,
    lastModified: f.last_modified,
    createdAt: f.created_at,
    uploadedByOwner: f.uploaded_by_owner === 1,
    renamedFrom: f.renamed_from,
    downloadUrl: downloadUrl(code, f.id)
  }
}

/** Columns for `fileFromRaw` (keep in this order). */
export const FILE_RAW_COLUMNS =
  'id, path, size, sha256, crc32, last_modified, created_at, uploaded_by_owner, renamed_from'

/** A `.raw()` row selected with FILE_RAW_COLUMNS → FileDto (no intermediate object). */
export function fileFromRaw(r: unknown[], code: string): FileDto {
  return {
    id: r[0] as string,
    path: r[1] as string,
    size: r[2] as number,
    sha256: r[3] as string,
    crc32: r[4] as number,
    lastModified: r[5] as number,
    createdAt: r[6] as number,
    uploadedByOwner: r[7] === 1,
    renamedFrom: (r[8] as string | null) ?? null,
    downloadUrl: downloadUrl(code, r[0] as string)
  }
}

/** Columns for `incompleteFromRaw`. */
export const INCOMPLETE_RAW_COLUMNS =
  'id, client_path, path, size, last_modified, part_size, part_count, done_parts, done_bytes, by_owner, created_at, updated_at'

export function incompleteFromRaw(r: unknown[]): IncompleteUploadDto {
  return {
    id: r[0] as string,
    clientPath: r[1] as string,
    path: r[2] as string,
    size: r[3] as number,
    lastModified: r[4] as number,
    partSize: r[5] as number,
    partCount: r[6] as number,
    doneParts: r[7] as number,
    doneBytes: r[8] as number,
    byOwner: r[9] === 1,
    createdAt: r[10] as number,
    updatedAt: r[11] as number
  }
}

/** UploadRow + `SELECT part_number, sha256 … state='done' ORDER BY part_number` (raw) → DTO. */
export function toUploadSession(
  u: UploadRow,
  doneRaw: unknown[][]
): UploadSessionDto {
  const doneParts: number[] = new Array(doneRaw.length)
  const donePartSha256: string[] = new Array(doneRaw.length)

  for (let i = 0; i < doneRaw.length; i++) {
    const r = doneRaw[i]!
    doneParts[i] = r[0] as number
    donePartSha256[i] = r[1] as string
  }

  return {
    id: u.id,
    clientPath: u.client_path,
    path: u.path,
    renamed: u.path !== u.client_path,
    size: u.size,
    lastModified: u.last_modified,
    partSize: u.part_size,
    partCount: u.part_count,
    doneParts,
    donePartSha256,
    doneBytes: u.done_bytes,
    createdAt: u.created_at,
    updatedAt: u.updated_at
  }
}
