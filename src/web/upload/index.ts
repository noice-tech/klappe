/**
 * The upload queue of one share page: an Uppy instance with the Klappe uploader, mirrored into a
 * signal at most every 200 ms (a 2,000-file camera card must not re-render on every progress event).
 */
import { signal } from '@preact/signals'
import Uppy from '@uppy/core'
import { getDroppedFiles } from '@uppy/core/utils'
import type {
  AnyErrorCode,
  FileDto,
  IncompleteUploadDto
} from '../../shared/api'
import {
  baseName,
  canonicalizeClientPath,
  isIgnoredFileName,
  isUnderPrefix,
  joinPath,
  withoutPrefix
} from '../../shared/paths'
import { api } from '../lib/api-client'
import {
  errorCode,
  KlappeUploader,
  type KlappeFile,
  type UploadBody,
  type UploadMeta
} from './uploader'

export { isUserRetryable, nextStepFor, type NextStep } from './retryable'

/** One file chosen by the user, with its canonical relative path (src/shared/paths.ts). */
export interface UploadSource {
  file: File
  clientPath: string
}

export type FileUploadStatus =
  | 'queued'
  | 'uploading'
  | 'paused'
  | 'done'
  | 'skipped'
  | 'error'

export interface FileUploadState {
  /** Uppy file id. */
  key: string
  clientPath: string
  /** Server-assigned target path; differs from clientPath when renamed. */
  targetPath: string | null
  renamed: boolean
  size: number
  sentBytes: number
  status: FileUploadStatus
  error: AnyErrorCode | null
  uploadId: string | null
}

export interface UploadSnapshot {
  files: readonly FileUploadState[]
  totalBytes: number
  sentBytes: number
  /** Smoothed over ~10 s. */
  bytesPerSecond: number
  etaSeconds: number | null
  /** Any file not done, skipped or failed. */
  active: boolean
  paused: boolean
  online: boolean
}

const MIRROR_INTERVAL_MS = 200
const SPEED_WINDOW_MS = 10_000

export const EMPTY_SNAPSHOT: UploadSnapshot = {
  files: [],
  totalBytes: 0,
  sentBytes: 0,
  bytesPerSecond: 0,
  etaSeconds: null,
  active: false,
  paused: false,
  online: true
}

function toSources(
  files: Iterable<File & { relativePath?: string | null }>
): UploadSource[] {
  const out = new Map<string, UploadSource>()

  for (const file of files) {
    const clientPath = canonicalizeClientPath(
      file.relativePath || file.webkitRelativePath || file.name
    )

    if (
      clientPath &&
      !isIgnoredFileName(baseName(clientPath)) &&
      !out.has(clientPath)
    ) {
      out.set(clientPath, { file, clientPath })
    }
  }

  return [...out.values()]
}

/** Files of a drop, folders walked. MUST be called inside the `drop` handler (the data is gone after it). */
export async function collectFromDataTransfer(
  dt: DataTransfer
): Promise<UploadSource[]> {
  return toSources(await getDroppedFiles(dt))
}

/** Files of an <input type=file> (with or without webkitdirectory). */
export const collectFromFileList = (files: FileList) =>
  toSources(Array.from(files))

/** The folder `sources` go into: `dir`, or one below it when one of them waits there unfinished. */
function targetDir(
  sources: readonly UploadSource[],
  dir: string,
  unfinished: readonly IncompleteUploadDto[]
): string {
  let target = dir

  for (const { file, clientPath } of sources) {
    for (const u of unfinished) {
      if (
        u.size !== file.size ||
        u.lastModified !== file.lastModified ||
        !isUnderPrefix(u.clientPath, dir)
      ) {
        continue
      }

      if (u.clientPath === joinPath(dir, clientPath)) {
        return dir
      }

      if (u.clientPath.endsWith(`/${clientPath}`)) {
        target = u.clientPath.slice(0, -clientPath.length - 1)
      }
    }
  }

  return target
}

/**
 * Selected files with their path in the shared folder. They go into `dir`, but files that wait unfinished
 * below it continue there, so they can be selected again without opening that folder first. Each selected
 * item is placed on its own: a loose file, or a local folder with everything in it.
 */
export function placeSources(
  sources: readonly UploadSource[],
  dir: string,
  unfinished: readonly IncompleteUploadDto[]
): UploadSource[] {
  const items = Map.groupBy(sources, (s) => s.clientPath.split('/')[0]!)

  return [...items.values()].flatMap((item) => {
    const target = targetDir(item, dir, unfinished)

    return item.map((s) => ({
      ...s,
      clientPath: joinPath(target, s.clientPath)
    }))
  })
}

export type UploadStore = ReturnType<typeof createUploadStore>

export function createUploadStore(
  code: string,
  handlers: {
    uploaderName: () => string | undefined
    onFileReady: (file: FileDto) => void
    onLinkInvalid: () => void
    /** Signed out, or the role in the folder changed. */
    onRefused: () => void
  }
) {
  const uppy = new Uppy<UploadMeta, UploadBody>({ autoProceed: true }).use(
    KlappeUploader,
    { code, uploaderName: handlers.uploaderName }
  )

  const snapshot = signal<UploadSnapshot>(EMPTY_SNAPSHOT)
  let paused = false
  let speed = 0
  let last = { at: Date.now(), sent: 0 }
  let timer: ReturnType<typeof setTimeout> | null = null

  uppy.on('upload-success', (_file, res) => {
    if (res.body) {
      handlers.onFileReady(res.body.file)
    }
  })

  /** Uppy keeps only the message of a file's error; the code is kept here. */
  const errors = new Map<string, AnyErrorCode>()

  uppy.on('upload-error', (file, e) => {
    if (file) {
      errors.set(file.id, errorCode(e))
    }

    switch (errorCode(e)) {
      case 'LINK_INVALID':
        return handlers.onLinkInvalid()
      case 'UNAUTHORIZED':
      case 'NO_ACCESS':
      case 'FORBIDDEN':
        return handlers.onRefused()
    }
  })

  const state = (f: KlappeFile): FileUploadState => {
    const { progress } = f
    const error = f.error ? (errors.get(f.id) ?? 'UNKNOWN') : null

    const status: FileUploadStatus = progress.uploadComplete
      ? f.response?.body?.skipped
        ? 'skipped'
        : 'done'
      : f.error
        ? 'error'
        : paused
          ? 'paused'
          : progress.uploadStarted
            ? 'uploading'
            : 'queued'

    return {
      key: f.id,
      clientPath: f.meta.clientPath,
      targetPath: f.meta.targetPath ?? null,
      renamed: f.meta.renamed ?? false,
      size: f.size ?? 0,
      sentBytes: progress.uploadComplete
        ? (f.size ?? 0)
        : progress.bytesUploaded || 0,
      status,
      error,
      uploadId: f.meta.uploadId ?? null
    }
  }

  const mirror = () => {
    timer = null
    const files = uppy.getFiles().map(state)
    const totalBytes = files.reduce((a, f) => a + f.size, 0)
    const sentBytes = files.reduce((a, f) => a + f.sentBytes, 0)

    const active = files.some(
      (f) =>
        f.status === 'queued' ||
        f.status === 'uploading' ||
        f.status === 'paused'
    )

    const now = Date.now()
    const dt = now - last.at

    if (dt > 0 && !paused) {
      const rate = (Math.max(0, sentBytes - last.sent) * 1000) / dt
      const w = Math.min(1, dt / SPEED_WINDOW_MS)
      speed = speed === 0 ? rate : speed * (1 - w) + rate * w
    }

    last = { at: now, sent: sentBytes }

    snapshot.value = {
      files,
      totalBytes,
      sentBytes,
      bytesPerSecond: active && !paused ? speed : 0,
      etaSeconds:
        active && !paused && speed > 0
          ? (totalBytes - sentBytes) / speed
          : null,
      active,
      paused: paused && active,
      online: navigator.onLine
    }
  }

  const schedule = () => {
    timer ??= setTimeout(mirror, MIRROR_INTERVAL_MS)
  }

  const unsubscribe = uppy.store.subscribe(schedule)
  window.addEventListener('online', schedule)
  window.addEventListener('offline', schedule)

  const byKey = (key: string) => uppy.getFile(key) as KlappeFile | undefined

  return {
    snapshot,
    add(sources: UploadSource[]) {
      const fresh = sources.filter(
        (s) =>
          !uppy
            .getFiles()
            .some(
              (f) =>
                f.meta.clientPath === s.clientPath && f.size === s.file.size
            )
      )

      uppy.addFiles(
        fresh.map((s) => ({
          name: baseName(s.clientPath),
          type: s.file.type,
          data: s.file,
          meta: { clientPath: s.clientPath, relativePath: s.clientPath }
        }))
      )
    },
    pause() {
      paused = true
      uppy.pauseAll()
      mirror()
    },
    resume() {
      paused = false
      uppy.resumeAll()
      mirror()
    },
    /** Stop a file and discard its unfinished session on the server. */
    async cancelFile(key: string) {
      const uploadId = byKey(key)?.meta.uploadId
      uppy.removeFile(key)

      if (uploadId) {
        await api
          .abortUpload(code, uploadId)
          .catch((e: unknown) => console.error(e))
      }
    },
    retryFile(key: string) {
      void uppy.retryUpload(key)
    },
    /** Whether files of this page are still on their way into the folder, also ones the server does not know yet. */
    busyIn: (dir: string) =>
      uppy
        .getFiles()
        .some(
          (f) =>
            !f.progress.uploadComplete &&
            !f.error &&
            isUnderPrefix(f.meta.clientPath, dir)
        ),
    /** The folder `from` is now `to`: failed files are tried again there. */
    dirMoved(from: string, to: string) {
      for (const f of uppy.getFiles()) {
        if (f.error && isUnderPrefix(f.meta.clientPath, from)) {
          uppy.setFileMeta(f.id, {
            clientPath: joinPath(to, withoutPrefix(f.meta.clientPath, from))
          })
        }
      }
    },
    /** Drop files that were deleted from the folder, so the same files can be added again. */
    forget(ids: ReadonlySet<string>) {
      uppy.removeFiles(
        uppy
          .getFiles()
          .filter((f) => ids.has(f.response?.body?.file.id ?? ''))
          .map((f) => f.id)
      )
      mirror()
    },
    clearFinished() {
      uppy.removeFiles(
        uppy
          .getFiles()
          .filter((f) => f.progress.uploadComplete)
          .map((f) => f.id)
      )
    },
    dispose() {
      unsubscribe()
      window.removeEventListener('online', schedule)
      window.removeEventListener('offline', schedule)

      if (timer) {
        clearTimeout(timer)
      }

      uppy.destroy()
    }
  }
}
