/**
 * IndexedDB convenience cache for resumable whole-file hash states.
 * Database `klappe-upload-cache`, store `hashState`, key = uploadId.
 *
 * The server is the authority; this cache only saves re-reading the already-uploaded prefix of a
 * file on resume. It may be missing (private mode, Safari ITP eviction) or stale. Every function is
 * best effort: failures resolve to null/undefined and are never thrown.
 */
import { UPLOAD_IDLE_TTL_MS } from '../../shared/constants'
import type { CachedHashState, HashStateCache } from './ports'

const DB_NAME = 'klappe-upload-cache'
const DB_VERSION = 1
const STORE = 'hashState'

/** Entries older than the server's idle TTL (+1 day margin) can never match a live session. */
const MAX_AGE_MS = UPLOAD_IDLE_TTL_MS + 24 * 60 * 60 * 1000

interface StoredEntry extends CachedHashState {
  uploadId: string
  savedAt: number
}

function isStoredEntry(v: unknown): v is StoredEntry {
  if (!v || typeof v !== 'object') {
    return false
  }

  const e = v as Partial<StoredEntry>

  return (
    typeof e.uploadId === 'string' &&
    typeof e.partSize === 'number' &&
    typeof e.size === 'number' &&
    typeof e.savedAt === 'number' &&
    !!e.state &&
    e.state.sha256 instanceof Uint8Array &&
    e.state.crc32 instanceof Uint8Array &&
    typeof e.state.partsHashed === 'number'
  )
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onabort = () => reject(tx.error)
    tx.onerror = () => reject(tx.error)
  })
}

export function createIndexedDbCache(
  now: () => number = Date.now
): HashStateCache {
  let dbPromise: Promise<IDBDatabase | null> | null = null

  const open = (): Promise<IDBDatabase | null> => {
    if (dbPromise) {
      return dbPromise
    }

    dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      let r: IDBOpenDBRequest

      try {
        if (typeof indexedDB === 'undefined') {
          return resolve(null)
        }

        r = indexedDB.open(DB_NAME, DB_VERSION)
      } catch {
        return resolve(null)
      }

      r.onupgradeneeded = () => {
        const db = r.result

        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'uploadId' })
        }
      }

      r.onsuccess = () => {
        const db = r.result
        // Another tab upgrading the schema: step aside.
        db.onversionchange = () => {
          db.close()
          dbPromise = null
        }

        resolve(db)
        void prune(db)
      }

      r.onerror = () => resolve(null)
      r.onblocked = () => resolve(null)
    })

    return dbPromise
  }

  const prune = async (db: IDBDatabase): Promise<void> => {
    try {
      const tx = db.transaction(STORE, 'readwrite')
      const store = tx.objectStore(STORE)
      const cutoff = now() - MAX_AGE_MS
      const cursorReq = store.openCursor()
      cursorReq.onsuccess = () => {
        const cur = cursorReq.result

        if (!cur) {
          return
        }

        const v: unknown = cur.value

        if (!isStoredEntry(v) || v.savedAt < cutoff) {
          cur.delete()
        }

        cur.continue()
      }

      await txDone(tx)
    } catch {
      /* best effort */
    }
  }

  return {
    async load(uploadId) {
      try {
        const db = await open()

        if (!db) {
          return null
        }

        const tx = db.transaction(STORE, 'readonly')
        const v: unknown = await req(tx.objectStore(STORE).get(uploadId))

        if (!isStoredEntry(v)) {
          return null
        }

        return { partSize: v.partSize, size: v.size, state: v.state }
      } catch {
        return null
      }
    },
    async save(uploadId, entry) {
      try {
        const db = await open()

        if (!db) {
          return
        }

        const tx = db.transaction(STORE, 'readwrite')

        const value: StoredEntry = {
          uploadId,
          partSize: entry.partSize,
          size: entry.size,
          state: {
            sha256: new Uint8Array(entry.state.sha256),
            crc32: new Uint8Array(entry.state.crc32),
            partsHashed: entry.state.partsHashed
          },
          savedAt: now()
        }

        tx.objectStore(STORE).put(value)
        await txDone(tx)
      } catch {
        /* best effort (quota, private mode) */
      }
    },
    async remove(uploadId) {
      try {
        const db = await open()

        if (!db) {
          return
        }

        const tx = db.transaction(STORE, 'readwrite')
        tx.objectStore(STORE).delete(uploadId)
        await txDone(tx)
      } catch {
        /* best effort */
      }
    }
  }
}

/** A cache that stores nothing (tests, or when IndexedDB is unavailable). */
export const noopCache: HashStateCache = {
  load: async () => null,
  save: async () => undefined,
  remove: async () => undefined
}
