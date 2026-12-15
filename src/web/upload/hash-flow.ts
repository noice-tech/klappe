/**
 * Flow-control extension of the hash worker protocol. The frozen protocol in
 * hash-protocol.ts has no way to pause a whole-file pass or to bound how far it reads ahead of the
 * uploads (no more than 2 parts hashed ahead). This adds one
 * message, used only between hash-client.ts and hash.worker.ts:
 *
 *   { type: "file-credit", id, maxPart }  — the pass may start reading part n only when n ≤ maxPart.
 *
 * `file-start` may carry an initial `maxPart` (absent = unlimited, i.e. plain contract behaviour).
 * The limit is absolute and may go down (pause sets it to the last hashed part).
 */
import type { HashRequest } from './hash-protocol'

export interface FileCreditRequest {
  type: 'file-credit'
  id: number
  maxPart: number
}

export type FileStartRequest = Extract<HashRequest, { type: 'file-start' }> & {
  maxPart?: number
}

export type WorkerRequest =
  | Exclude<HashRequest, { type: 'file-start' }>
  | FileStartRequest
  | FileCreditRequest
