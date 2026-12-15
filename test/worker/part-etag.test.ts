import { describe, expect, it } from 'vitest'
import { checkPartEtag } from '../../src/worker/api/uploads'
import { ApiError } from '../../src/worker/lib/errors'

// EXTERNAL: real R2 returns the MD5 of a stored multipart part as its ETag (checked on R2 on 2026-12-13).
describe('checkPartEtag', () => {
  const md5 = '1cedc7d4e5e5e650301c1d7ff24cee84'

  it("accepts R2's ETag when it equals the browser's MD5 (quoted or not, any case)", () => {
    expect(() => checkPartEtag(md5, md5, 1)).not.toThrow()
    expect(() => checkPartEtag(`"${md5.toUpperCase()}"`, md5, 1)).not.toThrow()
  })

  it('rejects a part whose stored bytes differ from what the browser read', () => {
    try {
      checkPartEtag('0690e03fee5479cd8e22b5d4756986ec', md5, 7)
      expect.unreachable()
    } catch (e) {
      expect(e).toBeInstanceOf(ApiError)
      expect((e as ApiError).status).toBe(422)
      expect((e as ApiError).code).toBe('PART_HASH_MISMATCH')
    }
  })

  it('falls back to the length check when the ETag is not an MD5 (local emulator)', () => {
    expect(() =>
      checkPartEtag('2Pv3cUtcqLk0RuEQHcDJ7Ksw', md5, 1)
    ).not.toThrow()
  })
})
