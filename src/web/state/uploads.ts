/**
 * Bridges one UploadEngine (src/web/upload) to signals. Snapshots are mirrored at most every
 * 200 ms so a 2,000-file camera card does not re-render the page on every progress event.
 */
import { signal, type Signal } from '@preact/signals'
import type { FileDto, IncompleteUploadDto } from '../../shared/api'
import {
  createUploadEngine,
  type UploadEngine,
  type UploadSnapshot,
  type UploadSource
} from '../upload'

const MIRROR_INTERVAL_MS = 200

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

export interface UploadStore {
  readonly snapshot: Signal<UploadSnapshot>
  /** Set when the engine could not be created (e.g. an unsupported browser). */
  readonly failed: Signal<boolean>
  add(sources: UploadSource[]): void
  pause(): void
  resume(): void
  cancelFile(key: string): Promise<void>
  retryFile(key: string): void
  clearFinished(): void
  dispose(): void
}

export function createUploadStore(
  code: string,
  handlers: {
    onFileReady: (file: FileDto) => void
    onLinkInvalid: () => void
    getIncompleteUploads?: () => IncompleteUploadDto[] | null
  }
): UploadStore {
  const snapshot = signal<UploadSnapshot>(EMPTY_SNAPSHOT)
  const failed = signal(false)
  let engine: UploadEngine | null = null
  let unsubscribe: (() => void) | null = null
  let pending: UploadSnapshot | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastFlush = 0
  let lastActive = false

  const flush = () => {
    timer = null

    if (!pending) {
      return
    }

    snapshot.value = pending
    pending = null
    lastFlush = Date.now()
  }

  const onSnapshot = (s: UploadSnapshot) => {
    pending = s

    // State changes that matter for the leave guard / buttons are shown at once.
    const urgent =
      s.active !== lastActive ||
      s.paused !== snapshot.value.paused ||
      s.files.length !== snapshot.value.files.length

    lastActive = s.active

    if (urgent || Date.now() - lastFlush >= MIRROR_INTERVAL_MS) {
      if (timer) {
        clearTimeout(timer)
      }

      flush()
    } else if (!timer) {
      timer = setTimeout(flush, MIRROR_INTERVAL_MS)
    }
  }

  const ensure = (): UploadEngine | null => {
    if (engine) {
      return engine
    }

    try {
      engine = createUploadEngine({
        code,
        onFileReady: handlers.onFileReady,
        onLinkInvalid: handlers.onLinkInvalid,
        getIncompleteUploads: handlers.getIncompleteUploads
      })
      unsubscribe = engine.subscribe(onSnapshot)
      onSnapshot(engine.getSnapshot())

      return engine
    } catch (e) {
      console.error(e)
      failed.value = true

      return null
    }
  }

  return {
    snapshot,
    failed,
    add: (sources) => {
      if (sources.length > 0) {
        ensure()?.add(sources)
      }
    },
    pause: () => engine?.pause(),
    resume: () => engine?.resume(),
    cancelFile: async (key) => {
      await engine?.cancelFile(key)
    },
    retryFile: (key) => engine?.retryFile(key),
    clearFinished: () => engine?.clearFinished(),
    dispose: () => {
      if (timer) {
        clearTimeout(timer)
      }

      unsubscribe?.()
      engine?.dispose()
      engine = null
    }
  }
}
