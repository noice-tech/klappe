/**
 * Builds a directory tree from the flat lists of files and of folders without files, for the share page.
 * Folders are the same when their folded paths are, as on the server; the first spelling names them.
 * Directory sizes, file counts and the newest upload time are aggregated bottom-up.
 */
import type { FileDto } from '../../shared/api'
import { baseName, dirName, foldPath } from '../../shared/paths'

export interface DirNode {
  /** Last segment ("" for the root). */
  name: string
  /** Full directory path without trailing slash ("" for the root). */
  path: string
  dirs: DirNode[]
  files: FileDto[]
  /** Total bytes of all files below this directory. */
  size: number
  /** Number of files below this directory (recursive). */
  fileCount: number
  /** Newest createdAt below this directory. */
  latest: number
}

function newDir(name: string, path: string): DirNode {
  return { name, path, dirs: [], files: [], size: 0, fileCount: 0, latest: 0 }
}

const collators = new Map<string, Intl.Collator>()

function collator(locale: string): Intl.Collator {
  let c = collators.get(locale)

  if (!c) {
    c = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' })
    collators.set(locale, c)
  }

  return c
}

/** Display order inside a directory: sub-directories first, then files, both in natural order. */
export function buildTree(
  files: readonly FileDto[],
  emptyDirs: readonly string[],
  locale: string
): DirNode {
  const root = newDir('', '')
  /** By path as spelled, and by folded path. */
  const dirs = new Map<string, DirNode>([['', root]])

  const getDir = (path: string): DirNode => {
    let d = dirs.get(path)

    if (d) {
      return d
    }

    const fold = foldPath(path)
    d = dirs.get(fold)

    if (!d) {
      const parent = getDir(dirName(path))
      const name = baseName(path)
      d = newDir(name, parent.path ? `${parent.path}/${name}` : name)
      parent.dirs.push(d)
      dirs.set(fold, d)
    }

    dirs.set(path, d)

    return d
  }

  for (const dir of emptyDirs) {
    getDir(dir)
  }

  for (const f of files) {
    getDir(dirName(f.path)).files.push(f)
  }

  const coll = collator(locale)

  const finish = (d: DirNode): void => {
    d.dirs.sort((a, b) => coll.compare(a.name, b.name))
    d.files.sort((a, b) => coll.compare(baseName(a.path), baseName(b.path)))
    let size = 0
    let count = 0
    let latest = 0

    for (const sub of d.dirs) {
      finish(sub)
      size += sub.size
      count += sub.fileCount

      if (sub.latest > latest) {
        latest = sub.latest
      }
    }

    for (const f of d.files) {
      size += f.size
      count++

      if (f.createdAt > latest) {
        latest = f.createdAt
      }
    }

    d.size = size
    d.fileCount = count
    d.latest = latest
  }

  finish(root)

  return root
}

/** The folder at `path` ("" = root), or null. */
export function dirAt(root: DirNode, path: string): DirNode | null {
  let node: DirNode | undefined = root

  for (const seg of path === '' ? [] : foldPath(path).split('/')) {
    node = node?.dirs.find((d) => foldPath(d.name) === seg)
  }

  return node ?? null
}

/** Every file below `dir`. */
export const filesIn = (dir: DirNode | null): FileDto[] =>
  dir ? [...dir.dirs.flatMap(filesIn), ...dir.files] : []

/** The ones the viewer may delete. */
export const deletableFiles = (dir: DirNode): FileDto[] =>
  filesIn(dir).filter((f) => f.canDelete)

/** All directory paths in the tree, in display order. */
export function allDirPaths(root: DirNode): string[] {
  const out: string[] = []

  const walk = (d: DirNode) => {
    for (const sub of d.dirs) {
      out.push(sub.path)
      walk(sub)
    }
  }

  walk(root)

  return out
}
