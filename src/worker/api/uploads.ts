/**
 * Uploads: init, part PUT, single-part PUT, complete, abort, status.
 * The server (D1) is the authority on which parts are done. R2 keys never contain user paths.
 */
import type { Context, Hono } from 'hono'
import {
  FILE_CRC32_HEADER,
  PART_MD5_HEADER,
  PART_SHA256_HEADER,
  UPLOAD_CLIENT_HEADER,
  type InitUploadResponse,
  type PartUploadResponse,
  type UploadSessionDto
} from '../../shared/api'
import {
  MAX_FILE_BYTES,
  MAX_PARTS,
  PART_CLAIM_TTL_MS,
  partCountFor,
  partLength,
  partSizeFor
} from '../../shared/constants'
import { newId } from '../../shared/ids'
import {
  ancestorDirs,
  foldedCopySuffixRange,
  foldedDirRange,
  foldPath,
  validatePath,
  withCopySuffix
} from '../../shared/paths'
import type { AppEnv } from '../env'
import {
  r2Keys,
  type FileRow,
  type ShareContext,
  type UploadPartRow,
  type UploadRow
} from '../types'
import {
  activityBumpStmt,
  fileByR2KeyStmt,
  isForeignKeyViolation,
  isPathRace
} from '../lib/db'
import { toFileDto, toUploadSession } from '../lib/dto'
import { ApiError, r2ErrorCode } from '../lib/errors'
import { background, json, noContent, readJsonObject } from '../lib/http'
import { requireShare } from '../lib/share-access'
import {
  badField,
  parseCrc32,
  parseCrc32Header,
  parseSha256
} from '../lib/validate'

/** R2 returns the MD5 of a stored multipart part as its ETag (verified on real R2). */
const MD5_ETAG_RE = /^[0-9a-f]{32}$/
let warnedNonMd5Etag = false

/** Init: first attempt + retries after a path-reservation race. */
const INIT_ATTEMPTS = 3

/** Max renamed completed copies of one client path compared at init. */
const MAX_RENAMED_COPIES = 50

/** Max part numbers listed in PARTS_MISSING details. */
const MAX_MISSING_LISTED = 50

/** R2 error codes. */
const R2_NO_SUCH_UPLOAD = 10024
const R2_INVALID_PART = 10025
const R2_INVALID_PART_SIZE = 10048
const R2_BAD_DIGEST = 10037
const UPLOAD_CLIENT_RE = /^[A-Za-z0-9_-]{1,64}$/
const OCTET = { contentType: 'application/octet-stream' } as const

// ------------------------------------------------------------------------------------------------
// Errors
// ------------------------------------------------------------------------------------------------

const uploadNotFound = () =>
  new ApiError(404, 'UPLOAD_NOT_FOUND', 'Upload session not found')

const storageExpired = () =>
  new ApiError(
    410,
    'UPLOAD_STORAGE_EXPIRED',
    'The storage side of this upload expired; restart the file'
  )

const storageError = (what: string) =>
  new ApiError(502, 'STORAGE_ERROR', `Storage error during ${what}`)

const fingerprintMismatch = () =>
  new ApiError(
    409,
    'FINGERPRINT_MISMATCH',
    'Part hash differs from the session fingerprint'
  )

const hashRequired = (msg = 'sha256 and crc32 are required') =>
  new ApiError(400, 'HASH_REQUIRED', msg)

/** R2 rejected a `put` because the bytes did not match the given sha256. */
function isChecksumError(e: unknown): boolean {
  if (r2ErrorCode(e) === R2_BAD_DIGEST) {
    return true
  }

  const msg = e instanceof Error ? e.message : String(e)

  return /digest|checksum|sha-?256/i.test(msg)
}

// ------------------------------------------------------------------------------------------------
// Init
// ------------------------------------------------------------------------------------------------

interface InitInput {
  clientPath: string
  size: number
  lastModified: number
  first: string
  last: string
  /** Z = request partSize ?? partSizeFor(size). */
  partSize: number
  partSizeSent: boolean
  partCount: number
  sha256: string | null
  crc32: number | null
}

function parseInit(body: Record<string, unknown>): InitInput {
  const clientPath = body.clientPath

  if (typeof clientPath !== 'string') {
    throw badField('clientPath')
  }

  const problem = validatePath(clientPath)

  if (problem !== null) {
    throw new ApiError(400, 'INVALID_PATH', `Invalid path (${problem})`, {
      reason: problem
    })
  }

  const size = body.size

  if (typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) {
    throw badField('size')
  }

  if (size > MAX_FILE_BYTES) {
    throw new ApiError(400, 'FILE_TOO_LARGE', 'File is too large', {
      maxFileBytes: MAX_FILE_BYTES
    })
  }

  const lastModified = body.lastModified

  if (typeof lastModified !== 'number' || !Number.isSafeInteger(lastModified)) {
    throw badField('lastModified')
  }

  const first = parseSha256(body.firstPartSha256)

  if (!first) {
    throw badField('firstPartSha256')
  }

  const last = parseSha256(body.lastPartSha256)

  if (!last) {
    throw badField('lastPartSha256')
  }

  let partSize = partSizeFor(size)
  const partSizeSent = body.partSize !== undefined

  if (partSizeSent) {
    const z = body.partSize

    if (
      typeof z !== 'number' ||
      !Number.isSafeInteger(z) ||
      z <= 0 ||
      partCountFor(size, z) > MAX_PARTS
    ) {
      throw badField('partSize')
    }

    partSize = z
  }

  const partCount = partCountFor(size, partSize)

  let sha256: string | null = null

  if (body.sha256 !== undefined) {
    sha256 = parseSha256(body.sha256)

    if (!sha256) {
      throw badField('sha256')
    }
  }

  let crc32: number | null = null

  if (body.crc32 !== undefined) {
    crc32 = parseCrc32(body.crc32)

    if (crc32 === null) {
      throw badField('crc32')
    }
  }

  if (partCount === 1) {
    // Single-part files: the client has read the whole file for the fingerprint.
    if (sha256 === null || crc32 === null) {
      throw hashRequired('Single-part files must send sha256 and crc32 at init')
    }

    if (last !== first) {
      throw badField('lastPartSha256', 'A single-part file has one fingerprint')
    }

    if (sha256 !== first) {
      throw badField(
        'sha256',
        'For a single-part file sha256 equals the part hash'
      )
    }
  }

  return {
    clientPath,
    size,
    lastModified,
    first,
    last,
    partSize,
    partSizeSent,
    partCount,
    sha256,
    crc32
  }
}

interface PendingSession {
  id: string
  r2Key: string
  mpu: R2MultipartUpload | null
  inserted: boolean
}

async function doneParts(
  db: D1Database,
  uploadId: string
): Promise<unknown[][]> {
  return db
    .prepare(
      "SELECT part_number, sha256 FROM upload_parts WHERE upload_id = ? AND state = 'done' ORDER BY part_number"
    )
    .bind(uploadId)
    .raw()
}

/**
 * One pass of the init decision. Returns null when the session insert lost a
 * path race (the caller retries from step 1).
 */
async function initAttempt(
  c: Context<AppEnv>,
  share: ShareContext,
  input: InitInput,
  pending: { current: PendingSession | null }
): Promise<Response | null> {
  const db = c.env.DB
  const now = c.get('now')
  const folderId = share.folder.id
  const P = input.clientPath
  const foldP = foldPath(P)

  const [sufLo, sufHi] = foldedCopySuffixRange(P)

  const resumeStmt = db
    .prepare(
      `SELECT * FROM uploads WHERE folder_id = ? AND client_path = ? AND size = ? AND last_modified = ? AND part_size = ?
         AND first_part_sha256 = ? AND last_part_sha256 = ? AND status = 'active'
       ORDER BY updated_at DESC LIMIT 1`
    )
    .bind(
      folderId,
      P,
      input.size,
      input.lastModified,
      input.partSize,
      input.first,
      input.last
    )

  // Steps 1 + 2 in one batch: a resumable session, the completed file at the same (folded) path, and
  // completed copies that were renamed from this same client path (they lie in the copy-suffix range).
  const [resumeRes, fileRes, copiesRes] = await db.batch([
    resumeStmt,
    db
      .prepare('SELECT * FROM files WHERE folder_id = ? AND path_fold = ?')
      .bind(folderId, foldP),
    db
      .prepare(
        `SELECT * FROM files WHERE folder_id = ? AND path_fold >= ? AND path_fold < ? AND renamed_from = ? AND size = ?
         ORDER BY created_at LIMIT ${MAX_RENAMED_COPIES}`
      )
      .bind(folderId, sufLo, sufHi, P, input.size)
  ])

  // 1. Resume.
  const resumable = resumeRes!.results[0] as UploadRow | undefined

  if (resumable) {
    const upd = await db
      .prepare(
        `UPDATE uploads SET updated_at = ?, sha256 = COALESCE(sha256, ?), crc32 = COALESCE(crc32, ?)
         WHERE id = ? AND folder_id = ? AND status = 'active'`
      )
      .bind(now, input.sha256, input.crc32, resumable.id, folderId)
      .run()

    if (upd.meta.changes === 0) {
      return null
    } // completed or cancelled meanwhile → decide again

    const raw = await doneParts(db, resumable.id)

    const res: InitUploadResponse = {
      action: 'upload',
      resumed: true,
      upload: toUploadSession({ ...resumable, updated_at: now }, raw)
    }

    return json(res)
  }

  // 2. Same-path completed file — and completed copies an earlier upload of this same client path
  //    was renamed to ("clip (2).mov", renamed_from = P). Without the latter, reselecting a folder
  //    would upload such a file again as yet another copy every time.
  const candidates: FileRow[] = []
  const existing = fileRes!.results[0] as FileRow | undefined

  if (existing && existing.size === input.size) {
    candidates.push(existing)
  }

  for (const f of copiesRes!.results as FileRow[]) {
    if (f.id !== existing?.id) {
      candidates.push(f)
    }
  }

  const sameSource = (f: FileRow) =>
    (f.path === P || f.renamed_from === P) &&
    f.last_modified === input.lastModified &&
    f.part_size === input.partSize &&
    f.first_part_sha256 === input.first &&
    f.last_part_sha256 === input.last

  const match =
    candidates.find(sameSource) ??
    (input.sha256 !== null
      ? candidates.find((f) => f.sha256 === input.sha256)
      : undefined)

  if (match) {
    const res: InitUploadResponse = {
      action: 'skip',
      file: toFileDto(match, share.code)
    }

    return json(res)
  }

  if (candidates.length > 0 && input.sha256 === null) {
    const res: InitUploadResponse = {
      action: 'hash_required',
      existingFileId: candidates[0]!.id
    }

    return json(res)
  }

  // 3. Pick the target path T.
  const ancestorFolds = ancestorDirs(P).map(foldPath)
  const exact = [foldP, ...ancestorFolds]
  const marks = exact.map(() => '?').join(', ')
  const [dirLo, dirHi] = foldedDirRange(P)

  const probe = await db.batch([
    db
      .prepare(
        `SELECT path_fold FROM files WHERE folder_id = ? AND path_fold IN (${marks})`
      )
      .bind(folderId, ...exact),
    db
      .prepare(
        `SELECT path_fold FROM uploads WHERE folder_id = ? AND path_fold IN (${marks})`
      )
      .bind(folderId, ...exact),
    db
      .prepare(
        'SELECT 1 AS hit FROM files WHERE folder_id = ? AND path_fold >= ? AND path_fold < ? LIMIT 1'
      )
      .bind(folderId, dirLo, dirHi),
    db
      .prepare(
        'SELECT 1 AS hit FROM uploads WHERE folder_id = ? AND path_fold >= ? AND path_fold < ? LIMIT 1'
      )
      .bind(folderId, dirLo, dirHi),
    db
      .prepare(
        'SELECT path_fold FROM files WHERE folder_id = ? AND path_fold >= ? AND path_fold < ? LIMIT 1000'
      )
      .bind(folderId, sufLo, sufHi),
    db
      .prepare(
        'SELECT path_fold FROM uploads WHERE folder_id = ? AND path_fold >= ? AND path_fold < ? LIMIT 1000'
      )
      .bind(folderId, sufLo, sufHi),
    // Same snapshot: another tab may have created the identical session since step 1. Its path
    // reservation must not push this request to "name (2)" — go back to step 1 and resume it.
    resumeStmt
  ])

  if (probe[6]!.results.length > 0) {
    return null
  }

  const exactHits = new Set<string>()

  for (const r of [...probe[0]!.results, ...probe[1]!.results] as {
    path_fold: string
  }[]) {
    exactHits.add(r.path_fold)
  }

  if (ancestorFolds.some((a) => exactHits.has(a))) {
    // A parent directory of P is an existing (or reserved) file path: renaming the leaf cannot help.
    throw new ApiError(
      400,
      'INVALID_PATH',
      'A parent folder of this path is an existing file',
      { reason: 'dir_file_clash' }
    )
  }

  const pTaken =
    exactHits.has(foldP) ||
    probe[2]!.results.length > 0 ||
    probe[3]!.results.length > 0

  let T = P

  if (pTaken) {
    // Occupied leaf names among the "<stem> (…" candidates (files, or directories containing paths).
    const occupied = new Set<string>()

    for (const r of [...probe[4]!.results, ...probe[5]!.results] as {
      path_fold: string
    }[]) {
      const slash = r.path_fold.indexOf('/', sufLo.length)
      occupied.add(slash < 0 ? r.path_fold : r.path_fold.slice(0, slash))
    }

    for (let n = 2; ; n++) {
      const candidate = withCopySuffix(P, n)

      if (!occupied.has(foldPath(candidate))) {
        T = candidate
        break
      }
    }

    const problem = validatePath(T)

    if (problem !== null) {
      throw new ApiError(
        400,
        'INVALID_PATH',
        `Renamed path is invalid (${problem})`,
        { reason: problem }
      )
    }
  }

  // 4. Create the session.
  if (input.partSizeSent && input.partSize !== partSizeFor(input.size)) {
    throw badField(
      'partSize',
      'partSize must equal partSizeFor(size) for a new upload'
    )
  }

  if (!pending.current) {
    const id = newId()
    const r2Key = r2Keys.file(folderId, id)
    let mpu: R2MultipartUpload | null = null

    if (input.partCount > 1) {
      try {
        mpu = await c.env.FILES.createMultipartUpload(r2Key, {
          httpMetadata: OCTET
        })
      } catch (e) {
        console.error('createMultipartUpload failed', e)
        throw storageError('upload creation')
      }
    }

    pending.current = { id, r2Key, mpu, inserted: false }
  }

  const s = pending.current

  const row: UploadRow = {
    id: s.id,
    folder_id: folderId,
    path: T,
    path_fold: foldPath(T),
    client_path: P,
    size: input.size,
    last_modified: input.lastModified,
    part_size: input.partSize,
    part_count: input.partCount,
    first_part_sha256: input.first,
    last_part_sha256: input.last,
    sha256: input.sha256,
    crc32: input.crc32,
    r2_key: s.r2Key,
    r2_upload_id: s.mpu ? s.mpu.uploadId : null,
    by_owner: share.isOwner ? 1 : 0,
    status: 'active',
    done_parts: 0,
    done_bytes: 0,
    created_at: now,
    updated_at: now
  }

  try {
    await db
      .prepare(
        `INSERT INTO uploads (id, folder_id, path, path_fold, client_path, size, last_modified, part_size, part_count,
           first_part_sha256, last_part_sha256, sha256, crc32, r2_key, r2_upload_id, by_owner, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        row.id,
        row.folder_id,
        row.path,
        row.path_fold,
        row.client_path,
        row.size,
        row.last_modified,
        row.part_size,
        row.part_count,
        row.first_part_sha256,
        row.last_part_sha256,
        row.sha256,
        row.crc32,
        row.r2_key,
        row.r2_upload_id,
        row.by_owner,
        row.created_at,
        row.updated_at
      )
      .run()
  } catch (e) {
    if (isPathRace(e)) {
      return null
    }

    throw e
  }

  s.inserted = true

  const res: InitUploadResponse = {
    action: 'upload',
    resumed: false,
    upload: toUploadSession(row, [])
  }

  return json(res, 201)
}

async function handleInit(c: Context<AppEnv>): Promise<Response> {
  const { share } = await requireShare(c)
  const input = parseInit(await readJsonObject(c))
  const pending: { current: PendingSession | null } = { current: null }

  try {
    for (let attempt = 1; attempt <= INIT_ATTEMPTS; attempt++) {
      const res = await initAttempt(c, share, input, pending)

      if (res) {
        return res
      }
    }

    // Every attempt lost a path race (heavy concurrency on one path): retryable server-side condition.
    throw new ApiError(
      500,
      'INTERNAL',
      'Could not reserve a target path; retry'
    )
  } finally {
    // A multipart upload created for a session that was never inserted (quota, race → resume/skip).
    const p = pending.current

    if (p && !p.inserted && p.mpu) {
      background(c, p.mpu.abort())
    }
  }
}

// ------------------------------------------------------------------------------------------------
// Completion batch, shared by Complete and the single-part PUT
// ------------------------------------------------------------------------------------------------

type CompletionOutcome =
  | { kind: 'created'; file: FileRow }
  | { kind: 'existing'; file: FileRow }
  | { kind: 'gone' }

async function completeSession(
  c: Context<AppEnv>,
  u: UploadRow,
  sha256: string,
  crc32: number
): Promise<CompletionOutcome> {
  const db = c.env.DB
  const now = c.get('now')

  const file: FileRow = {
    id: newId(),
    folder_id: u.folder_id,
    path: u.path,
    path_fold: u.path_fold,
    size: u.size,
    sha256,
    crc32,
    last_modified: u.last_modified,
    part_size: u.part_size,
    first_part_sha256: u.first_part_sha256,
    last_part_sha256: u.last_part_sha256,
    r2_key: u.r2_key,
    uploaded_by_owner: u.by_owner,
    renamed_from: u.path !== u.client_path ? u.client_path : null,
    created_at: now
  }

  const results = await db.batch([
    db
      .prepare(
        "UPDATE uploads SET status = 'completed', sha256 = ?, crc32 = ? WHERE id = ? AND folder_id = ? AND status = 'active'"
      )
      .bind(sha256, crc32, u.id, u.folder_id),
    db
      .prepare("DELETE FROM uploads WHERE id = ? AND status = 'completed'")
      .bind(u.id),
    // changes() = rows deleted by the previous statement only (not trigger/cascade rows): the file is
    // inserted only when THIS batch removed the session.
    db
      .prepare(
        `INSERT INTO files (id, folder_id, path, path_fold, size, sha256, crc32, last_modified, part_size,
           first_part_sha256, last_part_sha256, r2_key, uploaded_by_owner, renamed_from, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE changes() = 1`
      )
      .bind(
        file.id,
        file.folder_id,
        file.path,
        file.path_fold,
        file.size,
        file.sha256,
        file.crc32,
        file.last_modified,
        file.part_size,
        file.first_part_sha256,
        file.last_part_sha256,
        file.r2_key,
        file.uploaded_by_owner,
        file.renamed_from,
        file.created_at
      ),
    activityBumpStmt(db, u.folder_id, now)
  ])

  // D1's meta.changes also counts trigger rows (files_add), so test for "> 0", not "=== 1".
  if (results[2]!.meta.changes > 0) {
    return { kind: 'created', file }
  }

  const other = await fileByR2KeyStmt(
    db,
    u.folder_id,
    u.r2_key
  ).first<FileRow>()

  if (other) {
    return { kind: 'existing', file: other }
  }

  return { kind: 'gone' }
}

// ------------------------------------------------------------------------------------------------
// Part PUT
// ------------------------------------------------------------------------------------------------

async function handlePart(c: Context<AppEnv>): Promise<Response> {
  const { share } = await requireShare(c)
  const db = c.env.DB
  const now = c.get('now')
  const folderId = share.folder.id
  const uploadId = c.req.param('uploadId') ?? ''
  const nRaw = c.req.param('partNumber') ?? ''
  const n = /^\d{1,5}$/.test(nRaw) ? Number(nRaw) : 0

  const [uRes, pRes] = await db.batch([
    db
      .prepare('SELECT * FROM uploads WHERE id = ? AND folder_id = ?')
      .bind(uploadId, folderId),
    db
      .prepare(
        'SELECT * FROM upload_parts WHERE upload_id = ? AND part_number = ?'
      )
      .bind(uploadId, n)
  ])

  const u = uRes!.results[0] as UploadRow | undefined

  if (!u || u.status !== 'active') {
    throw uploadNotFound()
  }

  if (n < 1 || n > u.part_count) {
    throw new ApiError(
      400,
      'PART_OUT_OF_RANGE',
      `Part must be 1..${u.part_count}`
    )
  }

  // 2. Exact length (the body is not read on mismatch), hash header, client id.
  const expected = partLength(u.size, n, u.part_size)
  const clHeader = c.req.header('content-length')

  const declared =
    clHeader === undefined
      ? c.req.raw.body === null
        ? 0
        : NaN
      : /^\d+$/.test(clHeader.trim())
        ? Number(clHeader)
        : NaN

  if (declared !== expected) {
    throw new ApiError(
      400,
      'PART_SIZE_MISMATCH',
      `Part ${n} must be exactly ${expected} bytes`,
      { expected }
    )
  }

  const sha = parseSha256(c.req.header(PART_SHA256_HEADER))

  if (!sha) {
    throw new ApiError(
      400,
      'PART_HASH_MISSING',
      `${PART_SHA256_HEADER} must be 64 hex chars`
    )
  }

  const clientHeader = c.req.header(UPLOAD_CLIENT_HEADER)

  const client =
    clientHeader && UPLOAD_CLIENT_RE.test(clientHeader) ? clientHeader : null

  // 3. Fingerprints.
  if (
    (n === 1 && sha !== u.first_part_sha256) ||
    (n === u.part_count && sha !== u.last_part_sha256)
  ) {
    throw fingerprintMismatch()
  }

  if (u.r2_upload_id === null) {
    return singlePartPut(c, share, u, sha)
  }

  const md5 = (c.req.header(PART_MD5_HEADER) ?? '').trim().toLowerCase()

  if (!MD5_ETAG_RE.test(md5)) {
    throw new ApiError(
      400,
      'PART_HASH_MISSING',
      `${PART_MD5_HEADER} must be 32 hex chars`
    )
  }

  // 4. Part row: idempotent repeat, conflict, live claim, or claim it.
  const part = pRes!.results[0] as UploadPartRow | undefined

  if (part?.state === 'done') {
    if (part.sha256 !== sha) {
      throw new ApiError(
        409,
        'PART_CONFLICT',
        `Part ${n} is already stored with different content`
      )
    }

    const res: PartUploadResponse = {
      partNumber: n,
      status: 'already_done',
      doneParts: u.done_parts,
      doneBytes: u.done_bytes
    }

    return json(res)
  }

  if (
    part?.state === 'pending' &&
    (part.claimed_at ?? 0) > now - PART_CLAIM_TTL_MS &&
    !(client !== null && part.claim_client === client)
  ) {
    throw partInProgress(n)
  }

  const claim = newId()

  try {
    const claimed = await db
      .prepare(
        `INSERT INTO upload_parts (upload_id, part_number, state, claim, claim_client, claimed_at, sha256, size)
         VALUES (?, ?, 'pending', ?, ?, ?, ?, ?)
         ON CONFLICT (upload_id, part_number) DO UPDATE SET
           state = 'pending', claim = excluded.claim, claim_client = excluded.claim_client,
           claimed_at = excluded.claimed_at, sha256 = excluded.sha256, size = excluded.size
         WHERE upload_parts.state = 'pending' AND (upload_parts.claimed_at <= ? OR upload_parts.claim_client = ?)`
      )
      .bind(
        u.id,
        n,
        claim,
        client,
        now,
        sha,
        expected,
        now - PART_CLAIM_TTL_MS,
        client
      )
      .run()

    if (claimed.meta.changes === 0) {
      throw partInProgress(n)
    }
  } catch (e) {
    if (isForeignKeyViolation(e)) {
      throw uploadNotFound()
    }

    throw e
  }

  const releaseClaim = () =>
    background(
      c,
      db
        .prepare(
          "DELETE FROM upload_parts WHERE upload_id = ? AND part_number = ? AND claim = ? AND state = 'pending'"
        )
        .bind(u.id, n, claim)
        .run()
    )

  // 5. Stream the body into R2 and check R2's part ETag (the MD5 of what it stored).
  let etag: string

  try {
    etag = await streamPart(c, u, n, expected, md5)
  } catch (e) {
    releaseClaim()

    if (e instanceof ApiError) {
      throw e
    }

    if (r2ErrorCode(e) === R2_NO_SUCH_UPLOAD) {
      await db
        .prepare(
          "DELETE FROM uploads WHERE id = ? AND folder_id = ? AND status = 'active'"
        )
        .bind(u.id, folderId)
        .run()
      throw storageExpired()
    }

    console.error('uploadPart failed', e)
    throw storageError('part upload')
  }

  // 6. Record it (the done trigger bumps the upload's counters and updated_at).
  const [done, , counters] = await db.batch([
    db
      .prepare(
        `UPDATE upload_parts SET state = 'done', etag = ?, completed_at = ?, claim = NULL
         WHERE upload_id = ? AND part_number = ? AND state = 'pending' AND claim = ?`
      )
      .bind(etag, now, u.id, n, claim),
    activityBumpStmt(db, folderId, now),
    db
      .prepare('SELECT done_parts, done_bytes FROM uploads WHERE id = ?')
      .bind(u.id)
  ])

  // meta.changes includes the done trigger's row, so test for "> 0".
  if (done!.meta.changes > 0) {
    const cnt = counters!.results[0] as
      | { done_parts: number; done_bytes: number }
      | undefined

    const res: PartUploadResponse = {
      partNumber: n,
      status: 'stored',
      doneParts: cnt?.done_parts ?? u.done_parts + 1,
      doneBytes: cnt?.done_bytes ?? u.done_bytes + expected
    }

    return json(res)
  }

  // Lost the claim while streaming: re-read to tell the client what happened.
  const [p2, u2] = await db.batch([
    db
      .prepare(
        'SELECT state, sha256 FROM upload_parts WHERE upload_id = ? AND part_number = ?'
      )
      .bind(u.id, n),
    db
      .prepare(
        'SELECT done_parts, done_bytes FROM uploads WHERE id = ? AND folder_id = ?'
      )
      .bind(u.id, folderId)
  ])

  const up = u2!.results[0] as
    | { done_parts: number; done_bytes: number }
    | undefined

  if (!up) {
    throw uploadNotFound()
  }

  const pr = p2!.results[0] as { state: string; sha256: string } | undefined

  if (pr?.state === 'done' && pr.sha256 === sha) {
    const res: PartUploadResponse = {
      partNumber: n,
      status: 'already_done',
      doneParts: up.done_parts,
      doneBytes: up.done_bytes
    }

    return json(res)
  }

  throw partInProgress(n)
}

function partInProgress(n: number): ApiError {
  return new ApiError(
    409,
    'PART_IN_PROGRESS',
    `Part ${n} is being uploaded by another request`
  )
}

/**
 * The body goes straight into R2 (no per-byte work in the Worker: hashing here costs far more than
 * the Free plan's 10 ms CPU per request). R2 answers with the part's MD5 as its ETag, which must
 * equal the MD5 the browser computed from the file, so a part is accepted only when R2 stored
 * exactly the bytes the browser read. Content-Length was already checked against the part size.
 */
async function streamPart(
  c: Context<AppEnv>,
  u: UploadRow,
  n: number,
  expected: number,
  md5: string
): Promise<string> {
  const body = c.req.raw.body

  if (!body) {
    throw new ApiError(400, 'PART_SIZE_MISMATCH', 'Missing request body', {
      expected
    })
  }

  const mpu = c.env.FILES.resumeMultipartUpload(u.r2_key, u.r2_upload_id!)
  let uploaded: R2UploadedPart

  try {
    uploaded = await mpu.uploadPart(n, body)
  } catch (e) {
    if (r2ErrorCode(e) !== null) {
      throw e
    }

    // Not an R2 error: the request body ended early or was interrupted.
    throw new ApiError(
      400,
      'BAD_REQUEST',
      'The request body ended early or was interrupted'
    )
  }

  checkPartEtag(uploaded.etag, md5, n)

  return uploaded.etag
}

/**
 * Throws PART_HASH_MISMATCH when R2's part ETag (its MD5 of the stored bytes) differs from the MD5
 * the browser sent. The R2 part then exists but is not recorded; the next upload of it replaces it.
 */
export function checkPartEtag(r2Etag: string, md5: string, n: number): void {
  const etag = r2Etag.replace(/"/g, '').toLowerCase()

  if (MD5_ETAG_RE.test(etag)) {
    if (etag !== md5) {
      throw new ApiError(
        422,
        'PART_HASH_MISMATCH',
        `Part ${n} does not match ${PART_MD5_HEADER}`
      )
    }
  } else if (!warnedNonMd5Etag) {
    // Local emulators return random part ETags; real R2 returns the MD5.
    warnedNonMd5Etag = true
    console.warn('R2 part ETag is not an MD5; parts are checked by length only')
  }
}

/** Single-part sessions are uploaded and completed in one PUT, without upload_parts rows. */
async function singlePartPut(
  c: Context<AppEnv>,
  share: ShareContext,
  u: UploadRow,
  sha: string
): Promise<Response> {
  const crc = parseCrc32Header(c.req.header(FILE_CRC32_HEADER))

  if (crc === null) {
    throw hashRequired(
      `${FILE_CRC32_HEADER} is required for single-part uploads`
    )
  }

  if (u.sha256 !== null && u.sha256 !== sha) {
    throw fingerprintMismatch()
  }

  try {
    await c.env.FILES.put(u.r2_key, u.size === 0 ? '' : c.req.raw.body!, {
      sha256: sha,
      httpMetadata: OCTET
    })
  } catch (e) {
    if (isChecksumError(e)) {
      throw new ApiError(
        422,
        'PART_HASH_MISMATCH',
        `The file does not match ${PART_SHA256_HEADER}`
      )
    }

    console.error('single-part put failed', e)
    throw storageError('upload')
  }

  const outcome = await completeSession(c, u, sha, crc)

  if (outcome.kind === 'gone') {
    // Cancelled meanwhile: remove the object now (the queued delete repeats after the grace period).
    await c.env.FILES.delete(u.r2_key).catch((e: unknown) =>
      console.error('inline delete failed', e)
    )
    throw uploadNotFound()
  }

  const res: PartUploadResponse = {
    partNumber: 1,
    status: outcome.kind === 'created' ? 'stored' : 'already_done',
    doneParts: 1,
    doneBytes: u.size,
    file: toFileDto(outcome.file, share.code)
  }

  return json(res)
}

// ------------------------------------------------------------------------------------------------
// Complete / status / abort
// ------------------------------------------------------------------------------------------------

async function handleComplete(c: Context<AppEnv>): Promise<Response> {
  const { share } = await requireShare(c)
  const db = c.env.DB
  const folderId = share.folder.id
  const uploadId = c.req.param('uploadId') ?? ''
  const r2Key = r2Keys.file(folderId, uploadId)

  // 1. Load (idempotent when another request already completed it).
  const [uRes, fRes] = await db.batch([
    db
      .prepare('SELECT * FROM uploads WHERE id = ? AND folder_id = ?')
      .bind(uploadId, folderId),
    fileByR2KeyStmt(db, folderId, r2Key)
  ])

  const u = uRes!.results[0] as UploadRow | undefined
  const done = fRes!.results[0] as FileRow | undefined

  if (!u || u.status !== 'active') {
    if (done) {
      return json({ file: toFileDto(done, share.code) })
    }

    throw uploadNotFound()
  }

  let body: Record<string, unknown> = {}

  try {
    body = await readJsonObject(c)
  } catch (e) {
    if (!(e instanceof ApiError) || e.code !== 'BAD_REQUEST') {
      throw e
    }
  }

  const sha256 = parseSha256(body.sha256)
  const crc32 = parseCrc32(body.crc32)

  if (!sha256 || crc32 === null) {
    throw hashRequired()
  }

  if (u.r2_upload_id === null) {
    throw new ApiError(
      409,
      'PARTS_MISSING',
      'Single-part uploads complete with their part PUT',
      { missing: [1] }
    )
  }

  // 2. Every part done?
  const parts = await db
    .prepare(
      "SELECT part_number, etag FROM upload_parts WHERE upload_id = ? AND state = 'done' ORDER BY part_number"
    )
    .bind(u.id)
    .raw()

  if (parts.length !== u.part_count) {
    const have = new Set(parts.map((r) => r[0] as number))
    const missing: number[] = []

    for (
      let i = 1;
      i <= u.part_count && missing.length < MAX_MISSING_LISTED;
      i++
    ) {
      if (!have.has(i)) {
        missing.push(i)
      }
    }

    throw new ApiError(
      409,
      'PARTS_MISSING',
      `${u.part_count - parts.length} part(s) missing`,
      { missing }
    )
  }

  // 3. Complete in R2. On error: head first (a retried complete after R2 already completed it).
  try {
    const uploaded: R2UploadedPart[] = parts.map((r) => ({
      partNumber: r[0] as number,
      etag: r[1] as string
    }))

    await c.env.FILES.resumeMultipartUpload(u.r2_key, u.r2_upload_id).complete(
      uploaded
    )
  } catch (e) {
    let head: R2Object | null = null

    try {
      head = await c.env.FILES.head(u.r2_key)
    } catch (he) {
      console.error('head after failed complete', he)
      throw storageError('completion')
    }

    if (!(head && head.size === u.size)) {
      const code = r2ErrorCode(e)

      if (
        !head &&
        (code === R2_NO_SUCH_UPLOAD ||
          code === R2_INVALID_PART ||
          code === R2_INVALID_PART_SIZE)
      ) {
        await db
          .prepare(
            "DELETE FROM uploads WHERE id = ? AND folder_id = ? AND status = 'active'"
          )
          .bind(u.id, folderId)
          .run()
        throw storageExpired()
      }

      console.error('multipart complete failed', e)
      throw storageError('completion')
    }
  }

  // 4. Completion batch.
  const outcome = await completeSession(c, u, sha256, crc32)

  if (outcome.kind === 'gone') {
    await c.env.FILES.delete(u.r2_key).catch((e: unknown) =>
      console.error('inline delete failed', e)
    )
    throw uploadNotFound()
  }

  return json({ file: toFileDto(outcome.file, share.code) })
}

async function handleStatus(c: Context<AppEnv>): Promise<Response> {
  const { share } = await requireShare(c)
  const db = c.env.DB

  const u = await db
    .prepare('SELECT * FROM uploads WHERE id = ? AND folder_id = ?')
    .bind(c.req.param('uploadId') ?? '', share.folder.id)
    .first<UploadRow>()

  if (!u || u.status !== 'active') {
    throw uploadNotFound()
  }

  const dto: UploadSessionDto = toUploadSession(u, await doneParts(db, u.id))

  return json(dto)
}

async function handleAbort(c: Context<AppEnv>): Promise<Response> {
  const { share } = await requireShare(c)

  const row = await c.env.DB.prepare(
    "DELETE FROM uploads WHERE id = ? AND folder_id = ? AND status = 'active' RETURNING r2_key, r2_upload_id"
  )
    .bind(c.req.param('uploadId') ?? '', share.folder.id)
    .first<{ r2_key: string; r2_upload_id: string | null }>()

  if (row) {
    // The uploads_release trigger queued the R2 work; do it now as well (the cron repeats it later,
    // which also catches a part or put that lands after this).
    const work = row.r2_upload_id
      ? c.env.FILES.resumeMultipartUpload(row.r2_key, row.r2_upload_id).abort()
      : c.env.FILES.delete(row.r2_key)

    background(c, work)
  }

  return noContent()
}

export function registerUploadRoutes(app: Hono<AppEnv>): void {
  app.post('/api/s/:code/uploads', handleInit)
  app.get('/api/s/:code/uploads/:uploadId', handleStatus)
  app.put('/api/s/:code/uploads/:uploadId/parts/:partNumber', handlePart)
  app.post('/api/s/:code/uploads/:uploadId/complete', handleComplete)
  app.delete('/api/s/:code/uploads/:uploadId', handleAbort)
}
