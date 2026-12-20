/**
 * Pure, deterministic store-only ZIP(64) layout (record formats per PKWARE APPNOTE.TXT).
 *
 * `computeLayout` turns an ordered entry list into an immutable segment table (offsets, sizes, total)
 * without generating any header bytes and without `Intl` calls. Header bytes are produced lazily per
 * segment (`segmentChunks`), so a response that starts in the middle of the central directory only
 * builds the CDHs it touches and memory stays bounded.
 *
 * Frozen choices (they change bytes, hence ETags — bump LAYOUT_VERSION if any of them changes):
 *  - method 0 (stored), GP flags 0x0800 (UTF-8 names), no data descriptors;
 *  - a name ending in "/" is an empty directory: size 0, CRC 0, its own external attrs; directories with
 *    files get no entry;
 *  - ZIP64 per entry only when needed (size ≥ 0xFFFFFFFF or LFH offset ≥ 0xFFFFFFFF); version needed
 *    45 iff the entry needs ZIP64, else 20, identical in LFH and CDH;
 *  - made-by 0x032D, external attrs 0x81A40000 (directories 0x41ED0010), internal attrs/disk/comment 0;
 *  - Info-ZIP UT extra (0x5455, mtime only, 9 bytes) on every entry in both headers,
 *    mtime = clamp(floor(lastModified / 1000), 0, 2^31 − 1);
 *  - DOS date/time = lastModified in the archive's IANA timezone, clamped to 1980-01-01..2107-12-31;
 *  - ZIP64 EOCD + locator only when needed; when present, ALL EOCD count/size/offset fields carry
 *    their markers (0xFFFF / 0xFFFFFFFF).
 */

export const LAYOUT_VERSION = 1

const MARK16 = 0xffff
const MARK32 = 0xffffffff

const SIG_LFH = 0x04034b50
const SIG_CDH = 0x02014b50
const SIG_EOCD64 = 0x06064b50
const SIG_LOCATOR64 = 0x07064b50
const SIG_EOCD = 0x06054b50

const GP_FLAGS = 0x0800
const MADE_BY = 0x032d
const VERSION_ZIP64 = 45
const VERSION_PLAIN = 20

/** Regular file, mode 0644. */
const EXTERNAL_ATTRS = 0x81a40000

/** Directory, mode 0755, with the MS-DOS directory bit. */
const DIR_EXTERNAL_ATTRS = 0x41ed0010

/** Tag (2) + size (2) + flags (1) + mtime (4). */
const UT_LEN = 9

const LFH_FIXED = 30
const CDH_FIXED = 46
const EOCD_LEN = 22
const EOCD64_LEN = 56
const LOCATOR64_LEN = 20
const MAX_UT_SECONDS = 2 ** 31 - 1

/** Target size of one generated central-directory chunk (bounded memory for big directories). */
const CD_CHUNK_BYTES = 64 * 1024

/** One file or empty directory of an archive, in archive order. */
export interface ZipEntryInput {
  /** Entry name inside the archive ("/"-separated, already disk-safe and unique). A directory ends in "/". */
  name: string
  /** Exact byte size of the stored data (= R2 object size). */
  size: number
  /** Unsigned CRC-32 of the data. */
  crc32: number
  /** File mtime (epoch ms); source of the DOS fields and the UT extra. */
  lastModified: number
  /** R2 object key the data comes from (not part of the bytes or the ETag). */
  key: string
}

export interface LayoutOptions {
  /** IANA timezone for the DOS date/time fields (invalid → UTC). */
  timezone: string
  /** 1-based index of this archive in its manifest (part of the ETag). Default 1. */
  archiveIndex?: number
  /** Number of archives in the manifest (part of the ETag). Default 1. */
  archiveCount?: number
}

export interface LayoutEntry extends ZipEntryInput {
  nameBytes: Uint8Array
  needSize: boolean
  needOff: boolean
  lfhOffset: number
  lfhLen: number
  dataStart: number
  /** Offset of this entry's CDH relative to the start of the central directory. */
  cdhRelOffset: number
  cdhLen: number
}

export type ZipSegment =
  | { kind: 'lfh'; start: number; len: number; entry: number }
  | { kind: 'data'; start: number; len: number; entry: number }
  | { kind: 'cd'; start: number; len: number }
  | { kind: 'tail'; start: number; len: number }

export interface ZipLayoutCore {
  timezone: string
  archiveIndex: number
  archiveCount: number
  entries: LayoutEntry[]
  /** Ordered, contiguous, non-overlapping; zero-length segments are omitted. */
  segments: ZipSegment[]
  cdOffset: number
  cdSize: number
  zip64Eocd: boolean
  total: number
}

export interface ZipLayout extends ZipLayoutCore {
  /** Strong quoted ETag: `"z1-<32 hex>"`. */
  etag: string
  /** The 32 hex chars of the ETag (the `v` URL parameter). */
  version: string
}

const encoder = new TextEncoder()

export const isDirectory = (e: ZipEntryInput) => e.name.endsWith('/')

/** Byte layout and total size. No header bytes, no `Intl`, no hashing. */
export function computeLayout(
  input: readonly ZipEntryInput[],
  opts: LayoutOptions
): ZipLayoutCore {
  const entries: LayoutEntry[] = new Array(input.length)
  const segments: ZipSegment[] = []
  let off = 0
  let cdRel = 0

  for (let i = 0; i < input.length; i++) {
    const e = input[i]!

    if (!Number.isSafeInteger(e.size) || e.size < 0) {
      throw new RangeError(`invalid size for entry ${i}`)
    }

    if (!Number.isInteger(e.crc32) || e.crc32 < 0 || e.crc32 > MARK32) {
      throw new RangeError(`invalid crc32 for entry ${i}`)
    }

    const nameBytes = encoder.encode(e.name)

    if (nameBytes.length === 0 || nameBytes.length > MARK16) {
      throw new RangeError(`invalid name length for entry ${i}`)
    }

    const needSize = e.size >= MARK32
    const needOff = off >= MARK32
    const lfhLen = LFH_FIXED + nameBytes.length + (needSize ? 20 : 0) + UT_LEN

    const z =
      needSize || needOff ? 4 + (needSize ? 16 : 0) + (needOff ? 8 : 0) : 0

    const cdhLen = CDH_FIXED + nameBytes.length + z + UT_LEN
    const dataStart = off + lfhLen
    entries[i] = {
      ...e,
      nameBytes,
      needSize,
      needOff,
      lfhOffset: off,
      lfhLen,
      dataStart,
      cdhRelOffset: cdRel,
      cdhLen
    }
    segments.push({ kind: 'lfh', start: off, len: lfhLen, entry: i })

    if (e.size > 0) {
      segments.push({ kind: 'data', start: dataStart, len: e.size, entry: i })
    }

    off = dataStart + e.size
    cdRel += cdhLen
  }

  const cdOffset = off
  const cdSize = cdRel

  const zip64Eocd =
    entries.length >= MARK16 || cdSize >= MARK32 || cdOffset >= MARK32

  const tailLen = (zip64Eocd ? EOCD64_LEN + LOCATOR64_LEN : 0) + EOCD_LEN

  if (cdSize > 0) {
    segments.push({ kind: 'cd', start: cdOffset, len: cdSize })
  }

  segments.push({ kind: 'tail', start: cdOffset + cdSize, len: tailLen })
  const total = cdOffset + cdSize + tailLen

  if (!Number.isSafeInteger(total)) {
    throw new RangeError('archive too large')
  }

  return {
    timezone: opts.timezone,
    archiveIndex: opts.archiveIndex ?? 1,
    archiveCount: opts.archiveCount ?? 1,
    entries,
    segments,
    cdOffset,
    cdSize,
    zip64Eocd,
    total
  }
}

/**
 * Canonical manifest hashed into the ETag: layout version, timezone, archive index/count and, per
 * entry, `name\0size\0crc32\0mtime\n` (mtime = lastModified in ms). Everything that changes bytes is in it.
 */
export function etagManifest(layout: ZipLayoutCore): string {
  const parts: string[] = [
    `layoutVersion=${LAYOUT_VERSION}\ntz=${layout.timezone}\narchive=${layout.archiveIndex}/${layout.archiveCount}\n`
  ]

  for (const e of layout.entries) {
    parts.push(`${e.name}\0${e.size}\0${e.crc32}\0${e.lastModified}\n`)
  }

  return parts.join('')
}

function toHex(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf)
  let s = ''

  for (let i = 0; i < b.length; i++) {
    s += b[i]!.toString(16).padStart(2, '0')
  }

  return s
}

/** `computeLayout` plus the ETag (SHA-256 of the canonical manifest). */
export async function buildLayout(
  input: readonly ZipEntryInput[],
  opts: LayoutOptions
): Promise<ZipLayout> {
  const core = computeLayout(input, opts)

  const digest = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(etagManifest(core))
  )

  const version = toHex(digest).slice(0, 32)

  return { ...core, etag: `"z1-${version}"`, version }
}

/** Index of the segment containing byte `pos` (0 ≤ pos < total). */
export function findSegment(layout: ZipLayoutCore, pos: number): number {
  const segs = layout.segments
  let lo = 0
  let hi = segs.length - 1

  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1

    if (segs[mid]!.start <= pos) {
      lo = mid
    } else {
      hi = mid - 1
    }
  }

  return lo
}

const HOUR_MS = 3_600_000

/** 1980-01-01 00:00:00 */
const DOS_MIN = { date: (0 << 9) | (1 << 5) | 1, time: 0 }

/** 2107-12-31 23:59:58 */
const DOS_MAX = {
  date: (127 << 9) | (12 << 5) | 31,
  time: (23 << 11) | (59 << 5) | (58 >> 1)
}

/** Instants safely outside 1980..2107 in any timezone (±14 h) are clamped without Intl. */
const DOS_LOW_MS = Date.UTC(1979, 11, 31)
const DOS_HIGH_MS = Date.UTC(2108, 0, 2)

const formatters = new Map<string, Intl.DateTimeFormat | null>()
const offsetCaches = new Map<string, Map<number, number>>()

function formatterFor(tz: string): Intl.DateTimeFormat | null {
  let f = formatters.get(tz)

  if (f === undefined) {
    try {
      f = new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        hourCycle: 'h23',
        year: 'numeric',
        month: 'numeric',
        day: 'numeric',
        hour: 'numeric',
        minute: 'numeric',
        second: 'numeric'
      })
    } catch {
      f = null
    }

    formatters.set(tz, f)
  }

  return f
}

/** UTC offset (ms) of `tz` at the start of the UTC hour containing `ms`, cached per hour. */
function utcOffsetMs(tz: string, ms: number): number {
  const f = formatterFor(tz)

  if (f === null) {
    return 0
  }

  const hour = Math.floor(ms / HOUR_MS)
  let cache = offsetCaches.get(tz)

  if (!cache) {
    offsetCaches.set(tz, (cache = new Map()))
  }

  let offset = cache.get(hour)

  if (offset === undefined) {
    const at = hour * HOUR_MS
    const p: Record<string, number> = {}

    for (const part of f.formatToParts(at)) {
      if (part.type !== 'literal') {
        p[part.type] = Number(part.value)
      }
    }

    const wall = Date.UTC(
      p.year!,
      p.month! - 1,
      p.day!,
      p.hour! % 24,
      p.minute!,
      p.second!
    )

    offset = wall - at

    if (cache.size > 4096) {
      cache.clear()
    }

    cache.set(hour, offset)
  }

  return offset
}

/** DOS date/time of `ms` as wall time in `tz` (APPNOTE §4.4.6), clamped to 1980..2107. */
export function dosDateTime(
  ms: number,
  tz: string
): { date: number; time: number } {
  if (!Number.isFinite(ms) || ms < DOS_LOW_MS) {
    return DOS_MIN
  }

  if (ms > DOS_HIGH_MS) {
    return DOS_MAX
  }

  const local = new Date(Math.floor(ms) + utcOffsetMs(tz, ms))
  const year = local.getUTCFullYear()

  if (year < 1980) {
    return DOS_MIN
  }

  if (year > 2107) {
    return DOS_MAX
  }

  return {
    date:
      ((year - 1980) << 9) |
      ((local.getUTCMonth() + 1) << 5) |
      local.getUTCDate(),
    time:
      (local.getUTCHours() << 11) |
      (local.getUTCMinutes() << 5) |
      (local.getUTCSeconds() >> 1)
  }
}

function utSeconds(ms: number): number {
  const s = Math.floor(ms / 1000)

  if (!Number.isFinite(s) || s < 0) {
    return 0
  }

  return s > MAX_UT_SECONDS ? MAX_UT_SECONDS : s
}

function writeUt(v: DataView, at: number, e: LayoutEntry): number {
  v.setUint16(at, 0x5455, true)
  v.setUint16(at + 2, 5, true)
  v.setUint8(at + 4, 0x01)
  v.setInt32(at + 5, utSeconds(e.lastModified), true)

  return at + UT_LEN
}

/** Local file header of entry `i`. */
export function lfhBytes(layout: ZipLayoutCore, i: number): Uint8Array {
  const e = layout.entries[i]!
  const buf = new Uint8Array(e.lfhLen)
  const v = new DataView(buf.buffer)
  const dos = dosDateTime(e.lastModified, layout.timezone)
  const size32 = e.needSize ? MARK32 : e.size
  v.setUint32(0, SIG_LFH, true)
  v.setUint16(4, e.needSize || e.needOff ? VERSION_ZIP64 : VERSION_PLAIN, true)
  v.setUint16(6, GP_FLAGS, true)
  v.setUint16(8, 0, true)
  v.setUint16(10, dos.time, true)
  v.setUint16(12, dos.date, true)
  v.setUint32(14, e.crc32, true)
  v.setUint32(18, size32, true)
  v.setUint32(22, size32, true)
  v.setUint16(26, e.nameBytes.length, true)
  v.setUint16(28, e.lfhLen - LFH_FIXED - e.nameBytes.length, true)
  buf.set(e.nameBytes, LFH_FIXED)
  let at = LFH_FIXED + e.nameBytes.length

  if (e.needSize) {
    v.setUint16(at, 0x0001, true)
    v.setUint16(at + 2, 16, true)
    v.setBigUint64(at + 4, BigInt(e.size), true)
    v.setBigUint64(at + 12, BigInt(e.size), true)
    at += 20
  }

  writeUt(v, at, e)

  return buf
}

/** Writes the CDH of entry `i` into `buf` at `at`; returns the end position. */
function writeCdh(
  layout: ZipLayoutCore,
  i: number,
  buf: Uint8Array,
  v: DataView,
  at: number
): number {
  const e = layout.entries[i]!
  const dos = dosDateTime(e.lastModified, layout.timezone)
  const size32 = e.needSize ? MARK32 : e.size
  const extraLen = e.cdhLen - CDH_FIXED - e.nameBytes.length
  v.setUint32(at, SIG_CDH, true)
  v.setUint16(at + 4, MADE_BY, true)
  v.setUint16(
    at + 6,
    e.needSize || e.needOff ? VERSION_ZIP64 : VERSION_PLAIN,
    true
  )
  v.setUint16(at + 8, GP_FLAGS, true)
  v.setUint16(at + 10, 0, true)
  v.setUint16(at + 12, dos.time, true)
  v.setUint16(at + 14, dos.date, true)
  v.setUint32(at + 16, e.crc32, true)
  v.setUint32(at + 20, size32, true)
  v.setUint32(at + 24, size32, true)
  v.setUint16(at + 28, e.nameBytes.length, true)
  v.setUint16(at + 30, extraLen, true)
  v.setUint16(at + 32, 0, true)
  v.setUint16(at + 34, 0, true)
  v.setUint16(at + 36, 0, true)
  v.setUint32(
    at + 38,
    isDirectory(e) ? DIR_EXTERNAL_ATTRS : EXTERNAL_ATTRS,
    true
  )
  v.setUint32(at + 42, e.needOff ? MARK32 : e.lfhOffset, true)
  buf.set(e.nameBytes, at + CDH_FIXED)
  let p = at + CDH_FIXED + e.nameBytes.length

  if (e.needSize || e.needOff) {
    v.setUint16(p, 0x0001, true)
    v.setUint16(p + 2, (e.needSize ? 16 : 0) + (e.needOff ? 8 : 0), true)
    p += 4

    if (e.needSize) {
      v.setBigUint64(p, BigInt(e.size), true)
      v.setBigUint64(p + 8, BigInt(e.size), true)
      p += 16
    }

    if (e.needOff) {
      v.setBigUint64(p, BigInt(e.lfhOffset), true)
      p += 8
    }
  }

  return writeUt(v, p, e)
}

/** Index of the entry whose CDH contains CD-relative byte `rel`. */
function findCdh(layout: ZipLayoutCore, rel: number): number {
  const es = layout.entries
  let lo = 0
  let hi = es.length - 1

  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1

    if (es[mid]!.cdhRelOffset <= rel) {
      lo = mid
    } else {
      hi = mid - 1
    }
  }

  return lo
}

/**
 * Central directory bytes [from, to) (CD-relative), generated in chunks of whole CDHs (≈64 KiB),
 * trimmed at both ends. Only the CDHs that overlap the range are built.
 */
export function* cdChunks(
  layout: ZipLayoutCore,
  from: number,
  to: number
): Generator<Uint8Array> {
  if (from >= to) {
    return
  }

  let i = findCdh(layout, from)
  const n = layout.entries.length

  while (i < n) {
    const first = layout.entries[i]!

    if (first.cdhRelOffset >= to) {
      return
    }

    let j = i
    let bytes = 0

    while (
      j < n &&
      bytes < CD_CHUNK_BYTES &&
      layout.entries[j]!.cdhRelOffset < to
    ) {
      bytes += layout.entries[j]!.cdhLen
      j++
    }

    const buf = new Uint8Array(bytes)
    const v = new DataView(buf.buffer)
    let at = 0

    for (let k = i; k < j; k++) {
      at = writeCdh(layout, k, buf, v, at)
    }

    const chunkStart = first.cdhRelOffset
    const a = Math.max(from, chunkStart) - chunkStart
    const b = Math.min(to, chunkStart + bytes) - chunkStart
    yield a === 0 && b === bytes ? buf : buf.subarray(a, b)
    i = j
  }
}

/** ZIP64 EOCD + locator (when needed) + EOCD. */
export function tailBytes(layout: ZipLayoutCore): Uint8Array {
  const len = (layout.zip64Eocd ? EOCD64_LEN + LOCATOR64_LEN : 0) + EOCD_LEN
  const buf = new Uint8Array(len)
  const v = new DataView(buf.buffer)
  const n = layout.entries.length
  let at = 0

  if (layout.zip64Eocd) {
    const eocd64Offset = layout.cdOffset + layout.cdSize
    v.setUint32(0, SIG_EOCD64, true)
    v.setBigUint64(4, BigInt(EOCD64_LEN - 12), true)
    v.setUint16(12, MADE_BY, true)
    v.setUint16(14, VERSION_ZIP64, true)
    v.setUint32(16, 0, true)
    v.setUint32(20, 0, true)
    v.setBigUint64(24, BigInt(n), true)
    v.setBigUint64(32, BigInt(n), true)
    v.setBigUint64(40, BigInt(layout.cdSize), true)
    v.setBigUint64(48, BigInt(layout.cdOffset), true)
    v.setUint32(56, SIG_LOCATOR64, true)
    v.setUint32(60, 0, true)
    v.setBigUint64(64, BigInt(eocd64Offset), true)
    v.setUint32(72, 1, true)
    at = EOCD64_LEN + LOCATOR64_LEN
  }

  v.setUint32(at, SIG_EOCD, true)
  v.setUint16(at + 4, 0, true)
  v.setUint16(at + 6, 0, true)
  v.setUint16(at + 8, layout.zip64Eocd ? MARK16 : n, true)
  v.setUint16(at + 10, layout.zip64Eocd ? MARK16 : n, true)
  v.setUint32(at + 12, layout.zip64Eocd ? MARK32 : layout.cdSize, true)
  v.setUint32(at + 16, layout.zip64Eocd ? MARK32 : layout.cdOffset, true)
  v.setUint16(at + 20, 0, true)

  return buf
}

/**
 * Bytes [from, to) (segment-relative) of a generated segment (`lfh`, `cd` or `tail`), as one or more
 * chunks. Throws for `data` segments, whose bytes come from storage.
 */
export function* segmentChunks(
  layout: ZipLayoutCore,
  seg: ZipSegment,
  from = 0,
  to = seg.len
): Generator<Uint8Array> {
  if (from < 0 || to > seg.len || from > to) {
    throw new RangeError('segment range out of bounds')
  }

  if (from === to) {
    return
  }

  switch (seg.kind) {
    case 'lfh': {
      const b = lfhBytes(layout, seg.entry)
      yield from === 0 && to === b.length ? b : b.subarray(from, to)

      return
    }

    case 'cd':
      yield* cdChunks(layout, from, to)

      return
    case 'tail': {
      const b = tailBytes(layout)
      yield from === 0 && to === b.length ? b : b.subarray(from, to)

      return
    }

    case 'data':
      throw new TypeError('data segments are not generated')
  }
}

/** Split the ordered selection into runs of at most `maxPerArchive` entries (≥ 1 archive). */
export function chunkArchives<T>(
  items: readonly T[],
  maxPerArchive: number
): T[][] {
  if (!Number.isInteger(maxPerArchive) || maxPerArchive < 1) {
    throw new RangeError('maxPerArchive must be ≥ 1')
  }

  const out: T[][] = []

  for (let i = 0; i < items.length; i += maxPerArchive) {
    out.push(items.slice(i, i + maxPerArchive))
  }

  return out
}

/** `<base>.zip` for a single archive, else `<base> (part i of N).zip`. */
export function archiveFilename(
  base: string,
  index: number,
  count: number
): string {
  return count <= 1 ? `${base}.zip` : `${base} (part ${index} of ${count}).zip`
}
