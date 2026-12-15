/**
 * Read-only access to the dev server's local Miniflare state (`.wrangler/state/v3`), used to prove
 * that R2 objects and multipart uploads are really gone after cleanup — independent of the Worker's
 * own API. Returns null when the state is not on this machine (e.g. testing a deployed instance).
 *
 * Miniflare's R2 simulator keeps objects in `_mf_objects` and multipart uploads in
 * `_mf_multipart_uploads` (state 0 = in progress, 1 = completed, 2 = aborted) with their parts in
 * `_mf_multipart_parts`; aborting deletes the part rows and blobs.
 */
import { existsSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { REPO_ROOT } from './env'

const STATE = path.join(REPO_ROOT, '.wrangler', 'state', 'v3')

function objectDb(
  kind: 'd1/miniflare-D1DatabaseObject' | 'r2/miniflare-R2BucketObject'
): string | null {
  if (process.env.KLAPPE_E2E_BASE_URL) {
    return null
  } // remote instance: no local state

  const dir = path.join(STATE, kind)

  if (!existsSync(dir)) {
    return null
  }

  const dbs = readdirSync(dir).filter(
    (f) => f.endsWith('.sqlite') && f !== 'metadata.sqlite'
  )

  return dbs.length === 1 ? path.join(dir, dbs[0]!) : null
}

function query<T>(
  file: string | null,
  sql: string,
  ...params: (string | number)[]
): T[] | null {
  if (!file) {
    return null
  }

  const db = new DatabaseSync(file, { readOnly: true })

  try {
    return db.prepare(sql).all(...params) as T[]
  } finally {
    db.close()
  }
}

export interface LocalMultipart {
  state: number
  key: string
  parts: number
}

/** The R2 multipart upload id the Worker stored for a Klappe upload session (local D1). */
export function localD1Upload(
  uploadId: string
):
  | { r2_upload_id: string | null; r2_key: string; status: string }
  | null
  | undefined {
  const rows = query<{
    r2_upload_id: string | null
    r2_key: string
    status: string
  }>(
    objectDb('d1/miniflare-D1DatabaseObject'),
    'SELECT r2_upload_id, r2_key, status FROM uploads WHERE id = ?',
    uploadId
  )

  return rows === null ? null : rows[0]
}

/** State of a multipart upload in local R2 (undefined = unknown id, null = no local state). */
export function localR2Multipart(
  r2UploadId: string
): LocalMultipart | null | undefined {
  const rows = query<LocalMultipart>(
    objectDb('r2/miniflare-R2BucketObject'),
    `SELECT u.state AS state, u.key AS key,
            (SELECT count(*) FROM _mf_multipart_parts p WHERE p.upload_id = u.upload_id) AS parts
       FROM _mf_multipart_uploads u WHERE u.upload_id = ?`,
    r2UploadId
  )

  return rows === null ? null : rows[0]
}

/** Keys (and sizes) of local R2 objects under a prefix, straight from the simulator's database. */
export function localR2Objects(
  prefix: string
): { key: string; size: number }[] | null {
  return query<{ key: string; size: number }>(
    objectDb('r2/miniflare-R2BucketObject'),
    'SELECT key, size FROM _mf_objects WHERE substr(key, 1, length(?)) = ? ORDER BY key',
    prefix,
    prefix
  )
}
