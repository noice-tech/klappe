import { describe, expect, it } from 'vitest'
import {
  MAX_FILE_BYTES,
  MiB,
  partCountFor,
  partSizeFor
} from '../../src/shared/constants'
import { isValidCode, newCode } from '../../src/shared/ids'
import {
  canonicalizeClientPath,
  validatePath,
  withCopySuffix
} from '../../src/shared/paths'
import { parseSharePath, sharePath, slugify } from '../../src/shared/slug'
import {
  accentHasLowContrast,
  contrastOnPaper,
  DARK_ON_ACCENT,
  darkAccentFor,
  onAccentFor
} from '../../src/web/lib/color'
import { crc32Combine } from '../../src/web/upload/crc32'
import { bytes, crc32 } from '../worker/client'

describe('shared algorithms', () => {
  it('part size', () => {
    expect(partSizeFor(0)).toBe(16 * MiB)
    expect(partCountFor(0)).toBe(1)
    expect(partCountFor(16 * MiB)).toBe(1)
    expect(partCountFor(16 * MiB + 1)).toBe(2)
    expect(partSizeFor(MAX_FILE_BYTES)).toBe(90 * MiB)
    expect(partCountFor(MAX_FILE_BYTES)).toBe(10_000)
    expect(() => partSizeFor(MAX_FILE_BYTES + 1)).toThrow(RangeError)

    for (const s of [1e9, 1e11, 2.5e11, 5e11, 8e11]) {
      expect(partCountFor(s)).toBeLessThanOrEqual(10_000)
    }
  })
  it('codes', () => {
    const c = newCode()
    expect(isValidCode(c)).toBe(true)
    expect(parseSharePath(`/projekt-ueber-${c}`)).toEqual({ code: c })
    expect(parseSharePath(`/${c}`)).toEqual({ code: c })
    expect(parseSharePath(`/admin`)).toBeNull()
  })
  it('slug', () => {
    expect(slugify('Nordlicht Film — Übergabe Größe 2')).toBe(
      'nordlicht-film-uebergabe-groesse-2'
    )
    expect(sharePath('x', true, 'abcdefghijkm')).toBe('/x-abcdefghijkm')
    expect(sharePath('x', false, 'abcdefghijkm')).toBe('/abcdefghijkm')
  })
  it('paths', () => {
    expect(canonicalizeClientPath('/Camera A/clip.mov')).toBe(
      'Camera A/clip.mov'
    )
    expect(validatePath('Camera A/clip.mov')).toBeNull()
    expect(validatePath('a/../b')).toBe('dot_segment')
    expect(withCopySuffix('a/clip.mov', 2)).toBe('a/clip (2).mov')
    expect(withCopySuffix('.env', 2)).toBe('.env (2)')
  })
})

describe('format characters (bidi / invisible / C1)', () => {
  it('rejects them on the server, replaces them on the client and on disk', async () => {
    const { canonicalizeClientPath, diskSafeSegment, validatePath } =
      await import('../../src/shared/paths')

    expect(validatePath('Rechnung‮fdp.exe')).toBe('format_char')
    expect(validatePath('Final​.mov')).toBe('format_char')
    expect(validatePath('a\u0085b')).toBe('format_char')
    expect(validatePath('x⁧y⁩')).toBe('format_char')
    expect(validatePath('Family \u{1F468}‍\u{1F469}.jpg')).toBeNull()
    expect(canonicalizeClientPath('/Card/Rechnung‮fdp.exe')).toBe(
      'Card/Rechnung_fdp.exe'
    )
    expect(validatePath(canonicalizeClientPath('Final​.mov'))).toBeNull()
    expect(diskSafeSegment('Rechnung‮fdp.exe')).toBe('Rechnung_fdp.exe')
  })
})

describe('upload checksums', () => {
  it('combines per-part CRC-32s into the CRC-32 of the whole file', () => {
    const data = bytes(1_000_003, 42)

    for (const cuts of [
      [0],
      [1],
      [500_000],
      [1, 2, 3, 999_999],
      [16, 1_000_000]
    ]) {
      const edges = [0, ...cuts, data.length]
      let crc = crc32(data.subarray(edges[0], edges[1]))

      for (let i = 1; i < edges.length - 1; i++) {
        const part = data.subarray(edges[i], edges[i + 1])
        crc = crc32Combine(crc, crc32(part), part.length)
      }

      expect(crc).toBe(crc32(data))
    }
  })
})

describe('accent colors', () => {
  it('derive the dark variant, the text color and the contrast warning', () => {
    expect(
      ['#b4532a', '#000000', '#1d4ed8', '#ffee00'].map(darkAccentFor)
    ).toEqual(['#c9663e', '#868686', '#457bff', '#ffee00'])
    expect(onAccentFor('#1d4ed8')).toBe('#ffffff')
    expect(onAccentFor('#ffee00')).toBe(DARK_ON_ACCENT)
    expect(contrastOnPaper('#b4532a', 'light')).toBeCloseTo(4.776, 3)
    expect(accentHasLowContrast('#ffee00')).toBe(true)
    expect(accentHasLowContrast('#b4532a')).toBe(false)
  })
})
