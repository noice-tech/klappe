import { describe, expect, it } from 'vitest'
import {
  SpeedMeter,
  backoffDelay,
  classifyFailure,
  contiguousDonePrefix,
  etaSeconds,
  fileKey,
  nextHashCredit,
  readErrorCode,
  secondsUntilUtcMidnight
} from '../../src/web/upload/policy'
import { crcHexToNumber } from '../../src/web/upload/hash-core'
import { JsCrc32, JsSha256, sha256Hex, pseudoRandomBytes } from './upload-fakes'

describe('upload policy', () => {
  it('file key', () => {
    expect(fileKey('A/b.mov', 10, 5)).toBe('A/b.mov\u000010\u00005')
  })

  it('backoff is min(max, base·2^n)·[0.5..1]', () => {
    const t = { baseDelayMs: 1000, maxDelayMs: 60_000 }
    expect(backoffDelay(0, 0, t)).toBe(500)
    expect(backoffDelay(0, 1, t)).toBe(1000)
    expect(backoffDelay(3, 1, t)).toBe(8000)
    expect(backoffDelay(10, 1, t)).toBe(60_000)
    expect(backoffDelay(1000, 0, t)).toBe(30_000)
  })

  it('classifies failures', () => {
    const now = Date.UTC(2026, 11, 8, 23, 0, 0)
    expect(classifyFailure({ status: 0, code: 'NETWORK' }, now)).toEqual({
      kind: 'network'
    })
    expect(classifyFailure({ status: 404, code: 'LINK_INVALID' }, now)).toEqual(
      { kind: 'link_invalid' }
    )
    expect(
      classifyFailure(
        { status: 503, code: 'DAILY_LIMIT', retryAfterSeconds: 42 },
        now
      )
    ).toEqual({ kind: 'daily_limit', delayMs: 42_000 })
    expect(classifyFailure({ status: 503, code: 'DAILY_LIMIT' }, now)).toEqual({
      kind: 'daily_limit',
      delayMs: 3_600_000
    })
    expect(
      classifyFailure(
        { status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 7 },
        now
      )
    ).toEqual({ kind: 'backoff', counted: false, delayMs: 7000 })
    expect(
      classifyFailure({ status: 409, code: 'PART_IN_PROGRESS' }, now)
    ).toEqual({ kind: 'in_progress' })
    expect(
      classifyFailure({ status: 422, code: 'PART_HASH_MISMATCH' }, now)
    ).toEqual({ kind: 'rehash' })
    expect(
      classifyFailure({ status: 404, code: 'UPLOAD_NOT_FOUND' }, now)
    ).toEqual({ kind: 'restart' })
    expect(
      classifyFailure({ status: 410, code: 'UPLOAD_STORAGE_EXPIRED' }, now)
    ).toEqual({ kind: 'restart' })
    expect(
      classifyFailure({ status: 409, code: 'PARTS_MISSING' }, now)
    ).toEqual({ kind: 'refresh' })
    expect(
      classifyFailure({ status: 502, code: 'STORAGE_ERROR' }, now)
    ).toEqual({ kind: 'backoff', counted: true })
    expect(classifyFailure({ status: 500, code: 'INTERNAL' }, now)).toEqual({
      kind: 'backoff',
      counted: true,
      delayMs: undefined
    })

    for (const code of [
      'FINGERPRINT_MISMATCH',
      'PART_CONFLICT',
      'QUOTA_FOLDER',
      'QUOTA_INSTANCE',
      'FILE_TOO_LARGE',
      'INVALID_PATH'
    ] as const) {
      expect(classifyFailure({ status: 400, code }, now)).toEqual({
        kind: 'fatal',
        code
      })
    }

    expect(
      classifyFailure({ status: 501, code: 'NOT_IMPLEMENTED' }, now)
    ).toEqual({ kind: 'fatal', code: 'NOT_IMPLEMENTED' })
    expect(classifyFailure({ status: 400, code: 'BAD_REQUEST' }, now)).toEqual({
      kind: 'fatal',
      code: 'BAD_REQUEST'
    })
  })

  it('seconds until UTC midnight', () => {
    expect(secondsUntilUtcMidnight(Date.UTC(2026, 0, 1, 23, 59, 30))).toBe(30)
    expect(secondsUntilUtcMidnight(Date.UTC(2026, 0, 1, 0, 0, 0))).toBe(86_400)
  })

  it('contiguous done prefix', () => {
    expect(contiguousDonePrefix(new Set())).toBe(0)
    expect(contiguousDonePrefix(new Set([2, 3]))).toBe(0)
    expect(contiguousDonePrefix(new Set([1, 2, 3, 5]))).toBe(3)
  })

  it('hash credit: done parts are free, at most `ahead` parts wait for upload', () => {
    const done = new Set([1, 2, 3])
    const needs = (n: number) => !done.has(n)
    // Nothing granted yet: parts 1-3 are done (free), 4 and 5 need uploads (2 ahead) → credit 5.
    expect(nextHashCredit(0, 10, needs, 0, 2)).toEqual({
      credit: 5,
      waiting: 2
    })
    // Both waiting parts still queued → no more credit.
    expect(nextHashCredit(5, 10, needs, 2, 2)).toEqual({
      credit: 5,
      waiting: 2
    })
    // One started → one more.
    expect(nextHashCredit(5, 10, needs, 1, 2)).toEqual({
      credit: 6,
      waiting: 2
    })
    // Never beyond partCount.
    expect(nextHashCredit(9, 10, () => false, 0, 2)).toEqual({
      credit: 10,
      waiting: 0
    })
    // Bounded scan over long done streaks.
    expect(nextHashCredit(0, 10_000, () => false, 0, 2, 64).credit).toBe(64)
  })

  it('speed meter smooths and decays', () => {
    const m = new SpeedMeter(10_000)
    m.tick(0)
    m.add(1_000_000)
    expect(m.tick(1000)).toBeCloseTo(1_000_000, -3)

    for (let t = 2000; t <= 11_000; t += 1000) {
      m.add(2_000_000)
      m.tick(t)
    }

    expect(m.bytesPerSecond).toBeGreaterThan(1_500_000)
    expect(m.bytesPerSecond).toBeLessThan(2_000_000)

    for (let t = 12_000; t <= 200_000; t += 1000) {
      m.tick(t)
    }

    expect(m.bytesPerSecond).toBe(0)
  })

  it('eta', () => {
    expect(etaSeconds(100, 0)).toBeNull()
    expect(etaSeconds(0, 0)).toBe(0)
    expect(etaSeconds(1000, 300)).toBe(4)
  })

  it('read errors', () => {
    expect(readErrorCode(new DOMException('x', 'NotReadableError'))).toBe(
      'FILE_CHANGED'
    )
    expect(readErrorCode(new DOMException('x', 'NotFoundError'))).toBe(
      'FILE_UNREADABLE'
    )
    expect(readErrorCode(new Error('x'))).toBe('FILE_UNREADABLE')
  })
})

describe('test hashers match the platform', () => {
  it('JsSha256 = WebCrypto, incl. save/load mid-stream', async () => {
    for (const len of [0, 1, 55, 56, 63, 64, 65, 1000, 100_003]) {
      const bytes = pseudoRandomBytes(len, len + 1)
      const h = new JsSha256().init()
      const cut = Math.floor(len / 3)
      h.update(bytes.subarray(0, cut))
      const h2 = new JsSha256().init().load(h.save())
      h2.update(bytes.subarray(cut))
      expect(h2.digest('hex')).toBe(await sha256Hex(bytes))
    }
  })
  it('JsCrc32 reference vector', () => {
    const c = new JsCrc32().init().update(new TextEncoder().encode('123456789'))
    expect(crcHexToNumber(c.digest('hex'))).toBe(0xcbf43926)
  })
})
