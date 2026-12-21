/**
 * D1 schema (Drizzle) and shared queries. The SQL lives in migrations/; triggers there keep the folder
 * byte counters, path reservations and R2 cleanup queue, so application code never writes them.
 */
import { and, eq, getTableColumns, lt, sql, type SQLWrapper } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import {
  integer,
  primaryKey,
  SQLiteAsyncDialect,
  sqliteTable,
  text
} from 'drizzle-orm/sqlite-core'
import type { FileDto, IncompleteUploadDto } from '../shared/api'
import type { FeatureId } from '../shared/features'
import type { FolderRole, Role, TeamRole } from '../shared/roles'
import { ACTIVITY_DEBOUNCE_MS } from '../shared/constants'
import { sharePath } from '../shared/slug'
import type { SessionUser } from './lib/auth'
import { ApiError } from './lib/errors'
import { toUploaderDto } from './lib/uploader'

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
  features: text({ mode: 'json' })
    .$type<Partial<Record<FeatureId, boolean>>>()
    .notNull()
    .default({}),
  /** See lib/team.ts. */
  retiredOwnerPassword: text(),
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
  lastActivityAt: integer().notNull(),
  createdByUserId: text(),
  /** The last change to the folder itself; `updatedAt` stays when the account is gone. */
  updatedByUserId: text(),
  updatedAt: integer(),
  /** Opens without signing in, while the feature of the same name is on. */
  anyoneWithLink: integer({ mode: 'boolean' }).notNull().default(false)
})

export const folderAccess = sqliteTable(
  'folder_access',
  {
    folderId: text().notNull(),
    userId: text().notNull(),
    role: text().$type<FolderRole>().notNull(),
    invitedByUserId: text(),
    createdAt: integer().notNull()
  },
  (t) => [primaryKey({ columns: [t.folderId, t.userId] })]
)

export const folderInvites = sqliteTable(
  'folder_invites',
  {
    folderId: text().notNull(),
    userId: text().notNull(),
    tokenHash: text().notNull(),
    emailed: integer({ mode: 'boolean' }).notNull(),
    /** null once their account is gone. */
    invitedByUserId: text(),
    expiresAt: integer().notNull(),
    createdAt: integer().notNull()
  },
  (t) => [primaryKey({ columns: [t.folderId, t.userId] })]
)

export const teamInvites = sqliteTable('team_invites', {
  userId: text().primaryKey(),
  role: text().$type<TeamRole>().notNull(),
  tokenHash: text().notNull(),
  emailed: integer({ mode: 'boolean' }).notNull(),
  invitedByUserId: text().notNull(),
  expiresAt: integer().notNull(),
  createdAt: integer().notNull()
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
  /** null for someone with the link, and once the account is gone. */
  uploadedByUserId: text(),
  /** What the uploader was at that time; null for someone with the link. Stays when the account is gone. */
  uploadedAs: text({ enum: ['team', 'guest'] }),
  /** See lib/uploader.ts; null for signed-in people. */
  uploader: text(),
  /** Typed by someone with the link, checked by nobody. */
  uploaderName: text(),
  renamedFrom: text(),
  createdAt: integer().notNull(),
  /** Announced together (lib/notifications.ts). The batch is gone once its emails are sent. */
  notificationBatchId: text()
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
  uploadedByUserId: text(),
  uploadedAs: text({ enum: ['team', 'guest'] }),
  uploader: text(),
  uploaderName: text(),
  status: text({ enum: ['active', 'completed'] })
    .notNull()
    .default('active'),
  doneParts: integer().notNull().default(0),
  doneBytes: integer().notNull().default(0),
  createdAt: integer().notNull(),
  updatedAt: integer().notNull()
})

/** Folders inside a transfer folder that exist without files (lib/dirs.ts). */
export const folderDirs = sqliteTable(
  'folder_dirs',
  {
    folderId: text().notNull(),
    path: text().notNull(),
    pathFold: text().notNull()
  },
  (t) => [primaryKey({ columns: [t.folderId, t.pathFold] })]
)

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

/** On videos (api/comments.ts). */
export const comments = sqliteTable(
  'comments',
  {
    id: text().notNull(),
    fileId: text().notNull(),
    /** null once the account is gone. */
    userId: text(),
    /** What the author was at that time. Stays when the account is gone. */
    writtenAs: text({ enum: ['team', 'guest'] }).notNull(),
    timecodeMs: integer().notNull(),
    body: text().notNull(),
    /** `team` is for later: nothing writes it or shows it yet. */
    visibility: text({ enum: ['all', 'team'] })
      .notNull()
      .default('all'),
    createdAt: integer().notNull(),
    updatedAt: integer().notNull()
  },
  (t) => [primaryKey({ columns: [t.fileId, t.id] })]
)

const timestamp = () => integer({ mode: 'timestamp_ms' })

/** Better Auth's tables, as its Drizzle adapter expects them. */
export const user = sqliteTable('user', {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: integer({ mode: 'boolean' }).notNull().default(false),
  image: text(),
  createdAt: timestamp().notNull(),
  updatedAt: timestamp().notNull(),
  role: text().$type<Role>().notNull().default('guest'),
  banned: integer({ mode: 'boolean' }).notNull().default(false),
  banReason: text(),
  banExpires: timestamp(),
  /** Someone signed in to this account at least once. Better Auth does not know this column. */
  signedIn: integer({ mode: 'boolean' }).notNull().default(false),
  /** Language of emails. Better Auth does not know this column either. */
  locale: text().$type<'en' | 'de'>()
})

/** Emails about new files. `folderId` null is the account's setting. */
export const notificationPrefs = sqliteTable('notification_prefs', {
  userId: text().notNull(),
  folderId: text(),
  enabled: integer({ mode: 'boolean' }).notNull()
})

export const session = sqliteTable('session', {
  id: text().primaryKey(),
  expiresAt: timestamp().notNull(),
  token: text().notNull().unique(),
  createdAt: timestamp().notNull(),
  updatedAt: timestamp().notNull(),
  ipAddress: text(),
  userAgent: text(),
  userId: text().notNull(),
  impersonatedBy: text()
})

export const account = sqliteTable('account', {
  id: text().primaryKey(),
  accountId: text().notNull(),
  providerId: text().notNull(),
  userId: text().notNull(),
  accessToken: text(),
  refreshToken: text(),
  idToken: text(),
  accessTokenExpiresAt: timestamp(),
  refreshTokenExpiresAt: timestamp(),
  scope: text(),
  password: text(),
  createdAt: timestamp().notNull(),
  updatedAt: timestamp().notNull()
})

export const verification = sqliteTable('verification', {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: timestamp().notNull(),
  createdAt: timestamp().notNull(),
  updatedAt: timestamp().notNull()
})

export type Db = ReturnType<typeof getDb>

const { id: _id, ...settingsColumns } = getTableColumns(settings)

export type Settings = Omit<typeof settings.$inferSelect, 'id'>

export type Folder = typeof folders.$inferSelect

export type FileRow = typeof files.$inferSelect

export type Comment = typeof comments.$inferSelect

export type Upload = typeof uploads.$inferSelect

export function getDb(d1: D1Database) {
  return drizzle(d1, { casing: 'snake_case' })
}

const dialect = new SQLiteAsyncDialect({ casing: 'snake_case' })

/** A query as a D1 statement. EXTERNAL: Drizzle's own D1 batch() cannot bind the parameters of raw SQL. */
export function statement(db: Db, query: SQLWrapper): D1PreparedStatement {
  const { sql: text, params } = dialect.sqlToQuery(query.getSQL())

  return db.$client.prepare(text).bind(...params)
}

/** R2 key layout. Keys never contain user-supplied paths. */
export const r2Keys = {
  file: (folderId: string, uploadId: string) => `f/${folderId}/${uploadId}`,
  folderPrefix: (folderId: string) => `f/${folderId}/`,
  logo: (id: string) => `branding/logo-${id}`
} as const

/** What somebody may do in one folder. Nobody else gets past `shareAccess`. */
export interface FolderViewer {
  /** `guest`: the folder is shared with them. `link`: signed in or not, they only have the open link. */
  kind: 'team' | 'guest' | 'link'
  /** Upload, resume and cancel uploads, and delete their own files. The team may change every file. */
  canUpload: boolean
}

/** A resolved, non-expired share that this request may open. */
export interface ShareContext {
  code: string
  folder: Folder
  settings: Settings
  viewer: FolderViewer
  /** Who is signed in on this request. */
  user: SessionUser | null
}

export const settingsQuery = (db: Db) =>
  db.select(settingsColumns).from(settings).where(eq(settings.id, 1))

/** In one query, because every request to a shared folder needs both. */
export const folderByCode = (db: Db, code: string) =>
  db
    .select({ folder: folders, settings: settingsColumns })
    .from(folders)
    .innerJoin(settings, eq(settings.id, 1))
    .where(eq(folders.code, code))

/** The account a file or an upload belongs to, for its name (lib/uploader.ts). */
export const uploaderAccount = { name: user.name, role: user.role }

const commentCount = sql<number>`(SELECT COUNT(*) FROM comments c WHERE c.file_id = ${files.id} AND c.visibility = 'all')`

export const filesWithUploader = (db: Db) =>
  db
    .select({ file: files, account: uploaderAccount, commentCount })
    .from(files)
    .leftJoin(user, eq(user.id, files.uploadedByUserId))

export type FileWithUploader = Awaited<
  ReturnType<typeof filesWithUploader>
>[number]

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

export function toFolderSummary(
  f: Folder,
  incomplete: number,
  by: { creator: string | null; changer: string | null },
  now: number
) {
  const { createdByUserId: _, updatedByUserId: _by, updatedAt, ...folder } = f

  return {
    ...folder,
    createdBy: by.creator,
    updated: updatedAt === null ? null : { name: by.changer, at: updatedAt },
    sharePath: sharePath(f.slug, f.showSlug, f.code),
    expired: isExpired(f.expiresAt, now),
    incompleteCount: incomplete
  }
}

/** `uploader` is the requesting browser's id (lib/uploader.ts). */
export function toFileDto(
  { file: f, account, commentCount }: FileWithUploader,
  share: ShareContext,
  uploader: string | null
): FileDto {
  const by = toUploaderDto(f, account, share, uploader)

  return {
    id: f.id,
    path: f.path,
    size: f.size,
    crc32: f.crc32,
    lastModified: f.lastModified,
    createdAt: f.createdAt,
    uploader: by,
    canDelete:
      share.viewer.kind === 'team' || (share.viewer.canUpload && by.you),
    renamedFrom: f.renamedFrom,
    commentCount,
    downloadUrl: `/api/s/${share.code}/files/${f.id}`
  }
}

export function toIncompleteDto(
  u: Upload,
  account: FileWithUploader['account'],
  share: ShareContext,
  uploader: string | null
): IncompleteUploadDto {
  return {
    id: u.id,
    clientPath: u.clientPath,
    path: u.path,
    size: u.size,
    lastModified: u.lastModified,
    doneBytes: u.doneBytes,
    uploader: toUploaderDto(u, account, share, uploader),
    updatedAt: u.updatedAt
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
