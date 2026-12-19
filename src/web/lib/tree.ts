/**
 * Builds a directory tree from a flat, path-sorted file list for the FileTree component.
 * Directory sizes, file counts and the newest upload time are aggregated bottom-up.
 */
import type { FileDto } from '../../shared/api'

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
export function buildTree(files: readonly FileDto[], locale: string): DirNode {
  const root = newDir('', '')
  const dirs = new Map<string, DirNode>([['', root]])

  const getDir = (path: string): DirNode => {
    let d = dirs.get(path)

    if (d) {
      return d
    }

    const slash = path.lastIndexOf('/')
    const parent = getDir(slash < 0 ? '' : path.slice(0, slash))
    d = newDir(slash < 0 ? path : path.slice(slash + 1), path)
    parent.dirs.push(d)
    dirs.set(path, d)

    return d
  }

  for (const f of files) {
    const slash = f.path.lastIndexOf('/')
    getDir(slash < 0 ? '' : f.path.slice(0, slash)).files.push(f)
  }

  const coll = collator(locale)

  const finish = (d: DirNode): void => {
    d.dirs.sort((a, b) => coll.compare(a.name, b.name))
    d.files.sort((a, b) => coll.compare(baseOf(a.path), baseOf(b.path)))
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

function baseOf(path: string): string {
  const i = path.lastIndexOf('/')

  return i < 0 ? path : path.slice(i + 1)
}

/** Files below `dir` (recursive) that the viewer may delete. */
export function deletableFiles(dir: DirNode): FileDto[] {
  return [
    ...dir.dirs.flatMap(deletableFiles),
    ...dir.files.filter((f) => f.canDelete)
  ]
}

/** All directory paths in the tree (used to expand/collapse everything). */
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
