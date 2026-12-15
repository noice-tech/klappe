/**
 * Collecting files from drops and file inputs.
 */
import type { UploadSource } from './types'
import {
  sourcesFromFiles,
  unreadableSource,
  walkEntries,
  type WalkEntry
} from './collect-walk'

/**
 * Collect files from a drop. MUST be called synchronously inside the `drop` handler: every
 * `webkitGetAsEntry()` (and the getAsFile() fallback) is taken before the first await, because the
 * drag data store is inaccessible after the event returns. Directories are then walked
 * asynchronously with repeated readEntries() calls.
 */
export function collectFromDataTransfer(
  dt: DataTransfer
): Promise<UploadSource[]> {
  const entries: WalkEntry[] = []
  const looseFiles: File[] = []
  const failed: string[] = []
  const items = dt.items

  if (items && items.length > 0) {
    for (let i = 0; i < items.length; i++) {
      const item = items[i]!

      if (item.kind !== 'file') {
        continue
      }

      const entry =
        typeof item.webkitGetAsEntry === 'function'
          ? item.webkitGetAsEntry()
          : null

      if (entry) {
        entries.push(entry as unknown as WalkEntry)
        continue
      }

      const file = item.getAsFile()

      if (file) {
        looseFiles.push(file)
      } else {
        failed.push(`item-${i + 1}`)
      }
    }
  } else if (dt.files) {
    for (let i = 0; i < dt.files.length; i++) {
      looseFiles.push(dt.files[i]!)
    }
  }

  return walkEntries(entries).then((walked) => {
    const out = walked.slice()
    const seen = new Set(out.map((s) => s.clientPath))

    for (const s of sourcesFromFiles(looseFiles)) {
      if (!seen.has(s.clientPath)) {
        seen.add(s.clientPath)
        out.push(s)
      }
    }

    for (const name of failed) {
      out.push(unreadableSource(name))
    }

    return out
  })
}

/** Collect from <input type=file> (with or without webkitdirectory). */
export function collectFromFileList(files: FileList): UploadSource[] {
  return sourcesFromFiles(Array.from(files))
}
