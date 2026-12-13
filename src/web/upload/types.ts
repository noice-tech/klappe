/**
 * Upload engine public interface. The UI depends ONLY on this file and
 * src/web/upload/index.ts exports.
 */
import type { AnyErrorCode, FileDto, IncompleteUploadDto } from "../../shared/api";

/** One file chosen by the user, with its canonical relative path (src/shared/paths.ts). */
export interface UploadSource {
  file: File;
  /** canonicalizeClientPath(fullPath | webkitRelativePath | name) */
  clientPath: string;
}

export type FileUploadStatus =
  | "queued" // waiting for a slot
  | "hashing" // reading the file to compute fingerprints / whole-file hash (no network)
  | "uploading" // sending parts
  | "finishing" // complete call in flight
  | "done" // stored on the server (see `renamed`)
  | "skipped" // identical file already on the server
  | "paused" // engine paused by the user
  | "retrying" // waiting for backoff / connectivity
  | "error" // gave up; `error` says why; retryFile() can restart it
  | "cancelled"; // user cancelled; server session aborted

export interface FileUploadState {
  /** Stable key for this file in the engine (clientPath + size + lastModified). */
  key: string;
  clientPath: string;
  /** Server-assigned target path (after init); differs from clientPath when renamed. */
  targetPath: string | null;
  renamed: boolean;
  /** Resumed an unfinished upload found on the server. */
  resumed: boolean;
  size: number;
  /** Bytes confirmed by the server (done parts) + bytes of parts currently in flight (progress events). */
  sentBytes: number;
  /** Bytes the server already had before this session started (not retransmitted). */
  skippedBytes: number;
  /** Bytes hashed so far (for the "hashing" status). */
  hashedBytes: number;
  status: FileUploadStatus;
  error: AnyErrorCode | null;
  uploadId: string | null;
  /** Filled when status === "done" | "skipped". */
  file: FileDto | null;
}

export interface UploadSnapshot {
  files: readonly FileUploadState[];
  totalBytes: number;
  /** Includes skipped/resumed bytes, so progress = sentBytes / totalBytes. */
  sentBytes: number;
  /** Smoothed over the last ~10 s of network bytes only. */
  bytesPerSecond: number;
  /** null while unknown / paused. */
  etaSeconds: number | null;
  /** Any file not in a final state (done/skipped/error/cancelled). */
  active: boolean;
  paused: boolean;
  online: boolean;
}

export interface UploadEngineOptions {
  /** Share code. */
  code: string;
  /** Called once per file that becomes available (done or skipped) — UI refreshes the file list. */
  onFileReady?: (file: FileDto) => void;
  /** Called when the server says the link is gone (LINK_INVALID) — UI shows the expired page. */
  onLinkInvalid?: () => void;
  /**
   * The current `ShareViewDto.incompleteUploads`, if the UI already has the share view (it holds the part
   * size of an existing session). Returning null (or omitting the option) makes the engine fetch the view
   * itself, once.
   */
  getIncompleteUploads?: () => IncompleteUploadDto[] | null;
  fileConcurrency?: number;
  partConcurrency?: number;
}

export interface UploadEngine {
  /** Queue files. Duplicates (same key) already in the engine are ignored. */
  add(sources: UploadSource[]): void;
  pause(): void;
  resume(): void;
  /** Cancel one file; aborts its server session (DELETE) if one exists. */
  cancelFile(key: string): Promise<void>;
  /** Restart a file in status "error". */
  retryFile(key: string): void;
  /** Remove finished (done/skipped/cancelled) rows from the snapshot. */
  clearFinished(): void;
  subscribe(listener: (snapshot: UploadSnapshot) => void): () => void;
  getSnapshot(): UploadSnapshot;
  /** Stop everything (page leave). */
  dispose(): void;
}
