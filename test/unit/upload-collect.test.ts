import { describe, expect, it } from 'vitest'
import {
  isUnreadableSource,
  sourcesFromFiles,
  walkEntries,
  type WalkDirectoryEntry,
  type WalkEntry,
  type WalkFileEntry
} from '../../src/web/upload/collect-walk'

function fileEntry(
  fullPath: string,
  opts: { fail?: boolean; size?: number } = {}
): WalkFileEntry {
  const name = fullPath.slice(fullPath.lastIndexOf('/') + 1)

  return {
    isFile: true,
    isDirectory: false,
    name,
    fullPath,
    file(ok, bad) {
      setTimeout(() => {
        if (opts.fail) {
          bad?.(new DOMException('gone', 'NotFoundError'))
        } else {
          ok(
            new File([new Uint8Array(opts.size ?? 1)], name, {
              lastModified: 1
            })
          )
        }
      }, 0)
    }
  }
}

/** Directory whose reader returns children in batches of `batch` (Chrome: 100). */
function dirEntry(
  fullPath: string,
  children: WalkEntry[],
  opts: { batch?: number; fail?: boolean } = {}
): WalkDirectoryEntry & { reads: number } {
  const name = fullPath.slice(fullPath.lastIndexOf('/') + 1)

  const d = {
    isFile: false as const,
    isDirectory: true as const,
    name,
    fullPath,
    reads: 0,
    createReader() {
      let pos = 0

      return {
        readEntries(ok: (e: WalkEntry[]) => void, bad?: (e: unknown) => void) {
          d.reads++
          setTimeout(() => {
            if (opts.fail) {
              return bad?.(new DOMException('denied', 'SecurityError'))
            }

            const b = children.slice(pos, pos + (opts.batch ?? 100))
            pos += b.length
            ok(b)
          }, 0)
        }
      }
    }
  }

  return d
}

describe('collect: drag & drop walking', () => {
  it('walks nested folders, keeps relative paths, NFC, skips junk', async () => {
    const nfd = 'Ü'.normalize('NFD')

    const root = dirEntry('/Camera A', [
      fileEntry('/Camera A/.DS_Store'),
      dirEntry('/Camera A/CLIP', [
        fileEntry('/Camera A/CLIP/A001C001.MXF'),
        fileEntry('/Camera A/CLIP/._A001C001.MXF')
      ]),
      fileEntry(`/Camera A/${nfd}bergabe.txt`)
    ])

    const out = await walkEntries([root, fileEntry('/loose.mov')])
    expect(out.map((s) => s.clientPath)).toEqual([
      'Camera A/CLIP/A001C001.MXF',
      'Camera A/Übergabe.txt',
      'loose.mov'
    ])
    expect(out.every((s) => !isUnreadableSource(s))).toBe(true)
  })

  it('calls readEntries until it returns an empty batch (>100 entries)', async () => {
    const children = Array.from({ length: 250 }, (_, i) =>
      fileEntry(`/big/f${String(i).padStart(3, '0')}.bin`)
    )

    const dir = dirEntry('/big', children, { batch: 100 })
    const out = await walkEntries([dir])
    expect(out).toHaveLength(250)
    expect(dir.reads).toBe(4) // 100 + 100 + 50 + []
  })

  it('reports unreadable files and directories instead of dropping them', async () => {
    const out = await walkEntries([
      dirEntry('/ok', [
        fileEntry('/ok/a.mov'),
        fileEntry('/ok/broken.mov', { fail: true })
      ]),
      dirEntry('/locked', [], { fail: true })
    ])

    expect(out.map((s) => [s.clientPath, isUnreadableSource(s)])).toEqual([
      ['ok/a.mov', false],
      ['ok/broken.mov', true],
      ['locked', true]
    ])
  })

  it('drops duplicate paths (same entry dropped twice)', async () => {
    const out = await walkEntries([fileEntry('/a.mov'), fileEntry('/a.mov')])
    expect(out).toHaveLength(1)
  })
})

describe('collect: file inputs', () => {
  it('uses webkitRelativePath || name', () => {
    const a = new File(['x'], 'a.mov')
    const b = new File(['y'], 'b.mov')
    Object.defineProperty(b, 'webkitRelativePath', { value: 'Card/sub/b.mov' })
    const junk = new File([''], '.DS_Store')
    expect(sourcesFromFiles([a, b, junk]).map((s) => s.clientPath)).toEqual([
      'a.mov',
      'Card/sub/b.mov'
    ])
  })
})
