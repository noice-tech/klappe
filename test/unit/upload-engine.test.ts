import { describe, expect, it } from 'vitest'
import { MiB } from '../../src/shared/constants'
import { ApiClientError } from '../../src/web/lib/api-client'
import { unreadableSource } from '../../src/web/upload/collect-walk'
import { createEngine } from '../../src/web/upload/engine'
import type { EngineDeps } from '../../src/web/upload/ports'
import type {
  FileUploadState,
  UploadEngine,
  UploadSnapshot,
  UploadSource
} from '../../src/web/upload/types'
import type { FileDto } from '../../src/shared/api'
import {
  FakeServer,
  crc32Of,
  inProcessHashService,
  memoryCache,
  pseudoRandomBytes,
  sha256Hex,
  staticConnectivity,
  type HashStats
} from './upload-fakes'

const FAST = {
  baseDelayMs: 2,
  maxDelayMs: 10,
  inProgressRetryMs: 5,
  publishIntervalMs: 1
}

interface Rig {
  server: FakeServer
  engine: UploadEngine
  ready: FileDto[]
  linkInvalid: number
  stats: HashStats
  cache: ReturnType<typeof memoryCache>
  connectivity: ReturnType<typeof staticConnectivity>
}

function rig(
  server = new FakeServer(),
  extra: Partial<EngineDeps> & {
    cache?: ReturnType<typeof memoryCache>
    fileConcurrency?: number
    partConcurrency?: number
  } = {}
): Rig {
  const stats: HashStats = { passes: [], slices: 0 }
  const cache = extra.cache ?? memoryCache()
  const connectivity = staticConnectivity()

  const r: Rig = {
    server,
    engine: null as unknown as UploadEngine,
    ready: [],
    linkInvalid: 0,
    stats,
    cache,
    connectivity
  }

  r.engine = createEngine(
    {
      code: server.code,
      onFileReady: (f) => r.ready.push(f),
      onLinkInvalid: () => r.linkInvalid++,
      fileConcurrency: extra.fileConcurrency,
      partConcurrency: extra.partConcurrency
    },
    {
      api: extra.api ?? server.api,
      putPart: extra.putPart ?? server.putPart,
      hasher: inProcessHashService(stats),
      cache,
      connectivity,
      timing: { ...FAST, ...extra.timing }
    }
  )

  return r
}

function source(
  path: string,
  bytes: Uint8Array,
  lastModified = 1_700_000_000_000
): UploadSource {
  return {
    file: new File([bytes], path.split('/').pop()!, { lastModified }),
    clientPath: path
  }
}

function until(
  engine: UploadEngine,
  pred: (s: UploadSnapshot) => boolean,
  ms = 20_000
): Promise<UploadSnapshot> {
  return new Promise((resolve, reject) => {
    let unsub = () => {}

    const timer = setTimeout(() => {
      unsub()
      reject(
        new Error(
          `timeout; snapshot: ${JSON.stringify(engine.getSnapshot().files.map((f) => [f.clientPath, f.status, f.error]))}`
        )
      )
    }, ms)

    unsub = engine.subscribe((s) => {
      if (pred(s)) {
        clearTimeout(timer)
        queueMicrotask(() => unsub())
        resolve(s)
      }
    })
  })
}

const settled = (s: UploadSnapshot) => s.files.length > 0 && !s.active

const fileState = (s: UploadSnapshot, path: string): FileUploadState =>
  s.files.find((f) => f.clientPath === path)!

// 3 parts at 16 MiB: 16 + 16 + 1 MiB.
const BIG = 33 * MiB

describe('upload engine', () => {
  it('uploads a single-part file in one PUT (sha256 + crc32 at init)', async () => {
    const r = rig()
    const bytes = pseudoRandomBytes(5000, 1)
    r.engine.add([source('a/one.txt', bytes)])
    const s = await until(r.engine, settled)
    const f = fileState(s, 'a/one.txt')
    expect(f.status).toBe('done')
    expect(f.sentBytes).toBe(5000)
    expect(r.ready.map((x) => x.path)).toEqual(['a/one.txt'])
    expect(r.server.initLog[0]).toMatchObject({
      sha256: await sha256Hex(bytes),
      crc32: crc32Of(bytes),
      partSize: 16 * MiB
    })
    expect(r.server.putLog).toEqual([
      expect.objectContaining({ partNumber: 1, result: 'stored' })
    ])
    expect(r.server.completeCount).toBe(0)
    expect(s.sentBytes).toBe(s.totalBytes)
    r.engine.dispose()
  })

  it('uploads a 0-byte file', async () => {
    const r = rig()
    r.engine.add([source('empty.bin', new Uint8Array(0))])
    const s = await until(r.engine, settled)
    expect(fileState(s, 'empty.bin').status).toBe('done')
    expect(r.ready[0]).toMatchObject({ size: 0, crc32: 0 })
    r.engine.dispose()
  })

  it('uploads a multipart file: every part once, verified whole-file hash on complete', async () => {
    const r = rig()
    const bytes = pseudoRandomBytes(BIG, 2)
    r.engine.add([source('cam/clip.mxf', bytes)])
    const s = await until(r.engine, settled)
    expect(fileState(s, 'cam/clip.mxf').status).toBe('done')
    expect(r.server.putLog.map((p) => p.partNumber).sort()).toEqual([1, 2, 3])
    expect(r.server.putLog.every((p) => p.result === 'stored')).toBe(true)
    expect(r.ready[0]!.sha256).toBe(await sha256Hex(bytes))
    expect(r.server.maxInFlight).toBeLessThanOrEqual(4)
    r.engine.dispose()
  }, 60_000)

  it('skips a reselected completed file without reading it fully (fingerprint only)', async () => {
    const server = new FakeServer()
    const bytes = pseudoRandomBytes(BIG, 3)
    const r1 = rig(server)
    r1.engine.add([source('x.mov', bytes)])
    await until(r1.engine, settled)
    r1.engine.dispose()

    const r2 = rig(server)
    const puts = server.putLog.length
    r2.engine.add([source('x.mov', bytes)])
    const s = await until(r2.engine, settled)
    const f = fileState(s, 'x.mov')
    expect(f.status).toBe('skipped')
    expect(f.skippedBytes).toBe(BIG)
    expect(server.putLog.length).toBe(puts)
    expect(r2.stats.passes).toHaveLength(0) // no whole-file pass
    expect(r2.ready).toHaveLength(1)
    r2.engine.dispose()
  }, 60_000)

  it('hash_required: same path + size, other mtime, same content → skip after a local pass', async () => {
    const server = new FakeServer()
    const bytes = pseudoRandomBytes(BIG, 4)
    const r1 = rig(server)
    r1.engine.add([source('y.mov', bytes, 1000)])
    await until(r1.engine, settled)
    r1.engine.dispose()

    const r2 = rig(server)
    r2.engine.add([source('y.mov', bytes, 2000)])
    const s = await until(r2.engine, settled)
    expect(fileState(s, 'y.mov').status).toBe('skipped')
    expect(server.initLog.at(-1)).toMatchObject({
      sha256: await sha256Hex(bytes),
      crc32: crc32Of(bytes)
    })
    r2.engine.dispose()
  }, 60_000)

  it('hash_required with different content → renamed upload reusing the pass hashes', async () => {
    const server = new FakeServer()
    const r1 = rig(server)
    r1.engine.add([source('z.mov', pseudoRandomBytes(BIG, 5), 1000)])
    await until(r1.engine, settled)
    r1.engine.dispose()

    const r2 = rig(server)
    const other = pseudoRandomBytes(BIG, 6)
    r2.engine.add([source('z.mov', other, 2000)])
    const s = await until(r2.engine, settled)
    const f = fileState(s, 'z.mov')
    expect(f.status).toBe('done')
    expect(f.renamed).toBe(true)
    expect(f.targetPath).toBe('z (2).mov')
    expect(r2.stats.passes).toHaveLength(1) // the file is not read a third time
    expect(r2.ready[0]!.sha256).toBe(await sha256Hex(other))
    r2.engine.dispose()
  }, 60_000)

  it("resumes on the server's session: sends only missing parts (with and without cached hash state)", async () => {
    for (const useCache of [false, true]) {
      const server = new FakeServer()
      const cache = memoryCache()
      const bytes = pseudoRandomBytes(BIG, 7)
      // First engine: dies after part 1 is stored (parts 2 and 3 fail fatally once).
      let stop = true
      server.putHook = (req) =>
        stop && req.partNumber > 1
          ? new ApiClientError(507, 'QUOTA_FOLDER', 'x')
          : null
      const r1 = rig(server, { cache, partConcurrency: 1 })
      r1.engine.add([source('r.mov', bytes)])
      await until(r1.engine, settled)
      expect(fileState(r1.engine.getSnapshot(), 'r.mov').error).toBe(
        'QUOTA_FOLDER'
      )
      r1.engine.dispose()
      const sessions = [...server.sessions.values()]
      expect(sessions).toHaveLength(1)
      expect([...sessions[0]!.parts.keys()]).toEqual([1])

      stop = false
      server.putLog = []

      if (useCache) {
        // Simulate a cached state after part 1 (the 1 GiB save interval is never reached in tests).
        const probe = rig(new FakeServer())
        const states: unknown[] = []
        const svc = inProcessHashService()

        const pass = svc.startPass({
          file: source('r.mov', bytes).file,
          partSize: 16 * MiB,
          maxPart: 1,
          onPart: (ev) => states.push(ev.state)
        })

        await new Promise((res) => setTimeout(res, 0))

        while (states.length === 0) {
          await new Promise((res) => setTimeout(res, 10))
        }

        pass.cancel()
        probe.engine.dispose()
        await cache.save(sessions[0]!.id, {
          partSize: 16 * MiB,
          size: BIG,
          state: states[0] as never
        })
      } else {
        cache.entries.clear()
      }

      const r2 = rig(server, { cache })
      r2.engine.add([source('r.mov', bytes)])
      const s = await until(r2.engine, settled)
      const f = fileState(s, 'r.mov')
      expect(f.status).toBe('done')
      expect(f.resumed).toBe(true)
      expect(f.skippedBytes).toBe(16 * MiB)
      expect(server.putLog.map((p) => p.partNumber).sort()).toEqual([2, 3])
      expect(r2.stats.passes[0]!.fromPart).toBe(useCache ? 2 : 1)
      expect(r2.ready[0]!.sha256).toBe(await sha256Hex(bytes))
      expect(cache.entries.size).toBe(0) // dropped after completion
      r2.engine.dispose()
    }
  }, 120_000)

  it('network error with a lost success response: refreshes status and does not resend', async () => {
    const server = new FakeServer()
    let dropped = false
    server.putHook = (req) => {
      if (req.partNumber === 2 && !dropped) {
        dropped = true

        return 'drop-response'
      }

      return null
    }

    const r = rig(server)
    r.engine.add([source('n.mov', pseudoRandomBytes(BIG, 8))])
    const s = await until(r.engine, settled)
    expect(fileState(s, 'n.mov').status).toBe('done')
    expect(server.putLog.filter((p) => p.partNumber === 2)).toHaveLength(1)
    r.engine.dispose()
  }, 60_000)

  it('retries transient errors and PART_IN_PROGRESS; re-hashes once on PART_HASH_MISMATCH', async () => {
    const server = new FakeServer()
    const seen = new Map<number, number>()
    server.putHook = (req) => {
      const c = (seen.get(req.partNumber) ?? 0) + 1
      seen.set(req.partNumber, c)

      if (req.partNumber === 1 && c === 1) {
        return new ApiClientError(0, 'NETWORK', 'reset')
      }

      if (req.partNumber === 1 && c === 2) {
        return new ApiClientError(502, 'STORAGE_ERROR', 'r2')
      }

      if (req.partNumber === 2 && c === 1) {
        return new ApiClientError(409, 'PART_IN_PROGRESS', 'busy')
      }

      if (req.partNumber === 3 && c === 1) {
        return new ApiClientError(422, 'PART_HASH_MISMATCH', 'bad')
      }

      return null
    }

    const r = rig(server)
    r.engine.add([source('t.mov', pseudoRandomBytes(BIG, 9))])
    const s = await until(r.engine, settled)
    expect(fileState(s, 't.mov').status).toBe('done')
    r.engine.dispose()
  }, 60_000)

  it('FINGERPRINT_MISMATCH and quota errors are final; retryFile restarts', async () => {
    const server = new FakeServer()
    let fail = true
    server.putHook = () =>
      fail ? new ApiClientError(409, 'FINGERPRINT_MISMATCH', 'x') : null
    const r = rig(server)
    r.engine.add([source('f.txt', pseudoRandomBytes(100, 10))])
    let s = await until(r.engine, settled)
    expect(fileState(s, 'f.txt')).toMatchObject({
      status: 'error',
      error: 'FINGERPRINT_MISMATCH'
    })
    fail = false
    r.engine.retryFile(fileState(s, 'f.txt').key)
    s = await until(r.engine, (x) => fileState(x, 'f.txt').status === 'done')
    expect(r.ready).toHaveLength(1)
    r.engine.dispose()
  })

  it('restarts the file when the server lost the session (UPLOAD_NOT_FOUND)', async () => {
    const server = new FakeServer()
    let killed = false
    server.putHook = (req, session) => {
      if (req.partNumber === 2 && !killed && session) {
        killed = true
        server.sessions.delete(session.id)
      }

      return null
    }

    const r = rig(server)
    r.engine.add([source('k.mov', pseudoRandomBytes(BIG, 11))])
    const s = await until(r.engine, settled)
    expect(fileState(s, 'k.mov').status).toBe('done')
    expect(server.initLog).toHaveLength(2)
    r.engine.dispose()
  }, 60_000)

  it('LINK_INVALID stops everything and notifies the UI once', async () => {
    const server = new FakeServer()
    server.linkValid = false
    const r = rig(server)
    r.engine.add([
      source('a.txt', pseudoRandomBytes(10, 1)),
      source('b.txt', pseudoRandomBytes(10, 2))
    ])
    const s = await until(r.engine, settled)
    expect(
      s.files.every((f) => f.status === 'error' && f.error === 'LINK_INVALID')
    ).toBe(true)
    expect(r.linkInvalid).toBe(1)
    r.engine.dispose()
  })

  it('pause stops new requests; resume finishes', async () => {
    const server = new FakeServer()
    const r = rig(server, { partConcurrency: 1 })
    let pausedAt = -1
    server.putHook = (req) => {
      if (req.partNumber === 1 && pausedAt < 0) {
        pausedAt = server.putLog.length
        r.engine.pause()
      }

      return null
    }

    r.engine.add([source('p.mov', pseudoRandomBytes(BIG, 12))])
    await until(
      r.engine,
      (s) => s.paused && fileState(s, 'p.mov')?.status === 'paused'
    )
    await new Promise((res) => setTimeout(res, 100))
    const during = server.putLog.length
    expect(r.engine.getSnapshot().active).toBe(true)
    await new Promise((res) => setTimeout(res, 100))
    expect(server.putLog.length).toBe(during)
    r.engine.resume()
    const s = await until(r.engine, settled)
    expect(fileState(s, 'p.mov').status).toBe('done')
    r.engine.dispose()
  }, 60_000)

  it('cancelFile aborts the server session', async () => {
    const server = new FakeServer()
    const r = rig(server, { partConcurrency: 1 })
    let cancelled = false
    server.putHook = (req) => {
      if (req.partNumber === 2 && !cancelled) {
        cancelled = true
        const key = r.engine.getSnapshot().files[0]!.key
        void r.engine.cancelFile(key)
      }

      return null
    }

    r.engine.add([source('c.mov', pseudoRandomBytes(BIG, 13))])
    const s = await until(r.engine, settled)
    expect(fileState(s, 'c.mov').status).toBe('cancelled')
    await new Promise((res) => setTimeout(res, 20))
    expect(server.aborted).toHaveLength(1)
    expect(server.sessions.size).toBe(0)
    expect(s.totalBytes).toBe(0)
    r.engine.dispose()
  }, 60_000)

  it('many small files with bounded concurrency; duplicates ignored; unreadable rows reported', async () => {
    const server = new FakeServer()
    const r = rig(server, { fileConcurrency: 2, partConcurrency: 3 })

    const sources = Array.from({ length: 40 }, (_, i) =>
      source(`card/f${i}.bin`, pseudoRandomBytes(1000 + i, i + 1))
    )

    r.engine.add(sources)
    r.engine.add(sources.slice(0, 5)) // duplicates
    r.engine.add([unreadableSource('/card/broken.bin')])
    const s = await until(r.engine, settled)
    expect(s.files).toHaveLength(41)
    expect(s.files.filter((f) => f.status === 'done')).toHaveLength(40)
    expect(fileState(s, 'card/broken.bin')).toMatchObject({
      status: 'error',
      error: 'FILE_UNREADABLE'
    })
    expect(server.maxInFlight).toBeLessThanOrEqual(2)
    r.engine.clearFinished()
    expect(r.engine.getSnapshot().files.map((f) => f.clientPath)).toEqual([
      'card/broken.bin'
    ])
    r.engine.dispose()
  }, 60_000)

  it('DAILY_LIMIT pauses the engine until Retry-After, without failing', async () => {
    const server = new FakeServer()
    let n = 0
    server.apiHook = (name) =>
      name === 'init' && n++ === 0
        ? new ApiClientError(503, 'DAILY_LIMIT', 'd1', undefined, 1)
        : null
    const r = rig(server)
    r.engine.add([source('d.txt', pseudoRandomBytes(10, 1))])
    await until(
      r.engine,
      (s) =>
        fileState(s, 'd.txt')?.error === 'DAILY_LIMIT' &&
        fileState(s, 'd.txt').status === 'retrying'
    )
    const s = await until(r.engine, settled)
    expect(fileState(s, 'd.txt').status).toBe('done')
    r.engine.dispose()
  })

  it('client-side validation: invalid path → error without a request', async () => {
    const server = new FakeServer()
    const r = rig(server)
    r.engine.add([{ file: new File(['x'], 'x'), clientPath: 'a/../b' }])
    const s = await until(r.engine, settled)
    expect(s.files[0]).toMatchObject({ status: 'error', error: 'INVALID_PATH' })
    expect(server.initLog).toHaveLength(0)
    r.engine.dispose()
  })

  it('a JSON request that hangs times out and is retried as a network error', async () => {
    const server = new FakeServer()
    let hung = 0

    const api = {
      ...server.api,
      completeUpload: (
        code: string,
        id: string,
        b: Parameters<typeof server.api.completeUpload>[2],
        signal?: AbortSignal
      ) => {
        if (hung++ === 0) {
          // A half-open connection: never answers, only the abort signal ends it.
          return new Promise<never>((_, reject) =>
            signal?.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError'))
            )
          )
        }

        return server.api.completeUpload(code, id, b, signal)
      }
    }

    const r = rig(server, { api, timing: { jsonRequestTimeoutMs: 50 } })
    r.engine.add([source('h.mov', pseudoRandomBytes(BIG, 21))])
    const s = await until(r.engine, settled)
    expect(fileState(s, 'h.mov').status).toBe('done')
    expect(hung).toBe(2)
    r.engine.dispose()
  }, 60_000)

  it('a body read failure (TypeError) on init is retried, not a permanent error', async () => {
    const server = new FakeServer()
    let n = 0
    server.apiHook = (name) =>
      name === 'init' && n++ === 0
        ? (new TypeError(
            'network error while reading body'
          ) as unknown as ApiClientError)
        : null
    const r = rig(server)
    r.engine.add([source('t.txt', pseudoRandomBytes(10, 2))])
    const s = await until(r.engine, settled)
    expect(fileState(s, 't.txt').status).toBe('done')
    expect(server.initLog.length).toBeGreaterThanOrEqual(1)
    r.engine.dispose()
  })

  it('part network errors share one rate-limited status refresh per file', async () => {
    const server = new FakeServer()
    const failed = new Set<number>()
    server.putHook = (req) => {
      if (failed.has(req.partNumber)) {
        return null
      }

      failed.add(req.partNumber)

      return new ApiClientError(0, 'NETWORK', 'reset')
    }

    let statusCalls = 0
    server.apiHook = (name) => {
      if (name === 'status') {
        statusCalls++
      }

      return null
    }

    const r = rig(server, { timing: { statusRefreshMinIntervalMs: 60_000 } })
    r.engine.add([source('c.mov', pseudoRandomBytes(BIG, 22))])
    const s = await until(r.engine, settled)
    expect(fileState(s, 'c.mov').status).toBe('done')
    expect(failed.size).toBe(3)
    expect(statusCalls).toBeLessThanOrEqual(1)
    r.engine.dispose()
  }, 60_000)
})
