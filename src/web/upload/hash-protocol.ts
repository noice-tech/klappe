/**
 * Message protocol between the upload engine and src/web/upload/hash.worker.ts.
 * The worker owns hash-wasm instances; buffers are transferred (not copied).
 */
export type HashRequest =
  /**
   * One-shot SHA-256 of a slice (fingerprints: first/last part). `crc32: true` also returns the CRC-32
   * (single-part files: the slice is the whole file, so init can carry sha256 + crc32 at once).
   */
  | { type: 'sha256-slice'; id: number; blob: Blob; crc32?: boolean }
  /** Start a sequential whole-file pass; the worker reads `file` part by part. */
  | {
      type: 'file-start'
      id: number
      file: File
      partSize: number
      fromPart?: number
      state?: SavedHashState
    }
  | { type: 'file-cancel'; id: number }

export interface SavedHashState {
  /** hash-wasm save() output for SHA-256 and CRC-32 after `partsHashed` parts. Same hash-wasm version only. */
  sha256: Uint8Array
  crc32: Uint8Array
  partsHashed: number
}

export type HashResponse =
  | { type: 'sha256-slice'; id: number; sha256: string; crc32?: number }
  /** Emitted for every part in order (part hash + resumable state after this part). */
  /** `md5` is the part's MD5: R2 returns it as the part ETag, so the Worker can check what R2 stored. */
  | {
      type: 'part'
      id: number
      partNumber: number
      sha256: string
      md5: string
      state: SavedHashState
      hashedBytes: number
    }
  | { type: 'file-done'; id: number; sha256: string; crc32: number }
  | {
      type: 'error'
      id: number
      code: 'FILE_CHANGED' | 'FILE_UNREADABLE' | 'UNKNOWN'
      message: string
    }
