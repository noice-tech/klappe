/**
 * Ownership records for the directory download.
 *
 * IndexedDB `klappe-download-cache`:
 *   - store `roots`: `{ id, handle }` — the root directory handles we have written into. A root is
 *     matched with `FileSystemHandle.isSameEntry()`, never by name.
 *   - store `files`: key `[rootId, relDiskPath]` → `{ fileId, sha256, size }`.
 *
 * A record is written BEFORE the first byte of a file is written and is the only proof that an
 * existing file on disk was written by Klappe. Without a matching record an existing file is never
 * overwritten or appended to.
 *
 * IndexedDB is best effort: if it is unavailable (private mode, quota, a browser that cannot clone
 * handles), records are kept in memory for this run only. The consequence is safe — on a later run
 * the files look foreign and are saved under new names instead of being resumed.
 */

const DB_NAME = 'klappe-download-cache'
const DB_VERSION = 1
const ROOTS = 'roots'
const FILES = 'files'

export interface OwnershipRecord {
  fileId: string
  sha256: string
  size: number
}

export interface OwnershipStore {
  get(relDiskPath: string): Promise<OwnershipRecord | null>
  put(relDiskPath: string, record: OwnershipRecord): Promise<void>
  close(): void
}

interface RootRow {
  id?: number
  handle: FileSystemDirectoryHandle
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error ?? new Error('IndexedDB request failed'))
  })
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () =>
      reject(tx.error ?? new Error('IndexedDB transaction failed'))
    tx.onabort = () =>
      reject(tx.error ?? new Error('IndexedDB transaction aborted'))
  })
}

function openDb(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'))

      return
    }

    const open = indexedDB.open(DB_NAME, DB_VERSION)
    open.onupgradeneeded = () => {
      const db = open.result

      if (!db.objectStoreNames.contains(ROOTS)) {
        db.createObjectStore(ROOTS, { keyPath: 'id', autoIncrement: true })
      }

      if (!db.objectStoreNames.contains(FILES)) {
        db.createObjectStore(FILES)
      }
    }

    open.onsuccess = () => {
      const db = open.result
      // Another tab upgrading the schema must not be blocked by us.
      db.onversionchange = () => db.close()
      resolve(db)
    }

    open.onerror = () =>
      reject(open.error ?? new Error('IndexedDB open failed'))
    open.onblocked = () => reject(new Error('IndexedDB open blocked'))
  })
}

async function findOrCreateRoot(
  db: IDBDatabase,
  root: FileSystemDirectoryHandle
): Promise<number> {
  const rows = await req(
    db.transaction(ROOTS, 'readonly').objectStore(ROOTS).getAll() as IDBRequest<
      RootRow[]
    >
  )

  for (const row of rows) {
    try {
      if (row.id !== undefined && (await row.handle.isSameEntry(root))) {
        return row.id
      }
    } catch {
      // A stale handle (directory deleted, permission gone) simply does not match.
    }
  }

  const tx = db.transaction(ROOTS, 'readwrite')

  const id = await req(
    tx.objectStore(ROOTS).add({ handle: root } satisfies RootRow)
  )

  await txDone(tx)

  return id as number
}

function isRecord(v: unknown): v is OwnershipRecord {
  if (typeof v !== 'object' || v === null) {
    return false
  }

  const r = v as Record<string, unknown>

  return (
    typeof r.fileId === 'string' &&
    typeof r.sha256 === 'string' &&
    typeof r.size === 'number'
  )
}

class MemoryStore implements OwnershipStore {
  private readonly map = new Map<string, OwnershipRecord>()
  get(relDiskPath: string): Promise<OwnershipRecord | null> {
    return Promise.resolve(this.map.get(relDiskPath) ?? null)
  }
  put(relDiskPath: string, record: OwnershipRecord): Promise<void> {
    this.map.set(relDiskPath, { ...record })

    return Promise.resolve()
  }
  close(): void {
    this.map.clear()
  }
}

class IdbStore implements OwnershipStore {
  /** Mirrors every write, so a failing IndexedDB write later in the run cannot lose ownership. */
  private readonly memory = new MemoryStore()
  constructor(
    private readonly db: IDBDatabase,
    private readonly rootId: number
  ) {}

  async get(relDiskPath: string): Promise<OwnershipRecord | null> {
    const mem = await this.memory.get(relDiskPath)

    if (mem) {
      return mem
    }

    try {
      const v: unknown = await req(
        this.db
          .transaction(FILES, 'readonly')
          .objectStore(FILES)
          .get([this.rootId, relDiskPath])
      )

      return isRecord(v)
        ? { fileId: v.fileId, sha256: v.sha256, size: v.size }
        : null
    } catch {
      return null
    }
  }

  async put(relDiskPath: string, record: OwnershipRecord): Promise<void> {
    await this.memory.put(relDiskPath, record)

    try {
      const tx = this.db.transaction(FILES, 'readwrite')
      tx.objectStore(FILES).put(
        { fileId: record.fileId, sha256: record.sha256, size: record.size },
        [this.rootId, relDiskPath]
      )
      await txDone(tx)
    } catch {
      // Best effort: the in-memory mirror still protects this run.
    }
  }

  close(): void {
    this.memory.close()
    this.db.close()
  }
}

/** Open the ownership records of `root` (the `<picked>/<rootName>` directory). Never rejects. */
export async function openOwnershipStore(
  root: FileSystemDirectoryHandle
): Promise<OwnershipStore> {
  let db: IDBDatabase | null = null

  try {
    db = await openDb()
    const rootId = await findOrCreateRoot(db, root)

    return new IdbStore(db, rootId)
  } catch {
    db?.close()

    return new MemoryStore()
  }
}
