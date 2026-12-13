/**
 * Interfaces between the upload engine and its browser-specific adapters.
 * engine.ts depends only on these, so it runs (and is tested) without XHR, Workers or IndexedDB.
 * index.ts wires the real adapters: hash-client.ts, xhr.ts, cache.ts.
 */
import type {
  CompleteUploadRequest,
  CompleteUploadResponse,
  InitUploadRequest,
  InitUploadResponse,
  PartUploadResponse,
  ShareViewDto,
  UploadSessionDto,
} from "../../shared/api";
import type { SavedHashState } from "./hash-protocol";

export type HashFailureCode = "FILE_CHANGED" | "FILE_UNREADABLE" | "UNKNOWN";

export class HashFailure extends Error {
  constructor(
    readonly code: HashFailureCode,
    message: string,
  ) {
    super(message);
    this.name = "HashFailure";
  }
}

export interface PartHashEvent {
  partNumber: number;
  sha256: string;
  md5: string;
  state: SavedHashState;
  hashedBytes: number;
}

export interface HashPass {
  /** Allow the pass to read parts up to `maxPart` (absolute; may go down to pause it). */
  setCredit(maxPart: number): void;
  /** Stop the pass; `done` then never settles with a result (it rejects with an AbortError). */
  cancel(): void;
  /** Whole-file result. Rejects with HashFailure on read errors. */
  readonly done: Promise<{ sha256: string; crc32: number }>;
}

export interface HashService {
  sha256Slice(blob: Blob, crc32: boolean): Promise<{ sha256: string; crc32?: number }>;
  startPass(opts: {
    file: File;
    partSize: number;
    state?: SavedHashState;
    maxPart: number;
    onPart: (ev: PartHashEvent) => void;
  }): HashPass;
  dispose(): void;
}

export interface PartPutRequest {
  code: string;
  uploadId: string;
  partNumber: number;
  body: Blob;
  sha256: string;
  /** Multipart parts only (X-Part-Md5): the Worker compares it with R2's part ETag. */
  md5?: string;
  clientId: string;
  /** Single-part sessions only (X-File-Crc32). */
  crc32?: number;
  timeoutMs: number;
  /** Abort (as a network error) when neither upload progress nor the response moved for this long. */
  stallTimeoutMs?: number;
  /** Cumulative bytes handed to the network for this request. */
  onProgress: (loaded: number) => void;
  signal: AbortSignal;
}

/** Throws ApiClientError (status 0 = network/timeout) or an AbortError DOMException when aborted. */
export type PartPutter = (req: PartPutRequest) => Promise<PartUploadResponse>;

/** JSON endpoints used by the engine (src/web/lib/api-client.ts `api` satisfies this). */
export interface UploadApi {
  share(code: string, signal?: AbortSignal): Promise<ShareViewDto>;
  initUpload(code: string, body: InitUploadRequest, signal?: AbortSignal): Promise<InitUploadResponse>;
  uploadStatus(code: string, id: string, signal?: AbortSignal): Promise<UploadSessionDto>;
  completeUpload(code: string, id: string, body: CompleteUploadRequest, signal?: AbortSignal): Promise<CompleteUploadResponse>;
  abortUpload(code: string, id: string): Promise<void>;
}

export interface CachedHashState {
  partSize: number;
  size: number;
  state: SavedHashState;
}

/** IndexedDB convenience cache. Every method is best effort and never throws. */
export interface HashStateCache {
  load(uploadId: string): Promise<CachedHashState | null>;
  save(uploadId: string, entry: CachedHashState): Promise<void>;
  remove(uploadId: string): Promise<void>;
}

export interface Connectivity {
  isOnline(): boolean;
  /** Called on every online/offline change. Returns an unsubscribe function. */
  subscribe(listener: (online: boolean) => void): () => void;
}

export interface EngineTiming {
  baseDelayMs: number;
  maxDelayMs: number;
  maxAttemptsPerPart: number;
  inProgressRetryMs: number;
  inProgressMaxWaitMs: number;
  partRequestTimeoutMs: number;
  /** Part PUT progress-stall watchdog (see PartPutRequest.stallTimeoutMs). */
  partStallTimeoutMs: number;
  /** Timeout of one JSON request (init/status/complete); a timeout counts as a network error. */
  jsonRequestTimeoutMs: number;
  /** Min interval between status refreshes of one file triggered by part network errors. */
  statusRefreshMinIntervalMs: number;
  /** Gap between engine ticks that indicates sleep/suspend (in-flight requests are then reset). */
  sleepGapMs: number;
  /** Snapshot notifications are coalesced to at most one per this interval. */
  publishIntervalMs: number;
}

export interface EngineDeps {
  api: UploadApi;
  putPart: PartPutter;
  hasher: HashService;
  cache: HashStateCache;
  connectivity: Connectivity;
  timing?: Partial<EngineTiming>;
  now?: () => number;
  random?: () => number;
  /** Random id sent as X-Upload-Client. */
  clientId?: string;
}
