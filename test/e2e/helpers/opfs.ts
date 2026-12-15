/**
 * File System Access test doubles for Chromium.
 *
 * Playwright cannot drive the native directory picker, so `showDirectoryPicker` is replaced (init
 * script) by a function that returns a directory inside the Origin Private File System. The real
 * download engine then writes through the same FileSystemDirectoryHandle / createWritable API, and
 * the test reads the bytes back from OPFS.
 */
import type { BrowserContext, Page } from '@playwright/test'

/** Directory in the OPFS root that the mocked picker "picks". */
export const PICKED_DIR = 'klappe-e2e-picked'

/** Mocks window.showDirectoryPicker → OPFS/<PICKED_DIR> (and records the options it was called with). */
export async function installOpfsDirectoryPicker(
  context: BrowserContext,
  picked = PICKED_DIR
): Promise<void> {
  await context.addInitScript((dirName: string) => {
    const calls: unknown[] = []
    Object.defineProperty(window, '__klappePickerCalls', {
      value: calls,
      configurable: true
    })

    const picker = async (
      options?: unknown
    ): Promise<FileSystemDirectoryHandle> => {
      calls.push(options ?? null)
      const root = await navigator.storage.getDirectory()

      return root.getDirectoryHandle(dirName, { create: true })
    }

    Object.defineProperty(window, 'showDirectoryPicker', {
      value: picker,
      configurable: true,
      writable: true
    })
  }, picked)
}

/** Removes showDirectoryPicker so a Chromium page takes the ZIP path like Safari/Firefox. */
export async function removeDirectoryPicker(
  context: BrowserContext
): Promise<void> {
  await context.addInitScript(() => {
    Reflect.deleteProperty(window, 'showDirectoryPicker')
    Reflect.deleteProperty(
      Object.getPrototypeOf(window) as object,
      'showDirectoryPicker'
    )

    if (typeof Window !== 'undefined') {
      Reflect.deleteProperty(Window.prototype, 'showDirectoryPicker')
    }
  })
}

export interface OpfsFile {
  /** Path relative to the picked directory, "/"-separated. */
  path: string
  size: number
}

/** Lists every file below OPFS/<picked> (recursive). Ignores Chrome's *.crswap temp files. */
export async function listOpfs(
  page: Page,
  picked = PICKED_DIR
): Promise<OpfsFile[]> {
  return page.evaluate(async (dirName: string) => {
    interface IterableDir {
      values(): AsyncIterable<FileSystemDirectoryHandle | FileSystemFileHandle>
    }

    const out: { path: string; size: number }[] = []
    const root = await navigator.storage.getDirectory()
    let start: FileSystemDirectoryHandle

    try {
      start = await root.getDirectoryHandle(dirName)
    } catch {
      return out
    }

    const walk = async (
      dir: FileSystemDirectoryHandle,
      prefix: string
    ): Promise<void> => {
      for await (const h of (dir as unknown as IterableDir).values()) {
        const p = prefix ? `${prefix}/${h.name}` : h.name

        if (h.kind === 'directory') {
          await walk(h as FileSystemDirectoryHandle, p)
        } else if (!h.name.endsWith('.crswap')) {
          out.push({
            path: p,
            size: (await (h as FileSystemFileHandle).getFile()).size
          })
        }
      }
    }

    await walk(start, '')

    return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  }, picked)
}

/** SHA-256 (hex) of OPFS/<picked>/<path>. */
export async function sha256Opfs(
  page: Page,
  filePath: string,
  picked = PICKED_DIR
): Promise<string> {
  return page.evaluate(
    async ({ dirName, rel }: { dirName: string; rel: string }) => {
      let dir = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle(dirName)

      const segs = rel.split('/')

      for (const s of segs.slice(0, -1)) {
        dir = await dir.getDirectoryHandle(s)
      }

      const file = await (
        await dir.getFileHandle(segs[segs.length - 1]!)
      ).getFile()

      const digest = new Uint8Array(
        await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
      )

      return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
    },
    { dirName: picked, rel: filePath }
  )
}

/** Writes `text` to OPFS/<picked>/<path>, creating directories (simulates a foreign file on disk). */
export async function writeOpfsFile(
  page: Page,
  filePath: string,
  text: string,
  picked = PICKED_DIR
): Promise<void> {
  await page.evaluate(
    async ({
      dirName,
      rel,
      content
    }: {
      dirName: string
      rel: string
      content: string
    }) => {
      let dir = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle(dirName, { create: true })

      const segs = rel.split('/')

      for (const s of segs.slice(0, -1)) {
        dir = await dir.getDirectoryHandle(s, { create: true })
      }

      const fh = await dir.getFileHandle(segs[segs.length - 1]!, {
        create: true
      })

      const w = await fh.createWritable()
      await w.write(content)
      await w.close()
    },
    { dirName: picked, rel: filePath, content: text }
  )
}

/** Truncates OPFS/<picked>/<path> to `length` bytes (simulates an interrupted directory download). */
export async function truncateOpfsFile(
  page: Page,
  filePath: string,
  length: number,
  picked = PICKED_DIR
): Promise<void> {
  await page.evaluate(
    async ({
      dirName,
      rel,
      len
    }: {
      dirName: string
      rel: string
      len: number
    }) => {
      let dir = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle(dirName)

      const segs = rel.split('/')

      for (const s of segs.slice(0, -1)) {
        dir = await dir.getDirectoryHandle(s)
      }

      const fh = await dir.getFileHandle(segs[segs.length - 1]!)
      const w = await fh.createWritable({ keepExistingData: true })
      await w.truncate(len)
      await w.close()
    },
    { dirName: picked, rel: filePath, len: length }
  )
}

/** Deletes OPFS/<picked>/<path>. */
export async function removeOpfsEntry(
  page: Page,
  filePath: string,
  picked = PICKED_DIR
): Promise<void> {
  await page.evaluate(
    async ({ dirName, rel }: { dirName: string; rel: string }) => {
      let dir = await (
        await navigator.storage.getDirectory()
      ).getDirectoryHandle(dirName)

      const segs = rel.split('/')

      for (const s of segs.slice(0, -1)) {
        dir = await dir.getDirectoryHandle(s)
      }

      await dir.removeEntry(segs[segs.length - 1]!, { recursive: true })
    },
    { dirName: picked, rel: filePath }
  )
}

/** How often the mocked picker was called (the engine must call it from the click). */
export async function pickerCalls(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      (
        (window as unknown as { __klappePickerCalls?: unknown[] })
          .__klappePickerCalls ?? []
      ).length
  )
}
