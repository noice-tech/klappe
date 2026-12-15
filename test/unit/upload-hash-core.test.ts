import { describe, expect, it } from 'vitest'
import { createHashCore } from '../../src/web/upload/hash-core'
import type {
  HashResponse,
  SavedHashState
} from '../../src/web/upload/hash-protocol'
import {
  crc32Of,
  jsHasherFactory,
  pseudoRandomBytes,
  sha256Hex
} from './upload-fakes'

async function md5Hex(data: Uint8Array): Promise<string> {
  return [...new Uint8Array(await crypto.subtle.digest('MD5', data))]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function harness() {
  const messages: HashResponse[] = []
  let wake: (() => void) | null = null

  const core = createHashCore(jsHasherFactory, (m) => {
    messages.push(m)
    wake?.()
  })

  const until = async (pred: () => boolean, ms = 5000) => {
    const end = Date.now() + ms

    while (!pred()) {
      if (Date.now() > end) {
        throw new Error('timeout')
      }

      await new Promise<void>((r) => {
        wake = r
        setTimeout(r, 20)
      })
    }
  }

  return { core, messages, until }
}

describe('hash core', () => {
  const bytes = pseudoRandomBytes(10_000, 7)
  const file = new File([bytes], 'f.bin')

  it('sha256-slice with crc32', async () => {
    const h = harness()
    h.core.handle({
      type: 'sha256-slice',
      id: 1,
      blob: file.slice(100, 5000),
      crc32: true
    })
    await h.until(() => h.messages.length === 1)
    expect(h.messages[0]).toEqual({
      type: 'sha256-slice',
      id: 1,
      sha256: await sha256Hex(bytes.subarray(100, 5000)),
      crc32: crc32Of(bytes.subarray(100, 5000))
    })
  })

  it('whole-file pass: part hashes, whole sha256 + crc32', async () => {
    const h = harness()
    h.core.handle({ type: 'file-start', id: 2, file, partSize: 3000 })
    await h.until(() => h.messages.some((m) => m.type === 'file-done'))
    const parts = h.messages.filter((m) => m.type === 'part')
    expect(parts.map((p) => p.partNumber)).toEqual([1, 2, 3, 4])
    expect(parts.map((p) => p.hashedBytes)).toEqual([3000, 6000, 9000, 10_000])

    for (const p of parts) {
      const s = (p.partNumber - 1) * 3000
      const slice = bytes.subarray(s, Math.min(10_000, s + 3000))
      expect(p.sha256).toBe(await sha256Hex(slice))
      expect(p.md5).toBe(await md5Hex(slice))
    }

    expect(h.messages.at(-1)).toEqual({
      type: 'file-done',
      id: 2,
      sha256: await sha256Hex(bytes),
      crc32: crc32Of(bytes)
    })
  })

  it('resumes from a saved state without re-reading the prefix', async () => {
    const h = harness()
    h.core.handle({ type: 'file-start', id: 3, file, partSize: 3000 })
    await h.until(() => h.messages.some((m) => m.type === 'file-done'))

    const st = (
      h.messages.find((m) => m.type === 'part' && m.partNumber === 2) as {
        state: SavedHashState
      }
    ).state

    const h2 = harness()
    h2.core.handle({
      type: 'file-start',
      id: 4,
      file,
      partSize: 3000,
      fromPart: 3,
      state: st
    })
    await h2.until(() => h2.messages.some((m) => m.type === 'file-done'))
    expect(
      h2.messages
        .filter((m) => m.type === 'part')
        .map((m) => (m as { partNumber: number }).partNumber)
    ).toEqual([3, 4])
    expect(h2.messages.at(-1)).toMatchObject({
      type: 'file-done',
      sha256: await sha256Hex(bytes),
      crc32: crc32Of(bytes)
    })
  })

  it('falls back to a full pass when the state cannot be loaded', async () => {
    const h = harness()

    const bad: SavedHashState = {
      sha256: new Uint8Array(3),
      crc32: new Uint8Array(3),
      partsHashed: 2
    }

    h.core.handle({
      type: 'file-start',
      id: 5,
      file,
      partSize: 3000,
      state: bad
    })
    await h.until(() => h.messages.some((m) => m.type === 'file-done'))
    expect(h.messages.filter((m) => m.type === 'part')).toHaveLength(4)
    expect(h.messages.at(-1)).toMatchObject({ sha256: await sha256Hex(bytes) })
  })

  it('credit gates reading; cancel stops silently', async () => {
    const h = harness()
    h.core.handle({
      type: 'file-start',
      id: 6,
      file,
      partSize: 3000,
      maxPart: 1
    } as never)
    await h.until(() => h.messages.length === 1)
    await new Promise((r) => setTimeout(r, 50))
    expect(h.messages).toHaveLength(1)
    h.core.handle({ type: 'file-credit', id: 6, maxPart: 3 })
    await h.until(() => h.messages.length === 3)
    await new Promise((r) => setTimeout(r, 50))
    expect(h.messages).toHaveLength(3)
    h.core.handle({ type: 'file-cancel', id: 6 })
    h.core.handle({ type: 'file-credit', id: 6, maxPart: 4 })
    await new Promise((r) => setTimeout(r, 50))
    expect(h.messages).toHaveLength(3)
  })

  it('0-byte file: one empty part', async () => {
    const h = harness()
    h.core.handle({
      type: 'file-start',
      id: 7,
      file: new File([], 'e'),
      partSize: 3000
    })
    await h.until(() => h.messages.some((m) => m.type === 'file-done'))
    expect(h.messages[0]).toMatchObject({
      type: 'part',
      partNumber: 1,
      sha256:
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      hashedBytes: 0
    })
    expect(h.messages[1]).toMatchObject({ type: 'file-done', crc32: 0 })
  })
})
