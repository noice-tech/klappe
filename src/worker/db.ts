/**
 * D1 schema (Drizzle) and shared queries. The SQL lives in migrations/; triggers there keep the folder
 * byte counters, path reservations and R2 cleanup queue, so application code never writes them.
 */
import { and, eq, lt, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { FileDto } from '../shared/api'
import { ACTIVITY_DEBOUNCE_MS } from '../shared/constants'
import { sharePath } from '../shared/slug'
import { ApiError } from './lib/errors'

export const settings = sqliteTable('settings', {
  id: integer().primaryKey(),
  displayName: text().notNull(),
  accentColor: text().notNull(),
  logoR2Key: text('logo_r2_key'),
  logoContentType: text(),
  defaultExpiryDays: integer(),
  defaultQuotaBytes: integer().notNull(),
  instanceCapBytes: integer().notNull(),
  zipTimezone: text().notNull(),
  sessionEpoch: integer().notNull(),
  updatedAt: integer().notNull()
})

export const folders = sqliteTable('folders', {
  id: text().primaryKey(),
  code: text().notNull(),
  name: text().notNull(),
  slug: text().notNull(),
  showSlug: integer({ mode: 'boolean' }).notNull(),
  expiresAt: integer(),
  quotaBytes: integer().notNull(),
  usedBytes: integer().notNull().default(0),
  reservedBytes: integer().notNull().default(0),
  fileCount: integer().notNull().default(0),
  createdAt: integer().notNull(),
  lastActivityAt: integer().notNull()
})

export const files = sqliteTable('files', {
  id: text().primaryKey(),
  folderId: text().notNull(),
  path: text().notNull(),
  pathFold: text().notNull(),
  size: integer().notNull(),
  crc32: integer('crc32').notNull(),
  lastModified: integer().notNull(),
  r2Key: text('r2_key').notNull(),
  uploadedByOwner: integer({ mode: 'boolean' }).notNull(),
  /** See lib/uploader.ts; null for the owner's files. */
  uploader: text(),
  renamedFrom: text(),
  createdAt: integer().notNull()
})

export const uploads = sqliteTable('uploads', {
  id: text().primaryKey(),
  folderId: text().notNull(),
  path: text().notNull(),
  pathFold: text().notNull(),
  clientPath: text().notNull(),
  size: integer().notNull(),
  lastModified: integer().notNull(),
  partSize: integer().notNull(),
  partCount: integer().notNull(),
  r2Key: text('r2_key').notNull(),
  /** null for single-part uploads (one R2 put). */
  r2UploadId: text('r2_upload_id'),
  byOwner: integer({ mode: 'boolean' }).notNull(),
  uploader: text(),
  status: text({ enum: ['active', 'completed'] })
    .notNull()
    .default('active'),
  doneParts: integer().notNull().default(0),
  doneBytes: integer().notNull().default(0),
  createdAt: integer().notNull(),
  updatedAt: integer().notNull()
})

export const uploadParts = sqliteTable(
  'upload_parts',
  {
    uploadId: text().notNull(),
    partNumber: integer().notNull(),
    state: text({ enum: ['pending', 'done'] }).notNull(),
    size: integer().notNull(),
    etag: text(),
    crc32: integer('crc32').notNull(),
    completedAt: integer()
  },
  (t) => [primaryKey({ columns: [t.uploadId, t.partNumber] })]
)

export const r2Deletions = sqliteTable('r2_deletions', {
  id: integer().primaryKey(),
  r2Key: text('r2_key').notNull(),
  r2UploadId: text('r2_upload_id'),
  attempts: integer().notNull().default(0),
  createdAt: integer().notNull()
})

export type Db = ReturnType<typeof getDb>

export type Settings = typeof settings.$inferSelect

export type Folder = typeof folders.$inferSelect

export type FileRow = typeof files.$inferSelect

export type Upload = typeof uploads.$inferSelect

export function getDb(d1: D1Database) {
  return drizzle(d1, { casing: 'snake_case' })
}

/** R2 key layout. Keys never contain user-supplied paths. */
export const r2Keys = {
  file: (folderId: string, uploadId: string) => `f/${folderId}/${uploadId}`,
  folderPrefix: (folderId: string) => `f/${folderId}/`,
  logo: (id: string) => `branding/logo-${id}`
} as const

/** A resolved, non-expired share. */
export interface ShareContext {
  code: string
  folder: Folder
  /** Valid owner session on this request. */
  isOwner: boolean
}

export const settingsQuery = (db: Db) =>
  db.select().from(settings).where(eq(settings.id, 1))

export async function loadSettings(db: Db): Promise<Settings> {
  const [s] = await settingsQuery(db)

  if (!s) {
    throw new ApiError(500, 'INTERNAL', 'settings row missing')
  }

  return s
}

/** Debounced `folders.last_activity_at` bump (Free allows 100k D1 rows written per day). */
export const activityBump = (db: Db, folderId: string, now: number) =>
  db
    .update(folders)
    .set({ lastActivityAt: now })
    .where(
      and(
        eq(folders.id, folderId),
        lt(folders.lastActivityAt, now - ACTIVITY_DEBOUNCE_MS)
      )
    )

export const incompleteCount = sql<number>`(SELECT COUNT(*) FROM uploads u WHERE u.folder_id = ${folders.id})`

export function isExpired(expiresAt: number | null, now: number): boolean {
  return expiresAt !== null && expiresAt <= now
}

export function toFolderSummary(f: Folder, incomplete: number, now: number) {
  return {
    ...f,
    sharePath: sharePath(f.slug, f.showSlug, f.code),
    expired: isExpired(f.expiresAt, now),
    incompleteCount: incomplete
  }
}

/** `uploader` is the requesting browser's id (lib/uploader.ts). */
export function toFileDto(
  f: FileRow,
  share: ShareContext,
  uploader: string | null
): FileDto {
  return {
    id: f.id,
    path: f.path,
    size: f.size,
    crc32: f.crc32,
    lastModified: f.lastModified,
    createdAt: f.createdAt,
    uploadedByOwner: f.uploadedByOwner,
    canDelete: share.isOwner || (uploader !== null && f.uploader === uploader),
    renamedFrom: f.renamedFrom,
    downloadUrl: `/api/s/${share.code}/files/${f.id}`
  }
}

export function toBranding(s: Settings) {
  return {
    displayName: s.displayName,
    accentColor: s.accentColor,
    logoUrl: s.logoR2Key
      ? `/api/branding/logo?v=${encodeURIComponent(s.logoR2Key.slice(s.logoR2Key.lastIndexOf('-') + 1))}`
      : null
  }
}
