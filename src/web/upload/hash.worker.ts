/** Hashes one part per message: MD5 (R2 checks it) and CRC-32 (for ZIP downloads). */
import { createCRC32, createMD5 } from 'hash-wasm'

export interface HashRequest {
  id: number
  blob: Blob
}

export type HashResponse =
  | { id: number; md5: string; crc32: number }
  | { id: number; error: string }

// EXTERNAL: typed minimally so this file compiles under the DOM lib without the "webworker" lib.
const scope = self as unknown as {
  onmessage: ((ev: MessageEvent<HashRequest>) => void) | null
  postMessage(msg: HashResponse): void
}

scope.onmessage = async ({ data: { id, blob } }) => {
  try {
    const [md5, crc] = await Promise.all([createMD5(), createCRC32()])
    const reader = blob.stream().getReader()

    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      md5.update(r.value)
      crc.update(r.value)
    }

    scope.postMessage({
      id,
      md5: md5.digest(),
      crc32: parseInt(crc.digest(), 16)
    })
  } catch (e) {
    scope.postMessage({ id, error: e instanceof Error ? e.name : String(e) })
  }
}
