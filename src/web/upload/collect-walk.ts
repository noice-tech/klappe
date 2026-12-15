/**
 * Folder walking for drag & drop, written against minimal structural types of
 * the (callback-based) File and Directory Entries API so it is unit-testable without a browser.
 * collect.ts adapts real DataTransfer entries to these types.
 */
import {
  canonicalizeClientPath,
  isIgnoredFileName,
  baseName
} from '../../shared/paths'
import type { UploadSource } from './types'

export interface WalkFileEntry {
  isFile: true
  isDirectory: false
  name: string
  fullPath: string
  file(success: (file: File) => void, error?: (err: unknown) => void): void
}

export interface WalkDirectoryReader {
  readEntries(
    success: (entries: WalkEntry[]) => void,
    error?: (err: unknown) => void
  ): void
}

export interface WalkDirectoryEntry {
  isFile: false
  isDirectory: true
  name: string
  fullPath: string
  createReader(): WalkDirectoryReader
}

export type WalkEntry = WalkFileEntry | WalkDirectoryEntry

/**
 * Sources whose File is a placeholder for an entry that could not be read. The engine turns them
 * into FILE_UNREADABLE rows instead of uploading them (never silently dropped).
 */
const unreadable = new WeakSet<File>()

export function isUnreadableSource(source: UploadSource): boolean {
  return unreadable.has(source.file)
}

export function unreadableSource(path: string): UploadSource {
  const clientPath = canonicalizeClientPath(path) || 'unreadable'

  const placeholder = new File([], baseName(clientPath) || 'unreadable', {
    lastModified: 0
  })

  unreadable.add(placeholder)

  return { file: placeholder, clientPath }
}

function entryPath(entry: { fullPath: string; name: string }): string {
  return entry.fullPath && entry.fullPath !== '/' ? entry.fullPath : entry.name
}

function readFile(entry: WalkFileEntry): Promise<File> {
  return new Promise((resolve, reject) => {
    try {
      entry.file(resolve, reject)
    } catch (e) {
      reject(e)
    }
  })
}

function readBatch(reader: WalkDirectoryReader): Promise<WalkEntry[]> {
  return new Promise((resolve, reject) => {
    try {
      reader.readEntries(resolve, reject)
    } catch (e) {
      reject(e)
    }
  })
}

/** All children of a directory: call readEntries() on the same reader until it returns []. */
async function readAll(dir: WalkDirectoryEntry): Promise<WalkEntry[]> {
  const reader = dir.createReader()
  const out: WalkEntry[] = []

  for (;;) {
    const batch = await readBatch(reader)

    if (batch.length === 0) {
      return out
    }

    for (const e of batch) {
      out.push(e)
    }
  }
}

/**
 * Walk the given top-level entries depth-first. Ignored OS junk (isIgnoredFileName) is skipped,
 * directories with an ignored-looking name are still walked. Unreadable files or directories become
 * placeholder sources (see unreadableSource). Output is in walk order; duplicates by clientPath are
 * dropped (the same entry dropped twice).
 */
export async function walkEntries(
  roots: readonly WalkEntry[]
): Promise<UploadSource[]> {
  const out: UploadSource[] = []
  const seen = new Set<string>()

  const push = (s: UploadSource) => {
    if (seen.has(s.clientPath)) {
      return
    }

    seen.add(s.clientPath)
    out.push(s)
  }

  // Explicit stack instead of recursion: camera cards can nest deep and hold thousands of entries.
  const stack: WalkEntry[] = [...roots].reverse()

  while (stack.length > 0) {
    const entry = stack.pop()!

    if (entry.isFile) {
      if (isIgnoredFileName(entry.name)) {
        continue
      }

      const path = canonicalizeClientPath(entryPath(entry))

      if (!path) {
        continue
      }

      try {
        const file = await readFile(entry)
        push({ file, clientPath: path })
      } catch {
        push(unreadableSource(path))
      }
    } else if (entry.isDirectory) {
      let children: WalkEntry[]

      try {
        children = await readAll(entry)
      } catch {
        push(unreadableSource(entryPath(entry)))
        continue
      }

      for (let i = children.length - 1; i >= 0; i--) {
        stack.push(children[i]!)
      }
    }
  }

  return out
}

/** <input type=file> with or without webkitdirectory: paths from webkitRelativePath || name. */
export function sourcesFromFiles(files: Iterable<File>): UploadSource[] {
  const out: UploadSource[] = []
  const seen = new Set<string>()

  for (const file of files) {
    const rel =
      (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name

    const clientPath = canonicalizeClientPath(rel)

    if (!clientPath || isIgnoredFileName(baseName(clientPath))) {
      continue
    }

    if (seen.has(clientPath)) {
      continue
    }

    seen.add(clientPath)
    out.push({ file, clientPath })
  }

  return out
}
