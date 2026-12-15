/**
 * Shared D1 statements and helpers.
 */
import { ACTIVITY_DEBOUNCE_MS } from '../../shared/constants'
import type { SettingsRow } from '../types'
import { ApiError } from './errors'

export function settingsStmt(db: D1Database): D1PreparedStatement {
  return db.prepare('SELECT * FROM settings WHERE id = 1')
}

export async function loadSettings(db: D1Database): Promise<SettingsRow> {
  const s = await settingsStmt(db).first<SettingsRow>()

  if (!s) {
    throw new ApiError(
      500,
      'INTERNAL',
      'settings row missing (migrations not applied?)'
    )
  }

  return s
}

export function usageStmt(db: D1Database): D1PreparedStatement {
  return db.prepare(
    'SELECT SUM(used_bytes) AS used, SUM(reserved_bytes) AS reserved, COUNT(*) AS folders FROM folders'
  )
}

/** FolderRow columns plus the number of unfinished uploads (FolderSummaryDto.incompleteCount). */
export const FOLDER_SUMMARY_SELECT =
  'SELECT f.*, (SELECT COUNT(*) FROM uploads u WHERE u.folder_id = f.id) AS incomplete_count FROM folders f'

/** Debounced `folders.last_activity_at` bump (keeps D1 rows written low). */
export function activityBumpStmt(
  db: D1Database,
  folderId: string,
  now: number
): D1PreparedStatement {
  return db
    .prepare(
      'UPDATE folders SET last_activity_at = ? WHERE id = ? AND last_activity_at < ?'
    )
    .bind(now, folderId, now - ACTIVITY_DEBOUNCE_MS)
}

export function fileByR2KeyStmt(
  db: D1Database,
  folderId: string,
  r2Key: string
): D1PreparedStatement {
  return db
    .prepare('SELECT * FROM files WHERE r2_key = ? AND folder_id = ?')
    .bind(r2Key, folderId)
}

/** True when a D1 error is a UNIQUE constraint violation on the given table.column list. */
export function isUniqueViolation(
  e: unknown,
  table: string,
  column?: string
): boolean {
  const msg = e instanceof Error ? e.message : String(e)

  if (!msg.includes('UNIQUE constraint failed')) {
    return false
  }

  return column ? msg.includes(`${table}.${column}`) : msg.includes(`${table}.`)
}

/** True for the path-reservation race (trigger or unique index on path_fold). */
export function isPathRace(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e)

  return (
    msg.includes('KLAPPE_PATH_TAKEN') ||
    /UNIQUE constraint failed: (uploads|files)\.folder_id, (uploads|files)\.path_fold/.test(
      msg
    )
  )
}

export function isForeignKeyViolation(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : String(e)

  return msg.includes('FOREIGN KEY constraint failed')
}
