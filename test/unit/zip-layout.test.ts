import { describe, expect, it } from 'vitest'
import {
  archiveFilename,
  buildLayout,
  cdChunks,
  chunkArchives,
  computeLayout,
  dosDateTime,
  etagManifest,
  findSegment,
  lfhBytes,
  segmentChunks,
  tailBytes,
  type ZipEntryInput,
  type ZipLayoutCore
} from '../../src/worker/zip/layout'

const GiB = 1024 ** 3
const enc = new TextEncoder()

// ---- helpers -------------------------------------------------------------------------------------

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)

  for (let n = 0; n < 256; n++) {
    let c = n

    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }

    t[n] = c >>> 0
  }

  return t
})()

function crc32(b: Uint8Array): number {
  let c = 0xffffffff

  for (let i = 0; i < b.length; i++) {
    c = CRC_TABLE[(c ^ b[i]!) & 0xff]! ^ (c >>> 8)
  }

  return (c ^ 0xffffffff) >>> 0
}

/** Random access over an archive that may be sparse (data segments read as zeros unless provided). */
type Reader = (off: number, len: number) => Uint8Array

function concat(chunks: Iterable<Uint8Array>): Uint8Array {
  const arr = [...chunks]
  const out = new Uint8Array(arr.reduce((a, c) => a + c.length, 0))
  let p = 0

  for (const c of arr) {
    out.set(c, p)
    p += c.length
  }

  return out
}

function layoutReader(
  layout: ZipLayoutCore,
  data?: Map<string, Uint8Array>
): Reader {
  return (off, len) => {
    const out = new Uint8Array(len)
    let pos = off
    const end = off + len
    let k = findSegment(layout, pos)

    while (pos < end) {
      const seg = layout.segments[k]!
      const a = pos - seg.start
      const take = Math.min(seg.start + seg.len, end) - pos

      if (seg.kind === 'data') {
        const d = data?.get(layout.entries[seg.entry]!.key)

        if (d) {
          out.set(d.subarray(a, a + take), pos - off)
        }
      } else {
        out.set(concat(segmentChunks(layout, seg, a, a + take)), pos - off)
      }

      pos += take
      k++
    }

    return out
  }
}

function materialize(
  layout: ZipLayoutCore,
  data: Map<string, Uint8Array>
): Uint8Array {
  return layoutReader(layout, data)(0, layout.total)
}

interface Parsed {
  name: string
  size: number
  crc32: number
  lfhOffset: number
  dataOffset: number
  versionNeeded: number
  utMtime: number | null
  dosDate: number
  dosTime: number
}

/** Structural ZIP/ZIP64 parser (central directory + every local header cross-checked). */
function parseZip(
  read: Reader,
  total: number
): { entries: Parsed[]; zip64Eocd: boolean; cdOffset: number; cdSize: number } {
  const dv = (b: Uint8Array) =>
    new DataView(b.buffer, b.byteOffset, b.byteLength)

  const eocd = dv(read(total - 22, 22))
  expect(eocd.getUint32(0, true)).toBe(0x06054b50)
  expect(eocd.getUint16(20, true)).toBe(0)
  let count = eocd.getUint16(10, true)
  let cdSize = eocd.getUint32(12, true)
  let cdOffset = eocd.getUint32(16, true)

  const zip64Eocd =
    count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff

  if (zip64Eocd) {
    // frozen choice: all markers when the ZIP64 EOCD exists
    expect([count, eocd.getUint16(8, true), cdSize, cdOffset]).toEqual([
      0xffff, 0xffff, 0xffffffff, 0xffffffff
    ])
    const loc = dv(read(total - 42, 20))
    expect(loc.getUint32(0, true)).toBe(0x07064b50)
    expect(loc.getUint32(16, true)).toBe(1)
    const e64Off = Number(loc.getBigUint64(8, true))
    expect(e64Off).toBe(total - 42 - 56)
    const e64 = dv(read(e64Off, 56))
    expect(e64.getUint32(0, true)).toBe(0x06064b50)
    expect(Number(e64.getBigUint64(4, true))).toBe(44)
    expect(e64.getUint16(14, true)).toBe(45)
    count = Number(e64.getBigUint64(32, true))
    expect(Number(e64.getBigUint64(24, true))).toBe(count)
    cdSize = Number(e64.getBigUint64(40, true))
    cdOffset = Number(e64.getBigUint64(48, true))
    expect(cdOffset + cdSize).toBe(e64Off)
  } else {
    expect(eocd.getUint16(8, true)).toBe(count)
    expect(cdOffset + cdSize).toBe(total - 22)
  }

  const cd = read(cdOffset, cdSize)
  const v = dv(cd)
  const entries: Parsed[] = []
  let p = 0
  let expectedLfh = 0

  for (let i = 0; i < count; i++) {
    expect(v.getUint32(p, true)).toBe(0x02014b50)
    expect(v.getUint16(p + 4, true)).toBe(0x032d)
    const versionNeeded = v.getUint16(p + 6, true)
    expect(v.getUint16(p + 8, true)).toBe(0x0800)
    expect(v.getUint16(p + 10, true)).toBe(0)
    const dosTime = v.getUint16(p + 12, true)
    const dosDate = v.getUint16(p + 14, true)
    const crc = v.getUint32(p + 16, true)
    let csize = v.getUint32(p + 20, true)
    let usize = v.getUint32(p + 24, true)
    const nlen = v.getUint16(p + 28, true)
    const xlen = v.getUint16(p + 30, true)
    expect(v.getUint16(p + 32, true)).toBe(0)
    expect(v.getUint16(p + 34, true)).toBe(0)
    expect(v.getUint16(p + 36, true)).toBe(0)
    expect(v.getUint32(p + 38, true)).toBe(0x81a40000)
    let lfhOffset = v.getUint32(p + 42, true)
    const nameBytes = cd.subarray(p + 46, p + 46 + nlen)

    const name = new TextDecoder('utf-8', {
      fatal: true,
      ignoreBOM: true
    }).decode(nameBytes)

    let x = p + 46 + nlen
    const xend = x + xlen
    let utMtime: number | null = null
    let had64 = false

    while (x < xend) {
      const tag = v.getUint16(x, true)
      const size = v.getUint16(x + 2, true)
      let q = x + 4

      if (tag === 0x0001) {
        had64 = true

        if (usize === 0xffffffff) {
          usize = Number(v.getBigUint64(q, true))
          q += 8
        }

        if (csize === 0xffffffff) {
          csize = Number(v.getBigUint64(q, true))
          q += 8
        }

        if (lfhOffset === 0xffffffff) {
          lfhOffset = Number(v.getBigUint64(q, true))
          q += 8
        }

        expect(q).toBe(x + 4 + size) // no extra fields beyond the markers
      } else if (tag === 0x5455) {
        expect(size).toBe(5)
        expect(v.getUint8(q)).toBe(1)
        utMtime = v.getInt32(q + 1, true)
      }

      x += 4 + size
    }

    expect(x).toBe(xend)
    expect(usize).toBe(csize)
    expect(versionNeeded).toBe(had64 ? 45 : 20)
    expect(lfhOffset).toBe(expectedLfh) // contiguous, no gaps

    // local header must agree with the central one
    const l = dv(read(lfhOffset, 30))
    expect(l.getUint32(0, true)).toBe(0x04034b50)
    expect(l.getUint16(4, true)).toBe(versionNeeded)
    expect(l.getUint16(6, true)).toBe(0x0800)
    expect(l.getUint16(8, true)).toBe(0)
    expect(l.getUint16(10, true)).toBe(dosTime)
    expect(l.getUint16(12, true)).toBe(dosDate)
    expect(l.getUint32(14, true)).toBe(crc)
    const lnlen = l.getUint16(26, true)
    const lxlen = l.getUint16(28, true)
    expect(lnlen).toBe(nlen)
    expect(read(lfhOffset + 30, nlen)).toEqual(nameBytes)
    const lx = read(lfhOffset + 30 + nlen, lxlen)
    const lv = dv(lx)
    let lsize = l.getUint32(22, true)
    let lcsize = l.getUint32(18, true)
    let lut: number | null = null

    for (let y = 0; y < lxlen; ) {
      const tag = lv.getUint16(y, true)
      const size = lv.getUint16(y + 2, true)

      if (tag === 0x0001) {
        expect(size).toBe(16) // both sizes, never an offset in the LFH
        lsize = Number(lv.getBigUint64(y + 4, true))
        lcsize = Number(lv.getBigUint64(y + 12, true))
      } else if (tag === 0x5455) {
        lut = lv.getInt32(y + 5, true)
      }

      y += 4 + size
    }

    expect(lsize).toBe(usize)
    expect(lcsize).toBe(usize)
    expect(lut).toBe(utMtime)
    const dataOffset = lfhOffset + 30 + nlen + lxlen
    entries.push({
      name,
      size: usize,
      crc32: crc,
      lfhOffset,
      dataOffset,
      versionNeeded,
      utMtime,
      dosDate,
      dosTime
    })
    expectedLfh = dataOffset + usize
    p = xend
  }

  expect(p).toBe(cdSize)
  expect(expectedLfh).toBe(cdOffset)

  return { entries, zip64Eocd, cdOffset, cdSize }
}

function entry(
  name: string,
  size: number,
  lastModified = Date.UTC(2026, 5, 1, 12, 0, 0),
  crc = 0
): ZipEntryInput {
  return { name, size, crc32: crc, lastModified, key: `k/${name}` }
}

function headerBytesTotal(layout: ZipLayoutCore): number {
  let n = 0

  for (const seg of layout.segments) {
    if (seg.kind !== 'data') {
      n += concat(segmentChunks(layout, seg)).length
    }
  }

  return n
}

// ---- tests -----------------------------------------------------------------------------------

describe('zip layout: worked example', () => {
  const entries = [
    entry('first.txt', 6),
    entry('A001/huge.mov', 4 * GiB + 5),
    entry('after.txt', 18)
  ]

  const layout = computeLayout(entries, { timezone: 'UTC' })

  it('offsets, CD and total match the validated reference', () => {
    expect(layout.entries.map((e) => e.lfhOffset)).toEqual([
      0, 54, 4_294_967_427
    ])
    expect(layout.cdOffset).toBe(4_294_967_493)
    expect(layout.cdSize).toBe(228)
    expect(layout.total).toBe(4_294_967_819)
    expect(layout.zip64Eocd).toBe(true)
    expect(layout.entries.map((e) => [e.needSize, e.needOff])).toEqual([
      [false, false],
      [true, false],
      [false, true]
    ])
  })

  it('the size formula equals the generated header bytes (U = 9)', () => {
    let data = 0

    for (const e of entries) {
      data += e.size
    }

    expect(headerBytesTotal(layout) + data).toBe(layout.total)

    for (const e of layout.entries) {
      expect(e.lfhLen).toBe(30 + e.nameBytes.length + (e.needSize ? 20 : 0) + 9)
    }
  })

  it('segments are contiguous and cover [0, total)', () => {
    let pos = 0

    for (const s of layout.segments) {
      expect(s.start).toBe(pos)
      expect(s.len).toBeGreaterThan(0)
      pos += s.len
    }

    expect(pos).toBe(layout.total)
  })

  it('parses as a valid ZIP64 archive without materializing 4 GiB', () => {
    const parsed = parseZip(layoutReader(layout), layout.total)
    expect(parsed.zip64Eocd).toBe(true)
    expect(
      parsed.entries.map((e) => [e.name, e.size, e.lfhOffset, e.versionNeeded])
    ).toEqual([
      ['first.txt', 6, 0, 20],
      ['A001/huge.mov', 4 * GiB + 5, 54, 45],
      ['after.txt', 18, 4_294_967_427, 45] // offset-only ZIP64: version 45 in both headers
    ])
  })
})

describe('zip layout: thresholds', () => {
  it('size 0xFFFFFFFF needs ZIP64, 0xFFFFFFFE does not', () => {
    const a = computeLayout([entry('a', 0xfffffffe)], { timezone: 'UTC' })
    expect(a.entries[0]!.needSize).toBe(false)
    expect(a.zip64Eocd).toBe(true) // only because the CD starts beyond 4 GiB
    expect(a.total).toBe(30 + 1 + 9 + 0xfffffffe + 46 + 1 + 9 + 56 + 20 + 22)
    parseZip(layoutReader(a), a.total)
    const b = computeLayout([entry('a', 0xffffffff)], { timezone: 'UTC' })
    expect(b.entries[0]!.needSize).toBe(true)
    expect(b.zip64Eocd).toBe(true) // cdOffset ≥ 0xFFFFFFFF
    expect(b.total).toBe(
      30 + 1 + 20 + 9 + 0xffffffff + 46 + 1 + 20 + 9 + 56 + 20 + 22
    )
    parseZip(layoutReader(b), b.total)
  })

  it('an LFH offset of exactly 0xFFFFFFFF needs ZIP64', () => {
    // first entry ends exactly at 0xFFFFFFFF: LFH(30+1+9) + data
    const first = 0xffffffff - 40

    const l = computeLayout([entry('a', first), entry('b', 1)], {
      timezone: 'UTC'
    })

    expect(l.entries[1]!.lfhOffset).toBe(0xffffffff)
    expect(l.entries[1]!.needOff).toBe(true)
    expect(l.entries[1]!.cdhLen).toBe(46 + 1 + 12 + 9)
    parseZip(layoutReader(l), l.total)
  })

  it('several >4 GiB entries (~25 GiB) stay sparse and consistent', () => {
    const es = [
      entry('s.txt', 3),
      entry('cam/A.mov', 9 * GiB + 7),
      entry('cam/B.mov', 4 * GiB),
      entry('cam/C.mov', 12 * GiB + 1)
    ]

    const l = computeLayout(es, { timezone: 'Europe/Berlin' })
    const parsed = parseZip(layoutReader(l), l.total)
    expect(parsed.entries.map((e) => e.size)).toEqual(es.map((e) => e.size))
    expect(headerBytesTotal(l) + es.reduce((a, e) => a + e.size, 0)).toBe(
      l.total
    )
  })

  it('≥ 65535 entries trigger the ZIP64 EOCD (count)', () => {
    const es: ZipEntryInput[] = []

    for (let i = 0; i < 65_535; i++) {
      es.push(entry(`d/${String(i).padStart(5, '0')}`, 0))
    }

    const l = computeLayout(es, { timezone: 'UTC' })
    expect(l.zip64Eocd).toBe(true)
    expect(l.cdOffset).toBeLessThan(0xffffffff)
    const parsed = parseZip(layoutReader(l), l.total)
    expect(parsed.entries.length).toBe(65_535)
    expect(parsed.entries.every((e) => e.versionNeeded === 20)).toBe(true)
    const fewer = computeLayout(es.slice(1), { timezone: 'UTC' })
    expect(fewer.zip64Eocd).toBe(false)
  })

  it('an empty archive is a bare EOCD', () => {
    const l = computeLayout([], { timezone: 'UTC' })
    expect(l.total).toBe(22)
    expect(tailBytes(l)).toEqual(
      new Uint8Array([0x50, 0x4b, 0x05, 0x06, ...new Array(18).fill(0)])
    )
  })

  it('rejects invalid input', () => {
    expect(() => computeLayout([entry('a', -1)], { timezone: 'UTC' })).toThrow(
      RangeError
    )
    expect(() =>
      computeLayout([{ ...entry('a', 1), crc32: 2 ** 32 }], { timezone: 'UTC' })
    ).toThrow(RangeError)
    expect(() => computeLayout([entry('', 1)], { timezone: 'UTC' })).toThrow(
      RangeError
    )
  })
})

describe('zip layout: real bytes', () => {
  it('builds a small archive whose data CRCs, names and timestamps parse back', () => {
    const files: [string, string][] = [
      ['Übersicht/clip ñ.mov', 'hello world'],
      ['Übersicht/empty.txt', ''],
      ['README', 'x'.repeat(1000)],
      ['日本語/ファイル.txt', 'データ']
    ]

    const data = new Map<string, Uint8Array>()

    const es = files.map(([name, text], i) => {
      const bytes = enc.encode(text)
      data.set(`k/${name}`, bytes)

      return {
        name,
        size: bytes.length,
        crc32: crc32(bytes),
        lastModified: Date.UTC(2025, 0, 15 + i, 10, 30, 41),
        key: `k/${name}`
      }
    })

    const l = computeLayout(es, { timezone: 'Europe/Berlin' })
    expect(l.segments.filter((s) => s.kind === 'data').length).toBe(3) // 0-byte entry has none
    const bytes = materialize(l, data)
    expect(bytes.length).toBe(l.total)
    const parsed = parseZip((o, n) => bytes.subarray(o, o + n), bytes.length)
    expect(parsed.zip64Eocd).toBe(false)
    parsed.entries.forEach((p, i) => {
      const e = es[i]!
      expect(p.name).toBe(e.name)
      expect(p.size).toBe(e.size)
      expect(p.crc32).toBe(e.crc32)
      expect(crc32(bytes.subarray(p.dataOffset, p.dataOffset + p.size))).toBe(
        e.crc32
      )
      expect(p.utMtime).toBe(Math.floor(e.lastModified / 1000))
      // 10:30:41 UTC in January = 11:30:40 in Berlin (2-second resolution)
      expect(p.dosTime).toBe((11 << 11) | (30 << 5) | 20)
      expect(p.dosDate).toBe(((2025 - 1980) << 9) | (1 << 5) | (15 + i))
    })
  })

  it('CD chunks for any sub-range equal the slice of the whole CD', () => {
    const es: ZipEntryInput[] = []

    for (let i = 0; i < 3000; i++) {
      es.push(
        entry(
          `folder ${i % 7}/file-${i}.bin`,
          i * 3,
          Date.UTC(2024, 2, 1) + i * 1000,
          i
        )
      )
    }

    const l = computeLayout(es, { timezone: 'UTC' })
    const full = concat(cdChunks(l, 0, l.cdSize))
    expect(full.length).toBe(l.cdSize)
    expect([...cdChunks(l, 0, l.cdSize)].length).toBeGreaterThan(1) // chunked

    for (const [a, b] of [
      [0, 1],
      [5, 77],
      [l.cdSize - 3, l.cdSize],
      [12_345, 140_001],
      [65_000, 65_600],
      [l.entries[100]!.cdhRelOffset, l.entries[101]!.cdhRelOffset]
    ] as [number, number][]) {
      expect(concat(cdChunks(l, a, b))).toEqual(full.subarray(a, b))
    }
  })

  it('lfh sub-ranges equal the slice of the whole header', () => {
    const l = computeLayout([entry('a/b/c.txt', 5)], { timezone: 'UTC' })
    const whole = lfhBytes(l, 0)
    expect(concat(segmentChunks(l, l.segments[0]!, 3, 20))).toEqual(
      whole.subarray(3, 20)
    )
    expect(() => [...segmentChunks(l, l.segments[1]!)]).toThrow(TypeError)
  })
})

describe('zip layout: DOS time', () => {
  it('converts to the archive timezone including DST', () => {
    // 2026-07-01 12:00:00Z → 14:00 CEST; 2026-01-01 12:00:00Z → 13:00 CET
    expect(
      dosDateTime(Date.UTC(2026, 6, 1, 12, 0, 0), 'Europe/Berlin')
    ).toEqual({
      date: (46 << 9) | (7 << 5) | 1,
      time: 14 << 11
    })
    expect(
      dosDateTime(Date.UTC(2026, 0, 1, 12, 0, 0), 'Europe/Berlin').time
    ).toBe(13 << 11)
    expect(dosDateTime(Date.UTC(2026, 0, 1, 12, 0, 0), 'UTC').time).toBe(
      12 << 11
    )
    // day rollover: 23:30Z → 00:30 next day in Berlin
    expect(
      dosDateTime(Date.UTC(2026, 11, 31, 23, 30, 0), 'Europe/Berlin')
    ).toEqual({
      date: (47 << 9) | (1 << 5) | 1,
      time: 30 << 5
    })
  })

  it('falls back to UTC for an invalid zone and clamps to 1980..2107', () => {
    expect(dosDateTime(Date.UTC(2026, 0, 1, 12, 0, 0), 'Not/AZone').time).toBe(
      12 << 11
    )
    expect(dosDateTime(0, 'UTC')).toEqual({ date: 0x0021, time: 0 })
    expect(dosDateTime(-1e15, 'UTC')).toEqual({ date: 0x0021, time: 0 })
    expect(dosDateTime(Date.UTC(2200, 0, 1), 'UTC')).toEqual({
      date: (127 << 9) | (12 << 5) | 31,
      time: (23 << 11) | (59 << 5) | 29
    })
    expect(dosDateTime(Date.UTC(1980, 0, 1, 0, 0, 0), 'UTC')).toEqual({
      date: 0x0021,
      time: 0
    })
  })

  it('clamps the UT mtime to [0, 2^31−1]', () => {
    const l = computeLayout(
      [entry('old', 0, -5000), entry('future', 0, Date.UTC(2100, 0, 1))],
      { timezone: 'UTC' }
    )

    const parsed = parseZip(layoutReader(l), l.total)
    expect(parsed.entries.map((e) => e.utMtime)).toEqual([0, 2 ** 31 - 1])
  })
})

describe('zip layout: ETag and planning', () => {
  const es = [entry('a.txt', 1, 1000, 7), entry('b/c.txt', 2, 2000, 8)]

  it('is deterministic and covers every byte-relevant input', async () => {
    const base = await buildLayout(es, {
      timezone: 'Europe/Berlin',
      archiveIndex: 1,
      archiveCount: 1
    })

    expect(base.etag).toMatch(/^"z1-[0-9a-f]{32}"$/)
    expect(base.etag).toBe(`"z1-${base.version}"`)
    expect((await buildLayout(es, { timezone: 'Europe/Berlin' })).etag).toBe(
      base.etag
    )

    const variants = [
      buildLayout(es, { timezone: 'UTC' }),
      buildLayout(es, {
        timezone: 'Europe/Berlin',
        archiveIndex: 1,
        archiveCount: 2
      }),
      buildLayout([es[0]!, { ...es[1]!, size: 3 }], {
        timezone: 'Europe/Berlin'
      }),
      buildLayout([es[0]!, { ...es[1]!, crc32: 9 }], {
        timezone: 'Europe/Berlin'
      }),
      buildLayout([es[0]!, { ...es[1]!, lastModified: 2001 }], {
        timezone: 'Europe/Berlin'
      }),
      buildLayout([es[0]!, { ...es[1]!, name: 'b/C.txt' }], {
        timezone: 'Europe/Berlin'
      }),
      buildLayout([es[1]!, es[0]!], { timezone: 'Europe/Berlin' }),
      buildLayout([es[0]!], { timezone: 'Europe/Berlin' })
    ]

    const tags = new Set((await Promise.all(variants)).map((l) => l.etag))
    expect(tags.size).toBe(variants.length)
    expect(tags.has(base.etag)).toBe(false)
    // the R2 key is not part of the bytes, so it is not part of the ETag either
    expect(
      (
        await buildLayout([{ ...es[0]!, key: 'other' }, es[1]!], {
          timezone: 'Europe/Berlin'
        })
      ).etag
    ).toBe(base.etag)
    expect(etagManifest(base)).toBe(
      'layoutVersion=1\ntz=Europe/Berlin\narchive=1/1\na.txt\x001\x007\x001000\nb/c.txt\x002\x008\x002000\n'
    )
  })

  it('chunks archives and names them', () => {
    expect(chunkArchives([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]])
    expect(chunkArchives([1, 2], 900)).toEqual([[1, 2]])
    expect(() => chunkArchives([1], 0)).toThrow(RangeError)
    expect(archiveFilename('Project X', 1, 1)).toBe('Project X.zip')
    expect(archiveFilename('Project X', 2, 3)).toBe(
      'Project X (part 2 of 3).zip'
    )
  })

  it('findSegment locates every boundary', () => {
    const l = computeLayout(es, { timezone: 'UTC' })
    l.segments.forEach((s, i) => {
      expect(findSegment(l, s.start)).toBe(i)
      expect(findSegment(l, s.start + s.len - 1)).toBe(i)
    })
  })
})
