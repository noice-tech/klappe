/**
 * Folders inside a transfer folder. A folder exists while a file lies below it or folder_dirs has a row at
 * or below it, and is identified by its folded path, so "Day 1" and "day 1" are the same one.
 *
 * Changes run as one D1 batch that starts with `check` statements. They look at the same snapshot the
 * changes are made on, so an upload that starts or finishes at that moment cannot slip in between.
 */
import { sql, type SQL } from 'drizzle-orm'
import { UPLOAD_ACTIVE_MS, UPLOAD_GAP_MS } from '../../shared/constants'
import {
  ancestorDirs,
  dirName,
  foldPath,
  MAX_PATH_BYTES,
  MAX_PATH_SEGMENTS
} from '../../shared/paths'
import { statement, type Db } from '../db'

type Table = 'files' | 'uploads' | 'folder_dirs'

/** A folded path: a string, or the column holding it. */
type Fold = string | SQL

type CheckError =
  | 'PATH_TAKEN'
  | 'DIR_NOT_FOUND'
  | 'DIR_BUSY'
  | 'NAME_TAKEN'
  | 'PATH_TOO_LONG'

const any = (conditions: SQL[]) => sql`(${sql.join(conditions, sql` OR `)})`

/** Rolls the whole batch back with KLAPPE_<error> when `condition` holds. */
export const check = (db: Db, error: CheckError, condition: SQL) =>
  statement(
    db,
    sql`INSERT INTO folder_checks (error) SELECT ${error} WHERE ${condition}`
  )

/** The rows below the folder `fold`, without folder_dirs' row for the folder itself. */
export const below = (folderId: string, fold: Fold) =>
  sql`folder_id = ${folderId} AND path_fold >= ${fold} || '/' AND path_fold < ${fold} || '0'`

const isAt = (table: Table, folderId: string, fold: Fold) =>
  sql`EXISTS (SELECT 1 FROM ${sql.raw(table)} WHERE folder_id = ${folderId} AND path_fold = ${fold})`

export const hasBelow = (table: Table, folderId: string, fold: Fold) =>
  sql`EXISTS (SELECT 1 FROM ${sql.raw(table)} WHERE ${below(folderId, fold)})`

const dirExists = (folderId: string, fold: Fold) =>
  any([
    hasBelow('files', folderId, fold),
    isAt('folder_dirs', folderId, fold),
    hasBelow('folder_dirs', folderId, fold)
  ])

/** A folder, or an unfinished upload on its way into one, uses the name. */
const usedByDir = (folderId: string, fold: Fold) =>
  any([dirExists(folderId, fold), hasBelow('uploads', folderId, fold)])

const usedByFile = (folderId: string, fold: Fold) =>
  any([isAt('files', folderId, fold), isAt('uploads', folderId, fold)])

const insideFile = (folderId: string, path: string) => {
  const parents = JSON.stringify(ancestorDirs(path).map(foldPath))

  return any(
    ['files', 'uploads'].map(
      (table) =>
        sql`EXISTS (SELECT 1 FROM ${sql.raw(table)} WHERE folder_id = ${folderId} AND path_fold IN (SELECT value FROM json_each(${parents})))`
    )
  )
}

const inJson = (ids: string) => sql`(SELECT value FROM json_each(${ids}))`

/**
 * `column` from the slash that ends a folder `depth` levels deep. Counted in slashes because the same
 * folder can be spelled differently ("İ" and its folded form even differ in length).
 */
const tailOf = (column: SQL, depth: number) =>
  sql`substr(${column}, (WITH RECURSIVE slash(n, at) AS (
    SELECT 1, instr(${column}, '/')
    UNION ALL SELECT n + 1, at + instr(substr(${column}, at + 1), '/') FROM slash WHERE n < ${depth}
  ) SELECT at FROM slash WHERE n = ${depth}))`

/** "a/b/" of "a/b/c.mov", "" at the top level. */
const dirOf = (column: SQL) =>
  sql`rtrim(${column}, replace(${column}, '/', ''))`

const baseOf = (column: SQL) =>
  sql`substr(${column}, length(${dirOf(column)}) + 1)`

const tooLong = (path: SQL) =>
  sql`(length(CAST(${path} AS BLOB)) > ${MAX_PATH_BYTES}
    OR length(${path}) - length(replace(${path}, '/', '')) >= ${MAX_PATH_SEGMENTS})`

const PATH = sql.raw('path')
const FOLD = sql.raw('path_fold')

/** Refuses while someone uploads into the folder; uploads idle for longer are moved or deleted with it. */
const checkBusy = (db: Db, folderId: string, fold: string, now: number) =>
  check(
    db,
    'DIR_BUSY',
    sql`EXISTS (SELECT 1 FROM uploads WHERE ${below(folderId, fold)} AND updated_at > ${now - UPLOAD_ACTIVE_MS})`
  )

/** Keeps folders that would disappear because their last file or folder is gone. */
export const keepDirs = (db: Db, folderId: string, dirs: readonly string[]) => {
  const rows = JSON.stringify(
    dirs.filter((d) => d !== '').map((d) => [d, foldPath(d)])
  )

  const fold = sql.raw('dirs.fold')

  return statement(
    db,
    sql`INSERT OR IGNORE INTO folder_dirs (folder_id, path, path_fold)
      SELECT ${folderId}, dirs.path, dirs.fold
      FROM (SELECT json_extract(value, '$[0]') AS path, json_extract(value, '$[1]') AS fold FROM json_each(${rows})) dirs
      WHERE EXISTS (SELECT 1 FROM folders WHERE id = ${folderId})
        AND NOT ${dirExists(folderId, fold)} AND NOT ${usedByFile(folderId, fold)}`
  )
}

/** For inserting an upload at `path`: raises KLAPPE_PATH_TAKEN when a folder has the name, or a file that of a parent. */
export const checkUploadPath = (db: Db, folderId: string, path: string) =>
  check(
    db,
    'PATH_TAKEN',
    any([usedByDir(folderId, foldPath(path)), insideFile(folderId, path)])
  )

export async function createDir(
  db: Db,
  folderId: string,
  path: string
): Promise<void> {
  const fold = foldPath(path)

  await db.$client.batch([
    check(
      db,
      'NAME_TAKEN',
      any([
        dirExists(folderId, fold),
        usedByFile(folderId, fold),
        insideFile(folderId, path)
      ])
    ),
    statement(
      db,
      sql`INSERT INTO folder_dirs (folder_id, path, path_fold) VALUES (${folderId}, ${path}, ${fold})`
    )
  ])
}

/** Renames or moves the folder `from` with everything in it to the path `to`. */
export async function moveDir(
  db: Db,
  folderId: string,
  from: string,
  to: string,
  now: number
): Promise<void> {
  const fromFold = foldPath(from)
  const toFold = foldPath(to)
  const parent = dirName(to)
  const depth = from.split('/').length
  const moved = (column: SQL) => sql`${to} || ${tailOf(column, depth)}`
  const movedFold = sql`${toFold} || substr(path_fold, length(${fromFold}) + 1)`

  /** A folder also needs room for a file in it. */
  const longer = (
    [
      ['files', ''],
      ['uploads', ''],
      ['folder_dirs', '/x']
    ] as const
  ).map(
    ([table, child]) =>
      sql`EXISTS (SELECT 1 FROM ${sql.raw(table)} WHERE ${below(folderId, fromFold)} AND ${tooLong(sql`(${moved(PATH)} || ${child})`)})`
  )

  await db.$client.batch([
    check(db, 'DIR_NOT_FOUND', sql`NOT ${dirExists(folderId, fromFold)}`),
    ...(parent === ''
      ? []
      : [
          check(
            db,
            'DIR_NOT_FOUND',
            sql`NOT ${dirExists(folderId, foldPath(parent))}`
          )
        ]),
    checkBusy(db, folderId, fromFold, now),
    check(
      db,
      'DIR_BUSY',
      sql`EXISTS (SELECT 1 FROM files WHERE ${below(folderId, fromFold)} AND created_at > ${now - UPLOAD_GAP_MS})`
    ),
    ...(fromFold === toFold
      ? []
      : [
          check(
            db,
            'NAME_TAKEN',
            any([usedByDir(folderId, toFold), usedByFile(folderId, toFold)])
          )
        ]),
    check(db, 'PATH_TOO_LONG', any(longer)),
    statement(
      db,
      sql`UPDATE files SET path = ${moved(PATH)}, path_fold = ${movedFold}, renamed_from = ${moved(sql.raw('renamed_from'))}
        WHERE ${below(folderId, fromFold)}`
    ),
    statement(
      db,
      sql`UPDATE uploads SET path = ${moved(PATH)}, path_fold = ${movedFold}, client_path = ${moved(sql.raw('client_path'))}
        WHERE ${below(folderId, fromFold)}`
    ),
    statement(
      db,
      sql`UPDATE folder_dirs SET path = ${moved(PATH)}, path_fold = ${movedFold} WHERE ${below(folderId, fromFold)}`
    ),
    statement(
      db,
      sql`UPDATE folder_dirs SET path = ${to}, path_fold = ${toFold} WHERE folder_id = ${folderId} AND path_fold = ${fromFold}`
    ),
    keepDirs(db, folderId, [dirName(from)])
  ])
}

/** Moves files into the folder `to` ("" = top level). Ids that are gone are ignored. */
export async function moveFiles(
  db: Db,
  folderId: string,
  fileIds: readonly string[],
  to: string
): Promise<void> {
  const ids = JSON.stringify(fileIds)
  const dir = to && `${to}/`
  const dirFold = foldPath(dir)
  const target = sql.raw('moving.target')
  const source = sql.raw('source.fold')

  const selected = sql`folder_id = ${folderId} AND id IN ${inJson(ids)} AND ${dirOf(FOLD)} <> ${dirFold}`

  await db.$client.batch([
    ...(to === ''
      ? []
      : [
          check(
            db,
            'DIR_NOT_FOUND',
            sql`NOT ${dirExists(folderId, foldPath(to))}`
          )
        ]),
    check(
      db,
      'PATH_TOO_LONG',
      sql`EXISTS (SELECT 1 FROM files WHERE ${selected} AND ${tooLong(sql`(${dir} || ${baseOf(PATH)})`)})`
    ),
    check(
      db,
      'NAME_TAKEN',
      sql`EXISTS (SELECT 1 FROM (SELECT ${dirFold} || ${baseOf(FOLD)} AS target FROM files WHERE ${selected}) moving
          WHERE ${usedByDir(folderId, target)} OR ${usedByFile(folderId, target)})
        OR (SELECT COUNT(*) > COUNT(DISTINCT ${baseOf(FOLD)}) FROM files WHERE ${selected})`
    ),
    statement(
      db,
      sql`INSERT OR IGNORE INTO folder_dirs (folder_id, path, path_fold)
        SELECT ${folderId}, source.path, source.fold
        FROM (SELECT DISTINCT rtrim(${dirOf(PATH)}, '/') AS path, rtrim(${dirOf(FOLD)}, '/') AS fold
              FROM files WHERE ${selected} AND instr(path, '/') > 0) source
        WHERE NOT EXISTS (SELECT 1 FROM files WHERE ${below(folderId, source)} AND id NOT IN ${inJson(ids)})
          AND NOT ${hasBelow('folder_dirs', folderId, source)}`
    ),
    statement(
      db,
      sql`UPDATE files SET path = ${dir} || ${baseOf(PATH)}, path_fold = ${dirFold} || ${baseOf(FOLD)},
          renamed_from = ${dir} || ${baseOf(sql.raw('renamed_from'))}
        WHERE ${selected}`
    )
  ])
}

/**
 * Deletes the given files of the folder `path`, and once no file is left in it, the folder itself with its
 * unfinished uploads. Triggers queue the R2 side. Returns the R2 keys of the deleted files and how many
 * files are left.
 */
export async function deleteDir(
  db: Db,
  folderId: string,
  path: string,
  fileIds: readonly string[],
  now: number
): Promise<{ r2Keys: string[]; remaining: number }> {
  const fold = foldPath(path)
  const emptied = sql`NOT ${hasBelow('files', folderId, fold)}`

  const [, deleted, , , , , left] = await db.$client.batch([
    checkBusy(db, folderId, fold, now),
    statement(
      db,
      sql`DELETE FROM files WHERE ${below(folderId, fold)} AND id IN ${inJson(JSON.stringify(fileIds))} RETURNING r2_key AS key`
    ),
    statement(
      db,
      sql`DELETE FROM uploads WHERE ${below(folderId, fold)} AND ${emptied}`
    ),
    statement(
      db,
      sql`DELETE FROM folder_dirs WHERE ${below(folderId, fold)} AND ${emptied}`
    ),
    statement(
      db,
      sql`DELETE FROM folder_dirs WHERE folder_id = ${folderId} AND path_fold = ${fold} AND ${emptied}`
    ),
    keepDirs(db, folderId, [dirName(path)]),
    statement(
      db,
      sql`SELECT COUNT(*) AS count FROM files WHERE ${below(folderId, fold)}`
    )
  ])

  return {
    r2Keys: (deleted!.results as { key: string }[]).map((r) => r.key),
    remaining: (left!.results as { count: number }[])[0]!.count
  }
}
