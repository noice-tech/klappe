/**
 * Hash worker logic, independent of hash-wasm and of the worker global so it
 * can be unit-tested. hash.worker.ts plugs in hash-wasm hashers and `postMessage`.
 *
 * - `sha256-slice`: one-shot SHA-256 (+ optional CRC-32) of a Blob, streamed.
 * - `file-start`: sequential whole-file pass. For each part it streams the part's bytes once into
 *   four hashers (per-part SHA-256 and MD5, whole-file SHA-256, whole-file CRC-32) and emits `part`
 *   with the part hashes and the resumable whole-file state, then `file-done`. Memory: only the stream's current
 *   chunk is held, never a whole part or file (100 GB files are fine).
 * - `file-credit` (hash-flow.ts): bounds how far a pass may read; `file-cancel` stops it silently.
 */
import type { HashResponse, SavedHashState } from './hash-protocol'
import type { FileStartRequest, WorkerRequest } from './hash-flow'
import { readErrorCode } from './policy'

/** The subset of hash-wasm's IHasher used here. */
export interface IncrementalHasher {
  init(): unknown
  update(data: Uint8Array): unknown
  digest(outputType: 'hex'): string
  save(): Uint8Array
  load(state: Uint8Array): unknown
}

export interface HasherFactory {
  sha256(): Promise<IncrementalHasher>
  crc32(): Promise<IncrementalHasher>
  md5(): Promise<IncrementalHasher>
}

type Post = (msg: HashResponse) => void

class ReadFailure extends Error {
  constructor(
    readonly code: 'FILE_CHANGED' | 'FILE_UNREADABLE',
    message: string
  ) {
    super(message)
  }
}

class Cancelled extends Error {}

interface Job {
  cancelled: boolean
  credit: number
  wake: (() => void) | null
}

/** CRC-32 hex digest (big-endian value) → unsigned integer. */
export function crcHexToNumber(hex: string): number {
  return Number.parseInt(hex, 16) >>> 0
}

class Pool {
  private free: IncrementalHasher[] = []
  constructor(private readonly make: () => Promise<IncrementalHasher>) {}
  async acquire(): Promise<IncrementalHasher> {
    const h = this.free.pop() ?? (await this.make())
    h.init()

    return h
  }
  release(h: IncrementalHasher): void {
    if (this.free.length < 8) {
      this.free.push(h)
    }
  }
}

async function streamInto(
  blob: Blob,
  sinks: IncrementalHasher[],
  job: Job | null
): Promise<number> {
  let reader: ReadableStreamDefaultReader<Uint8Array>

  try {
    reader = (blob.stream() as ReadableStream<Uint8Array>).getReader()
  } catch (e) {
    throw new ReadFailure(readErrorCode(e), String((e as Error)?.message ?? e))
  }

  let total = 0

  try {
    for (;;) {
      if (job?.cancelled) {
        void reader.cancel().catch(() => undefined)
        throw new Cancelled()
      }

      let chunk: ReadableStreamReadResult<Uint8Array>

      try {
        chunk = await reader.read()
      } catch (e) {
        throw new ReadFailure(
          readErrorCode(e),
          String((e as Error)?.message ?? e)
        )
      }

      if (chunk.done) {
        break
      }

      const bytes = chunk.value
      total += bytes.byteLength

      for (const s of sinks) {
        s.update(bytes)
      }
    }
  } finally {
    try {
      reader.releaseLock()
    } catch {
      /* already released */
    }
  }

  if (total !== blob.size) {
    throw new ReadFailure(
      'FILE_CHANGED',
      `read ${total} bytes, expected ${blob.size}`
    )
  }

  return total
}

export function createHashCore(
  factory: HasherFactory,
  post: Post
): { handle(msg: WorkerRequest): void } {
  const shaPool = new Pool(() => factory.sha256())
  const crcPool = new Pool(() => factory.crc32())
  const md5Pool = new Pool(() => factory.md5())
  const jobs = new Map<number, Job>()

  const fail = (id: number, e: unknown) => {
    if (e instanceof Cancelled) {
      return
    }

    if (e instanceof ReadFailure) {
      post({ type: 'error', id, code: e.code, message: e.message })
    } else {
      post({
        type: 'error',
        id,
        code: 'UNKNOWN',
        message: String((e as Error)?.message ?? e)
      })
    }
  }

  async function slice(
    id: number,
    blob: Blob,
    withCrc: boolean
  ): Promise<void> {
    const sha = await shaPool.acquire()
    const crc = withCrc ? await crcPool.acquire() : null

    try {
      await streamInto(blob, crc ? [sha, crc] : [sha], null)

      const res: HashResponse = {
        type: 'sha256-slice',
        id,
        sha256: sha.digest('hex')
      }

      if (crc) {
        res.crc32 = crcHexToNumber(crc.digest('hex'))
      }

      post(res)
    } finally {
      shaPool.release(sha)

      if (crc) {
        crcPool.release(crc)
      }
    }
  }

  async function waitCredit(job: Job, n: number): Promise<void> {
    while (!job.cancelled && n > job.credit) {
      await new Promise<void>((resolve) => {
        job.wake = resolve
      })
    }

    if (job.cancelled) {
      throw new Cancelled()
    }
  }

  async function filePass(msg: FileStartRequest, job: Job): Promise<void> {
    const { id, file, partSize } = msg

    if (!Number.isSafeInteger(partSize) || partSize <= 0) {
      throw new Error(`invalid part size ${partSize}`)
    }

    const size = file.size
    const partCount = Math.max(1, Math.ceil(size / partSize))
    const whole = await shaPool.acquire()
    const crc = await crcPool.acquire()
    const part = await shaPool.acquire()
    const partMd5 = await md5Pool.acquire()

    try {
      let from = 1
      const st: SavedHashState | undefined = msg.state

      if (st && st.partsHashed >= 1 && st.partsHashed <= partCount) {
        try {
          whole.load(st.sha256)
          crc.load(st.crc32)
          from = st.partsHashed + 1
        } catch {
          // Incompatible/corrupt state (other hash-wasm build): start over, the result is the same.
          whole.init()
          crc.init()
          from = 1
        }
      }

      for (let n = from; n <= partCount; n++) {
        await waitCredit(job, n)
        const start = (n - 1) * partSize
        const end = Math.min(size, start + partSize)
        part.init()
        partMd5.init()
        await streamInto(
          file.slice(start, end),
          [part, partMd5, whole, crc],
          job
        )

        if (job.cancelled) {
          throw new Cancelled()
        }

        post({
          type: 'part',
          id,
          partNumber: n,
          sha256: part.digest('hex'),
          md5: partMd5.digest('hex'),
          state: { sha256: whole.save(), crc32: crc.save(), partsHashed: n },
          hashedBytes: end
        })
      }

      if (job.cancelled) {
        throw new Cancelled()
      }

      post({
        type: 'file-done',
        id,
        sha256: whole.digest('hex'),
        crc32: crcHexToNumber(crc.digest('hex'))
      })
    } finally {
      shaPool.release(whole)
      shaPool.release(part)
      md5Pool.release(partMd5)
      crcPool.release(crc)
    }
  }

  return {
    handle(msg: WorkerRequest): void {
      switch (msg.type) {
        case 'sha256-slice':
          slice(msg.id, msg.blob, msg.crc32 === true).catch((e) =>
            fail(msg.id, e)
          )

          return
        case 'file-start': {
          const job: Job = {
            cancelled: false,
            credit: msg.maxPart ?? Number.POSITIVE_INFINITY,
            wake: null
          }

          jobs.set(msg.id, job)
          filePass(msg, job)
            .catch((e) => fail(msg.id, e))
            .finally(() => {
              if (jobs.get(msg.id) === job) {
                jobs.delete(msg.id)
              }
            })

          return
        }

        case 'file-credit': {
          const job = jobs.get(msg.id)

          if (!job) {
            return
          }

          job.credit = msg.maxPart
          job.wake?.()
          job.wake = null

          return
        }

        case 'file-cancel': {
          const job = jobs.get(msg.id)

          if (!job) {
            return
          }

          job.cancelled = true
          job.wake?.()
          job.wake = null
          jobs.delete(msg.id)

          return
        }
      }
    }
  }
}
