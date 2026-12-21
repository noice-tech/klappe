import { describe, expect, it } from 'vitest'
import {
  MAX_FILE_BYTES,
  MiB,
  monthlyStorageUsd,
  partCountFor,
  partSizeFor
} from '../../src/shared/constants'
import { isValidCode, newCode } from '../../src/shared/ids'
import {
  assignDiskPaths,
  canonicalizeClientPath,
  emptyDirs,
  validatePath,
  withCopySuffix
} from '../../src/shared/paths'
import { parseSharePath, sharePath, slugify } from '../../src/shared/slug'
import {
  contrastOnPaper,
  DARK_ON_ACCENT,
  apcaContrast,
  buttonColorsFor,
  darkAccentFor,
  uiAccentFor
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
  it('monthly storage cost', () => {
    const GB = 1e9
    const today = Date.UTC(2026, 11, 20)
    const january = Date.UTC(2027, 0, 1)
    const march = Date.UTC(2027, 2, 15)

    for (const now of [today, january, march]) {
      expect(monthlyStorageUsd(0, now)).toEqual({ min: 0, max: 0 })
      expect(monthlyStorageUsd(10 * GB, now)).toEqual({ min: 0, max: 0 })
    }

    /** A started GB is billed in full. */
    expect(monthlyStorageUsd(10 * GB + 1, march)).toEqual({
      min: 0.02,
      max: 0.02
    })
    /** 1,010 GB − 10 free = 1,000 × $0.015 = $15.00, or × $0.0185 = $18.50 */
    expect(monthlyStorageUsd(1010 * GB, today)).toEqual({ min: 15, max: 15 })
    expect(monthlyStorageUsd(1010 * GB, january)).toEqual({
      min: 15,
      max: 18.5
    })
    expect(monthlyStorageUsd(1010 * GB, march - 1)).toEqual({
      min: 15,
      max: 18.5
    })
    expect(monthlyStorageUsd(1010 * GB, march)).toEqual({
      min: 18.5,
      max: 18.5
    })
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

it('folders without files: which are empty, and their names on disk', () => {
  expect(
    emptyDirs(['Audio', 'Card/CLIP', 'Docs', 'Docs/Old'], ['card/clip/1.mov'])
  ).toEqual(['Audio', 'Docs/Old'])

  const names = assignDiskPaths(
    [
      { id: 'a', path: 'Card/1.mov' },
      { id: 'b', path: 'CARD/2.mov' },
      { id: 'c', path: 'x:y' }
    ],
    ['card/Empty', 'x?y']
  )

  expect(Object.fromEntries(names)).toEqual({
    a: 'Card/1.mov',
    b: 'Card/2.mov',
    c: 'x_y',
    'card/Empty/': 'Card/Empty',
    'x?y/': 'x_y (2)'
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
  it('derive the dark and UI variants and readable button colors', () => {
    expect(
      ['#b4532a', '#000000', '#1d4ed8', '#ffee00'].map(darkAccentFor)
    ).toEqual(['#b4532a', '#606060', '#2052dc', '#ffee00'])
    expect(contrastOnPaper('#b4532a', 'light')).toBeCloseTo(4.776, 3)
    expect(uiAccentFor('#b4532a', 'light')).toBe('#b4532a')

    for (const hex of ['#b4532a', '#ffee00', '#757e5a', '#7f7f7f', '#000000']) {
      expect(
        contrastOnPaper(uiAccentFor(hex, 'light'), 'light')
      ).toBeGreaterThanOrEqual(3)
      expect(
        contrastOnPaper(uiAccentFor(hex, 'dark'), 'dark')
      ).toBeGreaterThanOrEqual(3)
    }

    expect(buttonColorsFor('#b4532a')).toEqual({
      fill: '#b4532a',
      text: '#ffffff'
    })
    expect(buttonColorsFor('#3b82f6')).toEqual({
      fill: '#3b82f6',
      text: '#ffffff'
    })
    expect(buttonColorsFor('#ffee00')).toEqual({
      fill: '#ffee00',
      text: DARK_ON_ACCENT
    })

    const emerald = buttonColorsFor('#10b981')
    expect(emerald.text).toBe('#ffffff')
    expect(emerald.fill).not.toBe('#10b981')
    expect(apcaContrast('#ffffff', emerald.fill)).toBeGreaterThanOrEqual(60)
    expect(apcaContrast('#ffffff', emerald.fill)).toBeLessThan(61)

    for (let v = 0; v < 0x1000000; v += 0x1f3a5b) {
      const hex = `#${v.toString(16).padStart(6, '0')}`
      const b = buttonColorsFor(hex)
      expect(apcaContrast(b.text, b.fill)).toBeGreaterThanOrEqual(60)
    }
  })
})
