/**
 * Hashing Web Worker: hash-wasm SHA-256, CRC-32 and per-part MD5, streamed per part.
 * Logic lives in hash-core.ts; this file wires hash-wasm and the worker global.
 * Protocol: hash-protocol.ts + the flow-control extension in hash-flow.ts.
 */
import { createCRC32, createMD5, createSHA256 } from "hash-wasm";
import type { HashResponse } from "./hash-protocol";
import type { WorkerRequest } from "./hash-flow";
import { createHashCore } from "./hash-core";

// Typed minimally so this file compiles under the DOM lib (no "webworker" lib conflicts).
const scope = self as unknown as {
  onmessage: ((ev: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(msg: HashResponse, transfer?: Transferable[]): void;
};

const core = createHashCore(
  {
    sha256: () => createSHA256(),
    crc32: () => createCRC32(),
    md5: () => createMD5(),
  },
  // Messages carry only hex strings and saved states of a few hundred bytes, so cloning is cheap.
  // Part bytes never cross the worker boundary: the worker reads Blob slices itself.
  (msg) => scope.postMessage(msg),
);

scope.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  core.handle(ev.data);
};
