import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { crc32 } from 'node:zlib'

export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex')
}

export function md5Hex(data: Uint8Array): string {
  return createHash('md5').update(data).digest('hex')
}

export function crc32Of(data: Uint8Array): number {
  return crc32(data) >>> 0
}

/** Streams a file through SHA-256 (bounded memory). */
export async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256')

  for await (const chunk of createReadStream(file, {
    highWaterMark: 1 << 20
  })) {
    hash.update(chunk as Buffer)
  }

  return hash.digest('hex')
}
