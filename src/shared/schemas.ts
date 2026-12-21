/**
 * Request schemas shared by the Worker (validation) and the web app (request types). A failed check
 * answers 400 BAD_REQUEST with details.field, or the code an issue names in `params.code`.
 */
import { z } from 'zod'
import { FEATURE_IDS } from './features'
import { FOLDER_ROLES, TEAM_ROLES } from './roles'
import {
  MAX_COMMENT_LENGTH,
  MAX_FILE_BYTES,
  MAX_FILES_PER_DELETE,
  MAX_FILES_PER_MOVE,
  MAX_TIMECODE_MS,
  MAX_WAITING_FOR
} from './constants'
import { isValidId } from './ids'
import { validateDirPath, validatePath, type PathProblem } from './paths'

export const MAX_EXPIRY_DAYS = 3650

const bytes = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const folderName = z.string().trim().min(1).max(200)
const expiryDays = z.number().int().min(1).max(MAX_EXPIRY_DAYS)

export const expirySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('days'), days: expiryDays }),
  /** Absolute ms timestamp (the UI sends the end of the chosen local day). */
  z.object({ kind: z.literal('date'), at: z.number().int().nonnegative() }),
  z.object({ kind: z.literal('never') })
])

export const loginSchema = z.object({ password: z.string().min(1).max(1024) })

/** Characters that show nothing themselves but can disguise the text around them. */
const DISGUISING =
  /[\p{Cc}\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/gu

/** A person's name (user.name, or typed by someone with the link). */
export const displayNameSchema = z
  .string()
  .max(1000)
  .transform((s) => s.replace(DISGUISING, ' ').replace(/\s+/g, ' '))
  .pipe(z.string().trim().min(1).max(100))

export const signInLinkSchema = z.object({ token: z.string().min(1).max(200) })

export const createFolderSchema = z.object({
  name: folderName,
  /** Omitted → settings.defaultExpiryDays. */
  expiry: expirySchema.optional(),
  showSlug: z.boolean().default(true),
  /** Omitted → settings.defaultQuotaBytes. */
  quotaBytes: bytes.optional(),
  anyoneWithLink: z.boolean().default(false)
})

export const updateFolderSchema = z.object({
  name: folderName.optional(),
  showSlug: z.boolean().optional(),
  expiry: expirySchema.optional(),
  quotaBytes: bytes.optional(),
  anyoneWithLink: z.boolean().optional()
})

/** The language of the email. */
const locale = z.enum(['en', 'de']).optional()

/** Inviting somebody again changes their role and replaces their invite. */
export const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
  name: displayNameSchema,
  role: z.enum(FOLDER_ROLES),
  locale
})

export const teamInviteSchema = inviteSchema.extend({
  role: z.enum(TEAM_ROLES)
})

/** Sent when the app loads, for the language of later emails. */
export const sessionQuerySchema = z.object({ locale })

export const unsubscribeSchema = z.object({
  token: z.string().max(200).default('')
})

export const notificationsSchema = z.object({ enabled: z.boolean() })

/** null = as set for the account */
export const folderNotificationsSchema = z.object({
  enabled: z.boolean().nullable()
})

export const resendInviteSchema = z.object({ locale })

export const changeRoleSchema = z.object({
  role: z.enum([...TEAM_ROLES, 'guest'])
})

function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })

    return true
  } catch {
    return false
  }
}

export const settingsUpdateSchema = z.object({
  displayName: z.string().trim().max(100).optional(),
  accentColor: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .transform((s) => s.toLowerCase())
    .optional(),
  /** null = never */
  defaultExpiryDays: expiryDays.nullable().optional(),
  defaultQuotaBytes: bytes.optional(),
  instanceCapBytes: bytes.optional(),
  /** IANA zone for DOS timestamps inside ZIP downloads. */
  zipTimezone: z.string().min(1).max(64).refine(isTimeZone).optional(),
  /** Only the switches to change. */
  features: z.partialRecord(z.enum(FEATURE_IDS), z.boolean()).optional()
})

const pathWith = (problem: (path: string) => PathProblem | null) =>
  z.string().superRefine((p, ctx) => {
    const reason = problem(p)

    if (reason) {
      ctx.addIssue({ code: 'custom', params: { code: 'INVALID_PATH', reason } })
    }
  })

const fileId = z.string().refine(isValidId)

export const initUploadSchema = z.object({
  /** Canonical relative path (paths.ts canonicalizeClientPath). */
  clientPath: pathWith(validatePath),
  size: z
    .number()
    .int()
    .nonnegative()
    .refine((n) => n <= MAX_FILE_BYTES, {
      params: { code: 'FILE_TOO_LARGE', maxFileBytes: MAX_FILE_BYTES }
    }),
  /** File.lastModified (ms). */
  lastModified: z.number().int(),
  /** The session this page already had. It is found by id even when its folder was renamed since. */
  uploadId: fileId.optional(),
  /** Ignored for signed-in people, who have a name. */
  uploaderName: displayNameSchema.optional()
})

const dirPath = pathWith(validateDirPath)

/** Exact ids, not a path: files that arrive after the confirmation are never deleted. */
export const deleteFilesSchema = z.object({
  ids: z.array(fileId).min(1).max(MAX_FILES_PER_DELETE),
  /** The folder they are deleted with: it may disappear, while other folders stay when they become empty. */
  dir: dirPath.optional()
})

export const createDirSchema = z.object({ path: dirPath })

/** Renames and moves: `to` is the new path, not the folder it goes into. */
export const moveDirSchema = z.object({ from: dirPath, to: dirPath })

/** Like deleteFilesSchema, the files by id. The folder goes with its last file. */
export const deleteDirSchema = z.object({
  path: dirPath,
  ids: z.array(fileId).max(MAX_FILES_PER_DELETE)
})

export const moveFilesSchema = z.object({
  ids: z.array(fileId).min(1).max(MAX_FILES_PER_MOVE),
  /** "" = top level. */
  to: z.union([z.literal(''), dirPath])
})

/** Uploads the page showed last: the ones that are files by now come back as files. */
export const uploadProgressSchema = z.object({
  waitingFor: z.array(z.string().max(4096)).max(MAX_WAITING_FOR)
})

/** Plain text. Line breaks stay, other control characters go. */
const commentBody = z
  .string()
  .max(5 * MAX_COMMENT_LENGTH)
  .transform((s) => s.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, ''))
  .pipe(z.string().trim().min(1).max(MAX_COMMENT_LENGTH))

export const addCommentSchema = z.object({
  /** Position in the video. */
  timecodeMs: z.number().int().min(0).max(MAX_TIMECODE_MS),
  body: commentBody
})

/** The position stays. */
export const editCommentSchema = z.object({ body: commentBody })

const crc32 = z.number().int().min(0).max(0xffffffff)

export const completeUploadSchema = z.object({ crc32 })

const decimalCrc32 = z
  .string()
  .regex(/^\d{1,10}$/)
  .transform(Number)
  .pipe(crc32)

/** Part PUT headers: MD5 of the part (R2's part ETag must equal it) and its CRC-32. */
export const partHeadersSchema = z.object({
  'x-part-md5': z
    .string()
    .regex(/^[0-9a-f]{32}$/i)
    .transform((s) => s.toLowerCase()),
  'x-part-crc32': decimalCrc32,
  'content-length': z.string().regex(/^\d+$/).transform(Number)
})

export const zipQuerySchema = z.object({
  prefix: z.string().max(4096).default('')
})

export type ExpiryInput = z.input<typeof expirySchema>

export type CreateFolderRequest = z.input<typeof createFolderSchema>

export type UpdateFolderRequest = z.input<typeof updateFolderSchema>

export type InviteRequest = z.input<typeof inviteSchema>

export type TeamInviteRequest = z.input<typeof teamInviteSchema>

export type SettingsUpdateRequest = z.input<typeof settingsUpdateSchema>

export type UploadProgressRequest = z.input<typeof uploadProgressSchema>

export type InitUploadRequest = z.input<typeof initUploadSchema>

export type AddCommentRequest = z.input<typeof addCommentSchema>
