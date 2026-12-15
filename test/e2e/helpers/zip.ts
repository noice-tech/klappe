/**
 * Minimal, strict reader for the store-only (ZIP64-capable) archives the Worker streams
 * (PKWARE APPNOTE.TXT). Validates the structure while extracting:
 * EOCD / ZIP64 EOCD + locator, central directory vs. local headers, method 0, no data descriptors,
 * UTF-8 flag, sizes and CRC-32 of every entry.
 */
import { crc32 } from 'node:zlib'

export interface ZipEntry {
  name: string
  size: number
  crc32: number
  /** Uses ZIP64 fields (size or offset ≥ 0xFFFFFFFF). */
  zip64: boolean
  localHeaderOffset: number
  dosTime: number
  dosDate: number
  data: Buffer
}

export interface ZipArchive {
  entries: ZipEntry[]
  /** The archive has ZIP64 end records. */
  zip64: boolean
}

const SIG_LFH = 0x04034b50
const SIG_CDH = 0x02014b50
const SIG_EOCD = 0x06054b50
const SIG_Z64_EOCD = 0x06064b50
const SIG_Z64_LOCATOR = 0x07064b50
const U16_MAX = 0xffff
const U32_MAX = 0xffffffff

class ZipFormatError extends Error {}

function fail(msg: string): never {
  throw new ZipFormatError(`invalid ZIP: ${msg}`)
}

function u64(buf: Buffer, off: number): number {
  const v = buf.readBigUInt64LE(off)

  if (v > BigInt(Number.MAX_SAFE_INTEGER)) {
    fail(`64-bit value too large at ${off}`)
  }

  return Number(v)
}

function findEocd(buf: Buffer): number {
  const min = Math.max(0, buf.length - 22 - 0xffff)

  for (let i = buf.length - 22; i >= min; i--) {
    if (
      buf.readUInt32LE(i) === SIG_EOCD &&
      i + 22 + buf.readUInt16LE(i + 20) === buf.length
    ) {
      return i
    }
  }

  return fail('end of central directory not found')
}

export function readZip(buf: Buffer): ZipArchive {
  if (buf.length < 22) {
    fail('too short')
  }

  const eocd = findEocd(buf)
  let total = buf.readUInt16LE(eocd + 10)
  let cdSize = buf.readUInt32LE(eocd + 12)
  let cdOffset = buf.readUInt32LE(eocd + 16)

  if (buf.readUInt16LE(eocd + 4) !== 0 || buf.readUInt16LE(eocd + 6) !== 0) {
    fail('multi-disk archive')
  }

  const needs64 =
    total === U16_MAX || cdSize === U32_MAX || cdOffset === U32_MAX

  let zip64 = false

  if (eocd >= 20 && buf.readUInt32LE(eocd - 20) === SIG_Z64_LOCATOR) {
    zip64 = true
    const z64Off = u64(buf, eocd - 20 + 8)

    if (buf.readUInt32LE(z64Off) !== SIG_Z64_EOCD) {
      fail('ZIP64 EOCD signature')
    }

    total = u64(buf, z64Off + 32)
    cdSize = u64(buf, z64Off + 40)
    cdOffset = u64(buf, z64Off + 48)

    if (z64Off !== cdOffset + cdSize) {
      fail('ZIP64 EOCD does not follow the central directory')
    }
  } else if (needs64) {
    fail('EOCD has ZIP64 markers but no ZIP64 locator')
  } else if (eocd !== cdOffset + cdSize) {
    fail('EOCD does not follow the central directory')
  }

  const entries: ZipEntry[] = []
  let p = cdOffset

  for (let i = 0; i < total; i++) {
    if (buf.readUInt32LE(p) !== SIG_CDH) {
      fail(`central header ${i} signature`)
    }

    const flags = buf.readUInt16LE(p + 8)
    const method = buf.readUInt16LE(p + 10)
    const dosTime = buf.readUInt16LE(p + 12)
    const dosDate = buf.readUInt16LE(p + 14)
    const crc = buf.readUInt32LE(p + 16)
    let compSize = buf.readUInt32LE(p + 20)
    let size = buf.readUInt32LE(p + 24)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    let lho = buf.readUInt32LE(p + 42)
    const nameBytes = buf.subarray(p + 46, p + 46 + nameLen)
    const name = nameBytes.toString('utf8')
    let entryZip64 = false
    // EXTERNAL: ZIP64 extended information extra field (0x0001) holds values only for 0xFFFFFFFF fields, in order.
    let e = p + 46 + nameLen
    const extraEnd = e + extraLen

    while (e + 4 <= extraEnd) {
      const id = buf.readUInt16LE(e)
      const len = buf.readUInt16LE(e + 2)

      if (id === 0x0001) {
        entryZip64 = true
        let q = e + 4

        if (size === U32_MAX) {
          size = u64(buf, q)
          q += 8
        }

        if (compSize === U32_MAX) {
          compSize = u64(buf, q)
          q += 8
        }

        if (lho === U32_MAX) {
          lho = u64(buf, q)
        }
      }

      e += 4 + len
    }

    if (method !== 0) {
      fail(`${name}: compression method ${method} (expected store)`)
    }

    if (compSize !== size) {
      fail(`${name}: compressed size ${compSize} != size ${size}`)
    }

    if (flags & 0x0008) {
      fail(`${name}: uses a data descriptor`)
    }

    if (!(flags & 0x0800)) {
      fail(`${name}: UTF-8 flag not set`)
    }

    if (buf.readUInt32LE(lho) !== SIG_LFH) {
      fail(`${name}: local header signature`)
    }

    if (buf.readUInt16LE(lho + 8) !== 0) {
      fail(`${name}: local header method`)
    }

    const lNameLen = buf.readUInt16LE(lho + 26)
    const lExtraLen = buf.readUInt16LE(lho + 28)
    const lName = buf.subarray(lho + 30, lho + 30 + lNameLen)

    if (!lName.equals(nameBytes)) {
      fail(`${name}: local header name differs`)
    }

    const lCrc = buf.readUInt32LE(lho + 14)

    if (lCrc !== crc) {
      fail(`${name}: local header CRC differs`)
    }

    const dataStart = lho + 30 + lNameLen + lExtraLen
    const data = buf.subarray(dataStart, dataStart + size)

    if (data.length !== size) {
      fail(`${name}: truncated data`)
    }

    const actual = crc32(data) >>> 0

    if (actual !== crc) {
      fail(
        `${name}: CRC-32 ${actual.toString(16)} != stored ${crc.toString(16)}`
      )
    }

    entries.push({
      name,
      size,
      crc32: crc,
      zip64: entryZip64,
      localHeaderOffset: lho,
      dosTime,
      dosDate,
      data
    })
    p += 46 + nameLen + extraLen + commentLen
  }

  if (p !== cdOffset + cdSize) {
    fail('central directory size mismatch')
  }

  return { entries, zip64 }
}
