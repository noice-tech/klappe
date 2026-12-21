/**
 * Uppy uploader plugin for the Klappe API. Per file: init (the server resumes this page's session, or an
 * unfinished one of the same path, size and mtime, or skips a file it already has), then every missing part is
 * hashed (MD5 + CRC-32 in a Web Worker) and PUT, then complete with the combined CRC-32.
 * Network failures wait for connectivity and resume; other failures end as the file's error.
 */
import { BasePlugin, type PluginOpts, type Uppy } from '@uppy/core'
import {
  fetcher,
  NetworkError,
  TaskQueue,
  type UppyFile
} from '@uppy/core/utils'
import type { AnyErrorCode, FileDto } from '../../shared/api'
import { partLength, partRange, UPLOAD_DEFAULTS } from '../../shared/constants'
import { api, ApiClientError, toApiClientError } from '../lib/api-client'
import { crc32Combine } from './crc32'
import type { HashRequest, HashResponse } from './hash.worker'

export interface UploadMeta {
  [key: string]: unknown
  clientPath: string
  /** Set once the server assigned a session. */
  uploadId?: string
  targetPath?: string
  renamed?: boolean
}

export interface UploadBody {
  [key: string]: unknown
  file: FileDto
  skipped: boolean
}

export type KlappeFile = UppyFile<UploadMeta, UploadBody>

interface Options extends PluginOpts {
  code: string
  /** Typed by someone with the link. */
  uploaderName: () => string | undefined
}

/** A part PUT's progress may stall this long (half-open connection after sleep) before a retry. */
const PART_STALL_MS = 90_000
const RECONNECT_DELAY_MS = 3_000
const MAX_SESSION_RESTARTS = 2

export function errorCode(e: unknown): AnyErrorCode {
  return e instanceof ApiClientError ? e.code : 'UNKNOWN'
}

const isNetworkError = (e: unknown) =>
  e instanceof ApiClientError && e.status === 0

function waitOnline(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => {
      clearTimeout(timer)
      window.removeEventListener('online', done)
      signal.removeEventListener('abort', done)

      if (signal.aborted) {
        reject(signal.reason)
      } else {
        resolve()
      }
    }

    const timer = setTimeout(
      () => navigator.onLine && done(),
      RECONNECT_DELAY_MS
    )

    window.addEventListener('online', done)
    signal.addEventListener('abort', done)
  })
}

/** One hash Worker, created on first use. */
function createHasher() {
  let worker: Worker | null = null
  let next = 0
  const pending = new Map<number, (r: HashResponse) => void>()

  return {
    hash(blob: Blob): Promise<{ md5: string; crc32: number }> {
      if (!worker) {
        worker = new Worker(new URL('./hash.worker.ts', import.meta.url), {
          type: 'module'
        })
        worker.onmessage = (ev: MessageEvent<HashResponse>) => {
          pending.get(ev.data.id)?.(ev.data)
          pending.delete(ev.data.id)
        }
      }

      const id = next++

      return new Promise((resolve, reject) => {
        pending.set(id, (r) =>
          'error' in r
            ? reject(
                new ApiClientError(
                  0,
                  r.error === 'NotFoundError'
                    ? 'FILE_UNREADABLE'
                    : 'FILE_CHANGED',
                  r.error
                )
              )
            : resolve(r)
        )
        worker!.postMessage({ id, blob } satisfies HashRequest)
      })
    },
    dispose() {
      worker?.terminate()
    }
  }
}

export class KlappeUploader extends BasePlugin<
  Options,
  UploadMeta,
  UploadBody
> {
  #files = new TaskQueue({ concurrency: UPLOAD_DEFAULTS.fileConcurrency })
  #parts = new TaskQueue({ concurrency: UPLOAD_DEFAULTS.partConcurrency })
  #runs = new Map<string, AbortController>()
  #hasher = createHasher()
  #paused = false
  #resumed = new Set<() => void>()

  constructor(uppy: Uppy<UploadMeta, UploadBody>, opts: Options) {
    super(uppy, opts)
    this.id = 'KlappeUploader'
    this.type = 'uploader'
  }

  override install(): void {
    this.uppy.setState({
      capabilities: {
        ...this.uppy.getState().capabilities,
        resumableUploads: true
      }
    })
    this.uppy.addUploader(this.#upload)
    this.uppy.on('pause-all', this.#pauseAll)
    this.uppy.on('resume-all', this.#resumeAll)
    this.uppy.on('file-removed', this.#abort)
  }

  override uninstall(): void {
    this.uppy.removeUploader(this.#upload)
    this.uppy.off('pause-all', this.#pauseAll)
    this.uppy.off('resume-all', this.#resumeAll)
    this.uppy.off('file-removed', this.#abort)

    for (const run of this.#runs.values()) {
      run.abort()
    }

    this.#hasher.dispose()
  }

  #pauseAll = () => {
    this.#paused = true

    for (const run of this.#runs.values()) {
      run.abort()
    }
  }

  #resumeAll = () => {
    this.#paused = false

    for (const wake of this.#resumed) {
      wake()
    }
  }

  #abort = (file: KlappeFile | undefined) => {
    if (file) {
      this.#runs.get(file.id)?.abort()
    }
  }

  #upload = async (ids: string[]): Promise<void> => {
    const files = ids.map((id) => this.uppy.getFile(id)).filter(Boolean)
    this.uppy.emit('upload-start', files)

    await Promise.allSettled(
      ids.map((id) => this.#files.add(() => this.#uploadFile(id)))
    )
  }

  async #uploadFile(id: string): Promise<void> {
    for (let restarts = 0; ; ) {
      while (this.#paused) {
        await new Promise<void>((wake) => this.#resumed.add(wake))
        this.#resumed.clear()
      }

      const file = this.uppy.getFile(id)

      if (!file) {
        return
      }

      const run = new AbortController()
      this.#runs.set(id, run)

      try {
        await this.#send(file, run.signal)

        return
      } catch (e) {
        if (run.signal.aborted) {
          continue
        }

        if (isNetworkError(e)) {
          await waitOnline(run.signal).catch(() => undefined)
          continue
        }

        const code = errorCode(e)

        if (
          (code === 'UPLOAD_NOT_FOUND' || code === 'UPLOAD_STORAGE_EXPIRED') &&
          restarts++ < MAX_SESSION_RESTARTS
        ) {
          continue
        }

        this.uppy.emit('upload-error', this.uppy.getFile(id), e as Error)

        return
      } finally {
        this.#runs.delete(id)
      }
    }
  }

  async #send(file: KlappeFile, signal: AbortSignal): Promise<void> {
    const { code } = this.opts
    const data = file.data as File

    const init = await api.initUpload(code, {
      clientPath: file.meta.clientPath,
      size: data.size,
      lastModified: data.lastModified,
      uploadId: file.meta.uploadId,
      uploaderName: this.opts.uploaderName()
    })

    signal.throwIfAborted()

    if (init.action === 'skip') {
      this.#success(file, init.file, true)

      return
    }

    const s = init.upload
    this.uppy.setFileMeta(file.id, {
      ...file.meta,
      clientPath: s.clientPath,
      uploadId: s.id,
      targetPath: s.path,
      renamed: s.renamed
    })

    const crcs = new Map(s.parts.map((p) => [p.partNumber, p.crc32]))
    const sent = new Map<number, number>()

    for (const p of s.parts) {
      sent.set(p.partNumber, partLength(s.size, p.partNumber, s.partSize))
    }

    const progress = () =>
      this.uppy.emit('upload-progress', this.uppy.getFile(file.id), {
        uploadStarted: file.progress.uploadStarted ?? Date.now(),
        bytesUploaded: [...sent.values()].reduce((a, b) => a + b, 0),
        bytesTotal: s.size
      })

    progress()

    const parts = new AbortController()
    signal.addEventListener('abort', () => parts.abort(signal.reason))

    let finished: FileDto | undefined

    const missing = Array.from({ length: s.partCount }, (_, i) => i + 1).filter(
      (n) => !crcs.has(n)
    )

    await Promise.all(
      missing.map((n) =>
        this.#parts
          .add(async () => {
            const { start, end } = partRange(s.size, n, s.partSize)
            const blob = data.slice(start, end)

            const res = await this.#putPart(
              code,
              s.id,
              n,
              blob,
              parts.signal,
              (loaded) => {
                sent.set(n, loaded)
                progress()
              }
            )

            crcs.set(n, res.crc32)
            finished ??= res.file
          })
          .abortOn(parts.signal)
          .catch((e: unknown) => {
            parts.abort(e)
            throw e
          })
      )
    )

    if (!finished) {
      let crc = crcs.get(1)!

      for (let n = 2; n <= s.partCount; n++) {
        crc = crc32Combine(crc, crcs.get(n)!, partLength(s.size, n, s.partSize))
      }

      finished = (await api.completeUpload(code, s.id, crc)).file
    }

    this.#success(file, finished, false)
  }

  /** Hash and PUT one part; the server answers 422 when R2's MD5 differs (file changed): re-read once. */
  async #putPart(
    code: string,
    uploadId: string,
    n: number,
    blob: Blob,
    signal: AbortSignal,
    onProgress: (loaded: number) => void
  ): Promise<{ crc32: number; file?: FileDto }> {
    for (let attempt = 0; ; attempt++) {
      const { md5, crc32 } = await this.#hasher.hash(blob)

      const stall = new AbortController()

      try {
        const xhr = await fetcher(api.partUrl(code, uploadId, n), {
          method: 'PUT',
          body: blob,
          headers: { 'x-part-md5': md5, 'x-part-crc32': String(crc32) },
          signal: AbortSignal.any([signal, stall.signal]),
          retries: UPLOAD_DEFAULTS.retries,
          timeout: PART_STALL_MS,
          onTimeout: () => stall.abort(),
          shouldRetry: (x) =>
            navigator.onLine &&
            (x.status === 0 || x.status === 429 || x.status >= 500),
          onUploadProgress: (ev) => onProgress(ev.loaded)
        })

        onProgress(blob.size)
        const body = JSON.parse(xhr.responseText) as { file?: FileDto }

        return { crc32, file: body.file }
      } catch (e) {
        if (signal.aborted) {
          throw signal.reason
        }

        const err =
          e instanceof NetworkError && e.request && e.request.status > 0
            ? await toApiClientError(
                new Response(e.request.responseText, {
                  status: e.request.status
                })
              )
            : new ApiClientError(0, 'NETWORK', String(e))

        if (err.code !== 'PART_HASH_MISMATCH') {
          throw err
        }

        if (attempt > 0) {
          throw new ApiClientError(
            422,
            'FILE_CHANGED',
            'The file changed while it was uploading'
          )
        }
      }
    }
  }

  #success(file: KlappeFile, dto: FileDto, skipped: boolean): void {
    this.uppy.emit('upload-success', this.uppy.getFile(file.id), {
      status: 200,
      body: { file: dto, skipped },
      uploadURL: dto.downloadUrl
    })
  }
}
