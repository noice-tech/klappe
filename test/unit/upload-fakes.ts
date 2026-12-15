/**
 * Test doubles for the upload engine (unit tests, run in workerd):
 * - JsSha256 / JsCrc32: synchronous incremental hashers with save()/load() (stand-ins for hash-wasm,
 *   which cannot be instantiated inside workerd).
 * - inProcessHashService: HashService on top of hash-core.ts without a Web Worker.
 * - FakeServer: an in-memory implementation of the upload protocol.
 */
import { ApiClientError } from '../../src/web/lib/api-client'
import type {
  AnyErrorCode,
  CompleteUploadRequest,
  CompleteUploadResponse,
  FileDto,
  InitUploadRequest,
  InitUploadResponse,
  PartUploadResponse,
  ShareViewDto,
  UploadSessionDto
} from '../../src/shared/api'
import {
  partCountFor,
  partLength,
  partSizeFor
} from '../../src/shared/constants'
import { foldPath, withCopySuffix } from '../../src/shared/paths'
import {
  createHashCore,
  type IncrementalHasher
} from '../../src/web/upload/hash-core'
import type { HashResponse } from '../../src/web/upload/hash-protocol'
import type { WorkerRequest } from '../../src/web/upload/hash-flow'
import {
  HashFailure,
  type CachedHashState,
  type Connectivity,
  type HashPass,
  type HashService,
  type HashStateCache,
  type PartPutRequest,
  type UploadApi
} from '../../src/web/upload/ports'

// ---- hashing ------------------------------------------------------------------------------------

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
])

const H0 = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c,
  0x1f83d9ab, 0x5be0cd19
]

export class JsSha256 implements IncrementalHasher {
  private h = new Uint32Array(8)
  private buf = new Uint8Array(64)
  private bufLen = 0
  private total = 0
  private w = new Uint32Array(64)

  init(): this {
    this.h.set(H0)
    this.bufLen = 0
    this.total = 0

    return this
  }

  private block(b: Uint8Array, off: number): void {
    const w = this.w

    for (let i = 0; i < 16; i++) {
      const j = off + i * 4
      w[i] =
        ((b[j]! << 24) | (b[j + 1]! << 16) | (b[j + 2]! << 8) | b[j + 3]!) >>> 0
    }

    for (let i = 16; i < 64; i++) {
      const x = w[i - 15]!
      const y = w[i - 2]!
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)

      const s1 =
        ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)

      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0
    }

    let [a, bb, c, d, e, f, g, h] = this.h as unknown as number[]

    for (let i = 0; i < 64; i++) {
      const S1 =
        ((e! >>> 6) | (e! << 26)) ^
        ((e! >>> 11) | (e! << 21)) ^
        ((e! >>> 25) | (e! << 7))

      const ch = (e! & f!) ^ (~e! & g!)
      const t1 = (h! + S1 + ch + K[i]! + w[i]!) >>> 0

      const S0 =
        ((a! >>> 2) | (a! << 30)) ^
        ((a! >>> 13) | (a! << 19)) ^
        ((a! >>> 22) | (a! << 10))

      const maj = (a! & bb!) ^ (a! & c!) ^ (bb! & c!)
      const t2 = (S0 + maj) >>> 0
      h = g
      g = f
      f = e
      e = (d! + t1) >>> 0
      d = c
      c = bb
      bb = a
      a = (t1 + t2) >>> 0
    }

    const H = this.h
    H[0] = (H[0]! + a!) >>> 0
    H[1] = (H[1]! + bb!) >>> 0
    H[2] = (H[2]! + c!) >>> 0
    H[3] = (H[3]! + d!) >>> 0
    H[4] = (H[4]! + e!) >>> 0
    H[5] = (H[5]! + f!) >>> 0
    H[6] = (H[6]! + g!) >>> 0
    H[7] = (H[7]! + h!) >>> 0
  }

  update(data: Uint8Array): this {
    let i = 0
    this.total += data.length

    if (this.bufLen > 0) {
      const take = Math.min(64 - this.bufLen, data.length)
      this.buf.set(data.subarray(0, take), this.bufLen)
      this.bufLen += take
      i = take

      if (this.bufLen === 64) {
        this.block(this.buf, 0)
        this.bufLen = 0
      }
    }

    for (; i + 64 <= data.length; i += 64) {
      this.block(data, i)
    }

    if (i < data.length) {
      this.buf.set(data.subarray(i), 0)
      this.bufLen = data.length - i
    }

    return this
  }

  digest(_t: 'hex'): string {
    const bits = this.total * 8
    const pad = new Uint8Array((this.bufLen < 56 ? 56 : 120) - this.bufLen + 8)
    pad[0] = 0x80
    const hi = Math.floor(bits / 2 ** 32)
    const lo = bits >>> 0
    const n = pad.length
    pad[n - 8] = hi >>> 24
    pad[n - 7] = hi >>> 16
    pad[n - 6] = hi >>> 8
    pad[n - 5] = hi
    pad[n - 4] = lo >>> 24
    pad[n - 3] = lo >>> 16
    pad[n - 2] = lo >>> 8
    pad[n - 1] = lo
    const total = this.total
    this.update(pad)
    this.total = total
    let out = ''

    for (const x of this.h) {
      out += x.toString(16).padStart(8, '0')
    }

    return out
  }

  save(): Uint8Array {
    const out = new Uint8Array(32 + 64 + 1 + 8)
    const dv = new DataView(out.buffer)

    for (let i = 0; i < 8; i++) {
      dv.setUint32(i * 4, this.h[i]!)
    }

    out.set(this.buf, 32)
    out[96] = this.bufLen
    dv.setFloat64(97, this.total)

    return out
  }

  load(state: Uint8Array): this {
    if (state.length !== 105) {
      throw new Error('bad state')
    }

    const dv = new DataView(state.buffer, state.byteOffset, state.byteLength)

    for (let i = 0; i < 8; i++) {
      this.h[i] = dv.getUint32(i * 4)
    }

    this.buf.set(state.subarray(32, 96))
    this.bufLen = state[96]!
    this.total = dv.getFloat64(97)

    return this
  }
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)

  for (let n = 0; n < 256; n++) {
    let c = n

    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }

    t[n] = c >>> 0
  }

  return t
})()

export class JsCrc32 implements IncrementalHasher {
  private c = 0xffffffff
  init(): this {
    this.c = 0xffffffff

    return this
  }
  update(data: Uint8Array): this {
    let c = this.c

    for (let i = 0; i < data.length; i++) {
      c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8)
    }

    this.c = c >>> 0

    return this
  }
  digest(_t: 'hex'): string {
    return ((this.c ^ 0xffffffff) >>> 0).toString(16).padStart(8, '0')
  }
  save(): Uint8Array {
    const out = new Uint8Array(4)
    new DataView(out.buffer).setUint32(0, this.c)

    return out
  }
  load(state: Uint8Array): this {
    if (state.length !== 4) {
      throw new Error('bad state')
    }

    this.c = new DataView(state.buffer, state.byteOffset, 4).getUint32(0)

    return this
  }
}

export function crc32Of(bytes: Uint8Array): number {
  return (
    Number.parseInt(new JsCrc32().init().update(bytes).digest('hex'), 16) >>> 0
  )
}

export async function sha256Hex(
  bytes: Uint8Array | ArrayBuffer
): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))

  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Deterministic pseudo-random bytes (xorshift32). */
export function pseudoRandomBytes(length: number, seed: number): Uint8Array {
  const out = new Uint8Array(length)
  let x = seed >>> 0 || 1

  for (let i = 0; i < length; i += 4) {
    x ^= x << 13
    x >>>= 0
    x ^= x >>> 17
    x ^= x << 5
    x >>>= 0
    out[i] = x & 0xff

    if (i + 1 < length) {
      out[i + 1] = (x >>> 8) & 0xff
    }

    if (i + 2 < length) {
      out[i + 2] = (x >>> 16) & 0xff
    }

    if (i + 3 < length) {
      out[i + 3] = (x >>> 24) & 0xff
    }
  }

  return out
}

/** Incremental MD5 (RFC 1321) for tests: hash-wasm cannot compile WebAssembly inside workerd. */
export class JsMd5 implements IncrementalHasher {
  private static readonly K = Array.from(
    { length: 64 },
    (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0
  )
  private static readonly S = [
    7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21
  ]
  private h = new Uint32Array(4)
  private buf = new Uint8Array(64)
  private bufLen = 0
  private len = 0
  constructor() {
    this.init()
  }
  init(): this {
    this.h.set([0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476])
    this.bufLen = 0
    this.len = 0

    return this
  }
  private block(b: Uint8Array): void {
    const m = new Uint32Array(16)

    for (let i = 0; i < 16; i++) {
      m[i] =
        b[i * 4]! |
        (b[i * 4 + 1]! << 8) |
        (b[i * 4 + 2]! << 16) |
        (b[i * 4 + 3]! << 24)
    }

    let [a, bb, c, d] = [this.h[0]!, this.h[1]!, this.h[2]!, this.h[3]!]

    for (let i = 0; i < 64; i++) {
      const r = i >> 4
      let f: number
      let g: number

      if (r === 0) {
        ;[f, g] = [(bb & c) | (~bb & d), i]
      } else if (r === 1) {
        ;[f, g] = [(d & bb) | (~d & c), (5 * i + 1) % 16]
      } else if (r === 2) {
        ;[f, g] = [bb ^ c ^ d, (3 * i + 5) % 16]
      } else {
        ;[f, g] = [c ^ (bb | ~d), (7 * i) % 16]
      }

      const s = JsMd5.S[r * 4 + (i % 4)]!

      const x = (a + f + JsMd5.K[i]! + m[g]!) >>> 0

      ;[a, d, c] = [d, c, bb]
      bb = (bb + ((x << s) | (x >>> (32 - s)))) >>> 0
    }

    this.h[0] = this.h[0]! + a
    this.h[1] = this.h[1]! + bb
    this.h[2] = this.h[2]! + c
    this.h[3] = this.h[3]! + d
  }
  update(data: Uint8Array): this {
    this.len += data.length
    let i = 0

    while (i < data.length) {
      const n = Math.min(64 - this.bufLen, data.length - i)
      this.buf.set(data.subarray(i, i + n), this.bufLen)
      this.bufLen += n
      i += n

      if (this.bufLen === 64) {
        this.block(this.buf)
        this.bufLen = 0
      }
    }

    return this
  }
  digest(_outputType: 'hex'): string {
    const bits = this.len * 8
    const pad = new Uint8Array((this.bufLen < 56 ? 56 : 120) - this.bufLen + 8)
    pad[0] = 0x80
    const view = new DataView(pad.buffer)
    view.setUint32(pad.length - 8, bits >>> 0, true)
    view.setUint32(pad.length - 4, Math.floor(bits / 2 ** 32), true)
    this.update(pad)
    const out = new Uint8Array(this.h.buffer.slice(0))

    return [...out].map((b) => b.toString(16).padStart(2, '0')).join('')
  }
  save(): Uint8Array {
    throw new Error('JsMd5.save is not used')
  }
  load(): this {
    throw new Error('JsMd5.load is not used')
  }
}

export const jsHasherFactory = {
  sha256: async () => new JsSha256(),
  crc32: async () => new JsCrc32(),
  md5: async () => new JsMd5()
}

export interface HashStats {
  /** file-start requests (with the `fromPart` they asked for). */
  passes: Array<{ fromPart: number }>
  slices: number
}

/** HashService without a Worker: hash-core in the same isolate, messages delivered asynchronously. */
export function inProcessHashService(
  stats: HashStats = { passes: [], slices: 0 }
): HashService {
  const handlers = new Map<number, (msg: HashResponse) => void>()

  const core = createHashCore(jsHasherFactory, (msg) => {
    queueMicrotask(() => handlers.get(msg.id)?.(msg))
  })

  let nextId = 1
  const send = (msg: WorkerRequest) => queueMicrotask(() => core.handle(msg))

  return {
    sha256Slice(blob, crc32) {
      stats.slices++

      return new Promise((resolve, reject) => {
        const id = nextId++
        handlers.set(id, (msg) => {
          handlers.delete(id)

          if (msg.type === 'sha256-slice') {
            resolve(
              msg.crc32 === undefined
                ? { sha256: msg.sha256 }
                : { sha256: msg.sha256, crc32: msg.crc32 }
            )
          } else if (msg.type === 'error') {
            reject(new HashFailure(msg.code, msg.message))
          }
        })
        send({ type: 'sha256-slice', id, blob, crc32 })
      })
    },
    startPass(opts): HashPass {
      const id = nextId++
      stats.passes.push({
        fromPart: opts.state ? opts.state.partsHashed + 1 : 1
      })
      let settled = false
      let rejectDone!: (e: unknown) => void

      const done = new Promise<{ sha256: string; crc32: number }>(
        (resolve, reject) => {
          rejectDone = reject
          handlers.set(id, (msg) => {
            if (settled) {
              return
            }

            if (msg.type === 'part') {
              opts.onPart({
                partNumber: msg.partNumber,
                sha256: msg.sha256,
                md5: msg.md5,
                state: msg.state,
                hashedBytes: msg.hashedBytes
              })
            } else if (msg.type === 'file-done') {
              settled = true
              handlers.delete(id)
              resolve({ sha256: msg.sha256, crc32: msg.crc32 })
            } else if (msg.type === 'error') {
              settled = true
              handlers.delete(id)
              reject(new HashFailure(msg.code, msg.message))
            }
          })
        }
      )

      done.catch(() => undefined)
      send({
        type: 'file-start',
        id,
        file: opts.file,
        partSize: opts.partSize,
        state: opts.state,
        maxPart: opts.maxPart
      })

      return {
        done,
        setCredit: (maxPart) => send({ type: 'file-credit', id, maxPart }),
        cancel: () => {
          if (settled) {
            return
          }

          settled = true
          handlers.delete(id)
          send({ type: 'file-cancel', id })
          rejectDone(new DOMException('cancelled', 'AbortError'))
        }
      }
    },
    dispose() {
      handlers.clear()
    }
  }
}

export function memoryCache(): HashStateCache & {
  entries: Map<string, CachedHashState>
} {
  const entries = new Map<string, CachedHashState>()

  return {
    entries,
    load: async (id) => entries.get(id) ?? null,
    save: async (id, e) => {
      entries.set(id, e)
    },
    remove: async (id) => {
      entries.delete(id)
    }
  }
}

export function staticConnectivity(): Connectivity & {
  set(online: boolean): void
} {
  let online = true
  const listeners = new Set<(o: boolean) => void>()

  return {
    isOnline: () => online,
    subscribe(l) {
      listeners.add(l)

      return () => listeners.delete(l)
    },
    set(o) {
      online = o

      for (const l of listeners) {
        l(o)
      }
    }
  }
}

// ---- server ---------------------------------------------------------------------------------------

interface Session {
  id: string
  clientPath: string
  path: string
  size: number
  lastModified: number
  partSize: number
  partCount: number
  first: string
  last: string
  sha256?: string
  crc32?: number
  parts: Map<number, { sha256: string; bytes: Uint8Array }>
  createdAt: number
}

interface StoredFile {
  dto: FileDto
  partSize: number
  first: string
  last: string
  bytes: Uint8Array
}

export type PutHook = (
  req: PartPutRequest,
  session: Session | undefined
) => ApiClientError | 'drop-response' | null | undefined

function err(
  status: number,
  code: AnyErrorCode,
  details?: Record<string, unknown>,
  retryAfter?: number
): ApiClientError {
  return new ApiClientError(status, code, code, details, retryAfter)
}

let idCounter = 0
const nid = (p: string) => `${p}${++idCounter}`.padEnd(20, 'x')

export class FakeServer {
  readonly code = 'abcdefghijkm'
  files = new Map<string, StoredFile>() // fold → file
  sessions = new Map<string, Session>()
  putLog: Array<{ uploadId: string; partNumber: number; result: string }> = []
  initLog: InitUploadRequest[] = []
  completeCount = 0
  aborted: string[] = []
  /** Hook run before every part PUT; may return an error to throw, or "drop-response" (store, then throw NETWORK). */
  putHook: PutHook | null = null
  /** Hook run before every JSON call. */
  apiHook: ((name: string) => ApiClientError | null | undefined) | null = null
  inFlight = 0
  maxInFlight = 0
  linkValid = true

  private check(name: string): void {
    if (!this.linkValid) {
      throw err(404, 'LINK_INVALID')
    }

    const e = this.apiHook?.(name)

    if (e) {
      throw e
    }
  }

  private sessionDto(s: Session): UploadSessionDto {
    const done = [...s.parts.keys()].sort((a, b) => a - b)

    return {
      id: s.id,
      clientPath: s.clientPath,
      path: s.path,
      renamed: s.path !== s.clientPath,
      size: s.size,
      lastModified: s.lastModified,
      partSize: s.partSize,
      partCount: s.partCount,
      doneParts: done,
      donePartSha256: done.map((n) => s.parts.get(n)!.sha256),
      doneBytes: done.reduce(
        (a, n) => a + partLength(s.size, n, s.partSize),
        0
      ),
      createdAt: s.createdAt,
      updatedAt: s.createdAt
    }
  }

  private taken(path: string): boolean {
    const f = foldPath(path)

    if (this.files.has(f)) {
      return true
    }

    for (const s of this.sessions.values()) {
      if (foldPath(s.path) === f) {
        return true
      }
    }

    return false
  }

  private async completeSession(
    s: Session,
    sha256: string,
    crc32: number
  ): Promise<FileDto> {
    const bytes = new Uint8Array(s.size)

    for (let n = 1; n <= s.partCount; n++) {
      const p = s.parts.get(n)

      if (!p) {
        throw err(409, 'PARTS_MISSING', { missing: [n] })
      }

      bytes.set(p.bytes, (n - 1) * s.partSize)
    }

    const real = await sha256Hex(bytes)

    if (real !== sha256) {
      throw new Error(`client whole-file sha256 ${sha256} != ${real}`)
    }

    if (crc32Of(bytes) !== crc32) {
      throw new Error(`client crc32 ${crc32} != ${crc32Of(bytes)}`)
    }

    const dto: FileDto = {
      id: nid('f'),
      path: s.path,
      size: s.size,
      sha256,
      crc32,
      lastModified: s.lastModified,
      createdAt: Date.now(),
      uploadedByOwner: false,
      renamedFrom: s.path !== s.clientPath ? s.clientPath : null,
      downloadUrl: `/api/s/${this.code}/files/x`
    }

    this.sessions.delete(s.id)
    this.files.set(foldPath(s.path), {
      dto,
      partSize: s.partSize,
      first: s.first,
      last: s.last,
      bytes
    })

    return dto
  }

  readonly api: UploadApi = {
    share: async (): Promise<ShareViewDto> => {
      this.check('share')

      return {
        folder: {
          name: 't',
          slug: 't',
          showSlug: true,
          sharePath: `/t-${this.code}`,
          expiresAt: null,
          usedBytes: 0,
          reservedBytes: 0,
          quotaBytes: 1e12,
          fileCount: this.files.size,
          createdAt: 0,
          lastActivityAt: 0
        },
        branding: { studioName: '', accentColor: '#b4532a', logoUrl: null },
        isOwner: false,
        files: [...this.files.values()].map((f) => f.dto),
        incompleteUploads: [...this.sessions.values()].map((s) => ({
          id: s.id,
          clientPath: s.clientPath,
          path: s.path,
          size: s.size,
          lastModified: s.lastModified,
          partSize: s.partSize,
          partCount: s.partCount,
          doneParts: s.parts.size,
          doneBytes: 0,
          byOwner: false,
          createdAt: 0,
          updatedAt: 0
        })),
        limits: {
          maxFileBytes: 0,
          zipMaxFilesPerArchive: 900,
          maxRequestBodyBytes: 100_000_000
        }
      }
    },

    initUpload: async (_code, b): Promise<InitUploadResponse> => {
      this.check('init')
      this.initLog.push({ ...b })
      const Z = b.partSize ?? partSizeFor(b.size)

      for (const s of this.sessions.values()) {
        if (
          s.clientPath === b.clientPath &&
          s.size === b.size &&
          s.lastModified === b.lastModified &&
          s.partSize === Z &&
          s.first === b.firstPartSha256 &&
          s.last === b.lastPartSha256
        ) {
          if (b.sha256 && !s.sha256) {
            s.sha256 = b.sha256
            s.crc32 = b.crc32
          }

          return { action: 'upload', resumed: true, upload: this.sessionDto(s) }
        }
      }

      const existing = this.files.get(foldPath(b.clientPath))
      let path = b.clientPath

      if (existing) {
        const e = existing.dto

        if (
          e.path === b.clientPath &&
          e.size === b.size &&
          e.lastModified === b.lastModified &&
          existing.partSize === Z &&
          existing.first === b.firstPartSha256 &&
          existing.last === b.lastPartSha256
        ) {
          return { action: 'skip', file: e }
        }

        if (e.size === b.size && b.sha256 === e.sha256) {
          return { action: 'skip', file: e }
        }

        if (e.size === b.size && !b.sha256) {
          return { action: 'hash_required', existingFileId: e.id }
        }
      }

      if (this.taken(path)) {
        let n = 2

        while (this.taken(withCopySuffix(b.clientPath, n))) {
          n++
        }

        path = withCopySuffix(b.clientPath, n)
      }

      if (Z !== partSizeFor(b.size)) {
        throw err(400, 'BAD_REQUEST', { field: 'partSize' })
      }

      const partCount = partCountFor(b.size, Z)

      if (partCount === 1 && (!b.sha256 || b.crc32 === undefined)) {
        throw err(400, 'HASH_REQUIRED')
      }

      const s: Session = {
        id: nid('u'),
        clientPath: b.clientPath,
        path,
        size: b.size,
        lastModified: b.lastModified,
        partSize: Z,
        partCount,
        first: b.firstPartSha256,
        last: b.lastPartSha256,
        sha256: b.sha256,
        crc32: b.crc32,
        parts: new Map(),
        createdAt: Date.now()
      }

      this.sessions.set(s.id, s)

      return { action: 'upload', resumed: false, upload: this.sessionDto(s) }
    },

    uploadStatus: async (_code, id): Promise<UploadSessionDto> => {
      this.check('status')
      const s = this.sessions.get(id)

      if (!s) {
        throw err(404, 'UPLOAD_NOT_FOUND')
      }

      return this.sessionDto(s)
    },

    completeUpload: async (
      _code,
      id,
      b: CompleteUploadRequest
    ): Promise<CompleteUploadResponse> => {
      this.check('complete')
      this.completeCount++
      const s = this.sessions.get(id)

      if (!s) {
        for (const f of this.files.values()) {
          if (f.dto.id && f.dto.path && f.dto.sha256 === b.sha256) {
            return { file: f.dto }
          }
        }

        throw err(404, 'UPLOAD_NOT_FOUND')
      }

      const missing: number[] = []

      for (let n = 1; n <= s.partCount; n++) {
        if (!s.parts.has(n)) {
          missing.push(n)
        }
      }

      if (missing.length) {
        throw err(409, 'PARTS_MISSING', { missing })
      }

      return { file: await this.completeSession(s, b.sha256, b.crc32) }
    },

    abortUpload: async (_code, id): Promise<void> => {
      this.check('abort')
      this.aborted.push(id)
      this.sessions.delete(id)
    }
  }

  putPart = async (req: PartPutRequest): Promise<PartUploadResponse> => {
    if (req.signal.aborted) {
      throw new DOMException('aborted', 'AbortError')
    }

    this.inFlight++
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight)

    try {
      // Let other requests interleave, and honour aborts while "on the wire".
      await new Promise<void>((resolve, reject) => {
        const t = setTimeout(resolve, 2)
        req.signal.addEventListener('abort', () => {
          clearTimeout(t)
          reject(new DOMException('aborted', 'AbortError'))
        })
      })

      if (!this.linkValid) {
        throw err(404, 'LINK_INVALID')
      }

      const s = this.sessions.get(req.uploadId)
      const hook = this.putHook?.(req, s)

      if (hook instanceof ApiClientError) {
        this.putLog.push({
          uploadId: req.uploadId,
          partNumber: req.partNumber,
          result: hook.code
        })
        throw hook
      }

      if (!s) {
        throw err(404, 'UPLOAD_NOT_FOUND')
      }

      const n = req.partNumber

      if (n < 1 || n > s.partCount) {
        throw err(400, 'PART_OUT_OF_RANGE')
      }

      if (req.body.size !== partLength(s.size, n, s.partSize)) {
        throw err(400, 'PART_SIZE_MISMATCH')
      }

      if (
        (n === 1 && req.sha256 !== s.first) ||
        (n === s.partCount && req.sha256 !== s.last)
      ) {
        throw err(409, 'FINGERPRINT_MISMATCH')
      }

      const prev = s.parts.get(n)

      if (prev) {
        if (prev.sha256 !== req.sha256) {
          throw err(409, 'PART_CONFLICT')
        }

        this.putLog.push({
          uploadId: s.id,
          partNumber: n,
          result: 'already_done'
        })

        return {
          partNumber: n,
          status: 'already_done',
          doneParts: s.parts.size,
          doneBytes: 0
        }
      }

      const bytes = new Uint8Array(await req.body.arrayBuffer())
      req.onProgress(bytes.length)
      const real = await sha256Hex(bytes)

      if (real !== req.sha256) {
        this.putLog.push({
          uploadId: s.id,
          partNumber: n,
          result: 'PART_HASH_MISMATCH'
        })
        throw err(422, 'PART_HASH_MISMATCH')
      }

      this.putLog.push({ uploadId: s.id, partNumber: n, result: 'stored' })

      if (s.partCount === 1) {
        if (req.crc32 === undefined) {
          throw err(400, 'HASH_REQUIRED')
        }

        if (req.sha256 !== s.sha256) {
          throw err(409, 'FINGERPRINT_MISMATCH')
        }

        s.parts.set(n, { sha256: real, bytes })
        const file = await this.completeSession(s, real, req.crc32)

        return {
          partNumber: 1,
          status: 'stored',
          doneParts: 1,
          doneBytes: s.size,
          file
        }
      }

      s.parts.set(n, { sha256: real, bytes })

      if (hook === 'drop-response') {
        throw new ApiClientError(0, 'NETWORK', 'connection reset')
      }

      return {
        partNumber: n,
        status: 'stored',
        doneParts: s.parts.size,
        doneBytes: 0
      }
    } finally {
      this.inFlight--
    }
  }
}
