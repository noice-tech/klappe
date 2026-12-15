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
    expect(validatePath('Family \u{1F468}‍\u{1F469}.jpg')).toBeNull() // ZWJ stays allowed
    expect(canonicalizeClientPath('/Card/Rechnung‮fdp.exe')).toBe(
      'Card/Rechnung_fdp.exe'
    )
    expect(validatePath(canonicalizeClientPath('Final​.mov'))).toBeNull()
    expect(diskSafeSegment('Rechnung‮fdp.exe')).toBe('Rechnung_fdp.exe')
  })
})
