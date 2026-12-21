/**
 * "Download all" / per-folder downloads for one share page. Chrome/Edge write
 * into a picked directory (resumable per file); other browsers get the ZIP archive list. Only one
 * job is shown at a time; a running directory download must be cancelled before another starts.
 */
import { signal, type Signal } from '@preact/signals'
import type {
  AnyErrorCode,
  FileDto,
  ZipArchiveDto,
  ZipManifestDto
} from '../../shared/api'
import { baseName } from '../../shared/paths'
import { ApiClientError } from '../lib/api-client'
import { accessLost } from '../lib/errors'
import {
  getZipManifest,
  isZipArchiveCurrent,
  pickDirectory,
  startDirectoryDownload,
  supportsDirectoryDownload,
  type DirectoryDownloadEngine,
  type DownloadSnapshot
} from '../download'

const MIRROR_INTERVAL_MS = 200

export interface DirectoryJob {
  mode: 'directory'
  prefix: string
  rootName: string
  dirName: string
  snapshot: DownloadSnapshot
  /** Error before the engine could start (picker failed). */
  error: AnyErrorCode | null
}

export interface ZipJob {
  mode: 'zip'
  prefix: string
  rootName: string
  status: 'loading' | 'ready' | 'error'
  manifest: ZipManifestDto | null
  error: AnyErrorCode | null
  /** True after the manifest was re-fetched because the folder changed. */
  refreshed: boolean
}

export type DownloadJob = DirectoryJob | ZipJob

export interface DownloadStore {
  readonly job: Signal<DownloadJob | null>
  readonly directorySupported: boolean
  /** Call straight from a click (the directory picker needs the user gesture). */
  startDirectory(prefix: string): Promise<void>
  startZip(prefix: string, autoStart: boolean): Promise<void>
  /** Re-fetch the ZIP manifest after the folder changed (stale `v` links would answer 412). */
  refreshZip(): Promise<void>
  /**
   * Start one archive of the current manifest (call from the link's click). Checks first that the
   * link is still current: a navigation download of a stale link would save the 412 error body.
   * A stale link re-fetches the manifest and shows the "links refreshed" notice instead.
   */
  openZipArchive(archive: ZipArchiveDto): Promise<void>
  pause(): void
  resume(): void
  cancel(): void
  close(): void
  isBusy(): boolean
  dispose(): void
}

function rootNameFor(prefix: string, folderName: string): string {
  return prefix === '' ? folderName : baseName(prefix)
}

function errorCode(e: unknown): AnyErrorCode {
  if (e instanceof ApiClientError) {
    return e.code
  }

  const name = (e as Error)?.name

  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return 'PERMISSION_DENIED'
  }

  return 'UNKNOWN'
}

/** Start a navigation download without leaving the page. */
export function triggerDownload(url: string): void {
  const a = document.createElement('a')
  a.href = url
  a.download = ''
  a.rel = 'noopener'
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

export function createDownloadStore(
  code: string,
  context: {
    files: () => readonly FileDto[]
    dirs: () => readonly string[]
    folderName: () => string
  }
): DownloadStore {
  const job = signal<DownloadJob | null>(null)
  let engine: DirectoryDownloadEngine | null = null
  let unsubscribe: (() => void) | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending: DownloadSnapshot | null = null
  let lastFlush = 0
  let zipRequest = 0

  const stopEngine = (cancel: boolean) => {
    if (timer) {
      clearTimeout(timer)
    }

    timer = null
    unsubscribe?.()
    unsubscribe = null

    if (cancel) {
      engine?.cancel()
    }

    engine = null
  }

  const flush = () => {
    timer = null
    const cur = job.value

    if (!pending || !cur || cur.mode !== 'directory') {
      return
    }

    job.value = { ...cur, snapshot: pending }
    pending = null
    lastFlush = Date.now()
  }

  const onSnapshot = (s: DownloadSnapshot) => {
    pending = s
    const cur = job.value

    const urgent =
      !cur ||
      cur.mode !== 'directory' ||
      cur.snapshot.active !== s.active ||
      cur.snapshot.paused !== s.paused

    if (urgent || Date.now() - lastFlush >= MIRROR_INTERVAL_MS) {
      if (timer) {
        clearTimeout(timer)
      }

      flush()
    } else if (!timer) {
      timer = setTimeout(flush, MIRROR_INTERVAL_MS)
    }
  }

  const isBusy = () => {
    const cur = job.value

    return cur?.mode === 'directory' && cur.snapshot.active
  }

  async function startDirectory(prefix: string): Promise<void> {
    if (isBusy()) {
      return
    }

    const rootName = rootNameFor(prefix, context.folderName())
    // EXTERNAL: showDirectoryPicker() needs transient user activation, so it runs before the first await.
    const picking = pickDirectory()
    let dir: FileSystemDirectoryHandle | null

    try {
      dir = await picking
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') {
        return
      }

      job.value = {
        mode: 'directory',
        prefix,
        rootName,
        dirName: '',
        snapshot: {
          files: [],
          totalBytes: 0,
          writtenBytes: 0,
          bytesPerSecond: 0,
          etaSeconds: null,
          active: false,
          paused: false
        },
        error: errorCode(e)
      }

      return
    }

    if (!dir) {
      return
    }

    stopEngine(false)

    try {
      engine = startDirectoryDownload(
        {
          code,
          prefix,
          files: context.files(),
          dirs: context.dirs(),
          rootName
        },
        dir
      )
    } catch (e) {
      console.error(e)
      job.value = {
        mode: 'directory',
        prefix,
        rootName,
        dirName: dir.name,
        snapshot: {
          files: [],
          totalBytes: 0,
          writtenBytes: 0,
          bytesPerSecond: 0,
          etaSeconds: null,
          active: false,
          paused: false
        },
        error: errorCode(e)
      }

      return
    }

    job.value = {
      mode: 'directory',
      prefix,
      rootName,
      dirName: dir.name,
      snapshot: engine.getSnapshot(),
      error: null
    }
    unsubscribe = engine.subscribe(onSnapshot)
  }

  async function loadZip(
    prefix: string,
    autoStart: boolean,
    refreshed: boolean
  ): Promise<void> {
    const req = ++zipRequest
    const rootName = rootNameFor(prefix, context.folderName())
    const prev = job.value

    const keepManifest =
      prev?.mode === 'zip' && prev.prefix === prefix ? prev.manifest : null

    job.value = {
      mode: 'zip',
      prefix,
      rootName,
      status: 'loading',
      manifest: keepManifest,
      error: null,
      refreshed: false
    }

    try {
      const manifest = await getZipManifest(code, prefix)

      if (req !== zipRequest) {
        return
      }

      const changed =
        refreshed &&
        keepManifest !== null &&
        JSON.stringify(keepManifest.archives.map((a) => a.etag)) !==
          JSON.stringify(manifest.archives.map((a) => a.etag))

      job.value = {
        mode: 'zip',
        prefix,
        rootName,
        status: 'ready',
        manifest,
        error: null,
        refreshed: changed
      }

      if (autoStart && manifest.archives.length === 1) {
        triggerDownload(manifest.archives[0]!.url)
      }
    } catch (e) {
      if (req !== zipRequest) {
        return
      }

      job.value = {
        mode: 'zip',
        prefix,
        rootName,
        status: 'error',
        manifest: null,
        error: errorCode(e),
        refreshed: false
      }
    }
  }

  return {
    job,
    directorySupported: supportsDirectoryDownload(),
    startDirectory,
    startZip: async (prefix, autoStart) => {
      if (isBusy()) {
        return
      }

      stopEngine(false)
      await loadZip(prefix, autoStart, false)
    },
    refreshZip: async () => {
      const cur = job.value

      if (cur?.mode !== 'zip' || cur.status === 'loading') {
        return
      }

      await loadZip(cur.prefix, false, true)
    },
    openZipArchive: async (archive) => {
      const cur = job.value

      if (cur?.mode !== 'zip' || cur.status !== 'ready') {
        return
      }

      const req = zipRequest
      let current: boolean

      try {
        current = await isZipArchiveCurrent(archive)
      } catch (e) {
        if (e instanceof ApiClientError && accessLost(e.code)) {
          if (req === zipRequest) {
            job.value = {
              ...cur,
              status: 'error',
              manifest: null,
              error: e.code,
              refreshed: false
            }
          }

          return
        }

        current = true
      }

      if (req !== zipRequest) {
        return
      }

      if (current) {
        triggerDownload(archive.url)

        return
      }

      await loadZip(cur.prefix, false, true)
    },
    pause: () => engine?.pause(),
    resume: () => engine?.resume(),
    cancel: () => {
      engine?.cancel()
    },
    close: () => {
      if (isBusy()) {
        return
      }

      stopEngine(false)
      zipRequest++
      job.value = null
    },
    isBusy,
    dispose: () => {
      zipRequest++
      stopEngine(true)
    }
  }
}
