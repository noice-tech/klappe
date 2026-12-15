import { describe, expect, it } from 'vitest'
import { parseRange } from '../../src/worker/lib/range'

describe('parseRange (RFC 9110 §14)', () => {
  it('answers valid ranges', () => {
    expect(parseRange('bytes=0-99', 200)).toEqual({
      kind: 'partial',
      start: 0,
      end: 99
    })
    expect(parseRange('bytes=150-', 200)).toEqual({
      kind: 'partial',
      start: 150,
      end: 199
    })
    expect(parseRange('bytes=150-999', 200)).toEqual({
      kind: 'partial',
      start: 150,
      end: 199
    })
    expect(parseRange('bytes=-50', 200)).toEqual({
      kind: 'partial',
      start: 150,
      end: 199
    })
  })

  it('416 only for a valid range that starts past the end', () => {
    expect(parseRange('bytes=200-', 200)).toEqual({ kind: 'unsatisfiable' })
    expect(parseRange('bytes=500-600', 200)).toEqual({ kind: 'unsatisfiable' })
    expect(parseRange('bytes=99999999999999999999-', 200)).toEqual({
      kind: 'unsatisfiable'
    })
  })

  it('ignores an invalid range-spec (last-pos < first-pos) wherever it starts', () => {
    expect(parseRange('bytes=50-10', 200)).toEqual({ kind: 'full' })
    expect(parseRange('bytes=500-100', 200)).toEqual({ kind: 'full' })
    expect(parseRange('bytes=0-1,5-9', 200)).toEqual({ kind: 'full' })
  })
})
