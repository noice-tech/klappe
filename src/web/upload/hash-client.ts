/**
 * Main-thread client of the hashing Web Worker. One module worker per engine,
 * created lazily and re-created after a crash. Implements HashService (ports.ts).
 */
import type { HashResponse } from './hash-protocol'
import type { WorkerRequest } from './hash-flow'
import {
  HashFailure,
  type HashPass,
  type HashService,
  type PartHashEvent
} from './ports'
import type { SavedHashState } from './hash-protocol'

interface SlicePending {
  kind: 'slice'
  resolve: (v: { sha256: string; crc32?: number }) => void
  reject: (e: unknown) => void
}

interface PassPending {
  kind: 'pass'
  onPart: (ev: PartHashEvent) => void
  resolve: (v: { sha256: string; crc32: number }) => void
  reject: (e: unknown) => void
}

function abortError(): Error {
  return new DOMException('hash pass cancelled', 'AbortError')
}

export function createHashClient(makeWorker?: () => Worker): HashService {
  const spawn =
    makeWorker ??
    (() =>
      new Worker(new URL('./hash.worker.ts', import.meta.url), {
        type: 'module',
        name: 'klappe-hash'
      }))

  let worker: Worker | null = null
  let nextId = 1
  const pending = new Map<number, SlicePending | PassPending>()
  let disposed = false

  const failAll = (message: string) => {
    const all = [...pending.values()]
    pending.clear()

    for (const p of all) {
      p.reject(new HashFailure('UNKNOWN', message))
    }
  }

  const onMessage = (ev: MessageEvent<HashResponse>) => {
    const msg = ev.data
    const p = pending.get(msg.id)

    if (!p) {
      return
    }

    switch (msg.type) {
      case 'sha256-slice':
        if (p.kind === 'slice') {
          pending.delete(msg.id)
          p.resolve(
            msg.crc32 === undefined
              ? { sha256: msg.sha256 }
              : { sha256: msg.sha256, crc32: msg.crc32 }
          )
        }

        return
      case 'part':
        if (p.kind === 'pass') {
          p.onPart({
            partNumber: msg.partNumber,
            sha256: msg.sha256,
            md5: msg.md5,
            state: msg.state,
            hashedBytes: msg.hashedBytes
          })
        }

        return
      case 'file-done':
        if (p.kind === 'pass') {
          pending.delete(msg.id)
          p.resolve({ sha256: msg.sha256, crc32: msg.crc32 })
        }

        return
      case 'error':
        pending.delete(msg.id)
        p.reject(new HashFailure(msg.code, msg.message))

        return
    }
  }

  const ensureWorker = (): Worker => {
    if (disposed) {
      throw new HashFailure('UNKNOWN', 'hash service disposed')
    }

    if (worker) {
      return worker
    }

    const w = spawn()
    w.addEventListener('message', onMessage as EventListener)

    const crash = (ev: Event) => {
      ev.preventDefault?.()

      if (worker === w) {
        worker = null
        w.terminate()
      }

      failAll(
        ev instanceof ErrorEvent && ev.message
          ? ev.message
          : 'hash worker crashed'
      )
    }

    w.addEventListener('error', crash)
    w.addEventListener('messageerror', crash)
    worker = w

    return w
  }

  const send = (msg: WorkerRequest) => ensureWorker().postMessage(msg)

  return {
    sha256Slice(blob, crc32) {
      return new Promise((resolve, reject) => {
        const id = nextId++
        pending.set(id, { kind: 'slice', resolve, reject })

        try {
          send({ type: 'sha256-slice', id, blob, crc32 })
        } catch (e) {
          pending.delete(id)
          reject(e)
        }
      })
    },

    startPass(opts: {
      file: File
      partSize: number
      state?: SavedHashState
      maxPart: number
      onPart: (ev: PartHashEvent) => void
    }): HashPass {
      const id = nextId++
      let settled = false
      let rejectDone: (e: unknown) => void = () => undefined

      const done = new Promise<{ sha256: string; crc32: number }>(
        (resolve, reject) => {
          rejectDone = reject
          pending.set(id, {
            kind: 'pass',
            onPart: (ev) => {
              if (!settled) {
                opts.onPart(ev)
              }
            },
            resolve: (v) => {
              settled = true
              resolve(v)
            },
            reject: (e) => {
              settled = true
              reject(e)
            }
          })
        }
      )

      // Callers may cancel without awaiting `done`; never surface that as an unhandled rejection.
      done.catch(() => undefined)

      try {
        send({
          type: 'file-start',
          id,
          file: opts.file,
          partSize: opts.partSize,
          state: opts.state,
          fromPart: opts.state ? opts.state.partsHashed + 1 : 1,
          maxPart: opts.maxPart
        })
      } catch (e) {
        pending.delete(id)
        settled = true
        rejectDone(e)
      }

      return {
        done,
        setCredit(maxPart: number) {
          if (settled || !worker || !pending.has(id)) {
            return
          }

          worker.postMessage({
            type: 'file-credit',
            id,
            maxPart
          } satisfies WorkerRequest)
        },
        cancel() {
          if (settled) {
            return
          }

          settled = true
          pending.delete(id)

          if (worker) {
            worker.postMessage({
              type: 'file-cancel',
              id
            } satisfies WorkerRequest)
          }

          rejectDone(abortError())
        }
      }
    },

    dispose() {
      disposed = true

      if (worker) {
        worker.terminate()
      }

      worker = null
      failAll('hash service disposed')
    }
  }
}
