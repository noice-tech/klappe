/**
 * Download engine public interface.
 */
import type { AnyErrorCode, FileDto, ZipManifestDto } from '../../shared/api'

export interface DownloadSelection {
  /** Share code. */
  code: string
  /** "" = whole folder, else directory path (no trailing slash) — files under it are included. */
  prefix: string
  /** Completed files from ShareViewDto (the engine filters by prefix). */
  files: readonly FileDto[]
  /** ShareViewDto.dirs; those without anything in them are created empty. */
  dirs: readonly string[]
  /** Name of the directory created inside the picked directory (folder name, or last prefix segment). */
  rootName: string
}

export type FileDownloadStatus =
  | 'queued'
  | 'checking'
  | 'skipped'
  | 'downloading'
  | 'committing'
  | 'done'
  | 'retrying'
  | 'error'
  | 'cancelled'

export interface FileDownloadState {
  fileId: string
  /** Path relative to rootName. */
  relPath: string
  size: number
  /** Bytes present on disk (committed + uncommitted) for this file. */
  writtenBytes: number
  /** Bytes that were already on disk before this run (not re-downloaded). */
  resumedFromBytes: number
  status: FileDownloadStatus
  error: AnyErrorCode | null
}

export interface DownloadSnapshot {
  files: readonly FileDownloadState[]
  totalBytes: number
  writtenBytes: number
  bytesPerSecond: number
  etaSeconds: number | null
  active: boolean
  paused: boolean
}

export interface DirectoryDownloadEngine {
  pause(): void
  resume(): void
  cancel(): void
  subscribe(listener: (s: DownloadSnapshot) => void): () => void
  getSnapshot(): DownloadSnapshot
}

export interface ZipChoice {
  manifest: ZipManifestDto
}
