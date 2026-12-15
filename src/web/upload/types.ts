/**
 * Upload engine public interface. The UI depends ONLY on this file and
 * src/web/upload/index.ts exports.
 */
import type {
  AnyErrorCode,
  FileDto,
  IncompleteUploadDto
} from '../../shared/api'

/** One file chosen by the user, with its canonical relative path (src/shared/paths.ts). */
export interface UploadSource {
  file: File
  /** canonicalizeClientPath(fullPath | webkitRelativePath | name) */
  clientPath: string
}

/**
 * `hashing` reads the file locally (no network), `finishing` waits for the complete call,
 * `retrying` waits for backoff or connectivity, `error` can restart via retryFile().
 */
export type FileUploadStatus =
  | 'queued'
  | 'hashing'
  | 'uploading'
  | 'finishing'
  | 'done'
  | 'skipped'
  | 'paused'
  | 'retrying'
  | 'error'
  | 'cancelled'

export interface FileUploadState {
  /** Stable key for this file in the engine (clientPath + size + lastModified). */
  key: string
  clientPath: string
  /** Server-assigned target path (after init); differs from clientPath when renamed. */
  targetPath: string | null
  renamed: boolean
  /** Resumed an unfinished upload found on the server. */
  resumed: boolean
  size: number
  /** Bytes confirmed by the server (done parts) + bytes of parts currently in flight (progress events). */
  sentBytes: number
  /** Bytes the server already had before this session started (not retransmitted). */
  skippedBytes: number
  /** Bytes hashed so far (for the "hashing" status). */
  hashedBytes: number
  status: FileUploadStatus
  error: AnyErrorCode | null
  uploadId: string | null
  /** Filled when status === "done" | "skipped". */
  file: FileDto | null
}

export interface UploadSnapshot {
  files: readonly FileUploadState[]
  totalBytes: number
  /** Includes skipped/resumed bytes, so progress = sentBytes / totalBytes. */
  sentBytes: number
  /** Smoothed over the last ~10 s of network bytes only. */
  bytesPerSecond: number
  /** null while unknown / paused. */
  etaSeconds: number | null
  /** Any file not in a final state (done/skipped/error/cancelled). */
  active: boolean
  paused: boolean
  online: boolean
}

export interface UploadEngineOptions {
  /** Share code. */
  code: string
  /** Called once per file that becomes available (done or skipped) — UI refreshes the file list. */
  onFileReady?: (file: FileDto) => void
  /** Called when the server says the link is gone (LINK_INVALID) — UI shows the expired page. */
  onLinkInvalid?: () => void
  /**
   * The current `ShareViewDto.incompleteUploads`, if the UI already has the share view (it holds the part
   * size of an existing session). Returning null (or omitting the option) makes the engine fetch the view
   * itself, once.
   */
  getIncompleteUploads?: () => IncompleteUploadDto[] | null
  fileConcurrency?: number
  partConcurrency?: number
}

export interface UploadEngine {
  /** Queue files. Duplicates (same key) already in the engine are ignored. */
  add(sources: UploadSource[]): void
  pause(): void
  resume(): void
  /** Cancel one file; aborts its server session (DELETE) if one exists. */
  cancelFile(key: string): Promise<void>
  /** Restart a file in status "error". */
  retryFile(key: string): void
  /** Remove finished (done/skipped/cancelled) rows from the snapshot. */
  clearFinished(): void
  subscribe(listener: (snapshot: UploadSnapshot) => void): () => void
  getSnapshot(): UploadSnapshot
  /** Stop everything (page leave). */
  dispose(): void
}
