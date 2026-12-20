/**
 * Whether "Try again" can help for a failed upload. True for transient failures
 * (network, 5xx except 501/507, 429, damaged data); false when the same request would fail again
 * (quota or instance full, invalid path or name, file too large, link gone). For those the UI
 * names the next step instead of offering a retry.
 */
import type { AnyErrorCode } from '../../shared/api'

const NOT_RETRYABLE: ReadonlySet<AnyErrorCode> = new Set<AnyErrorCode>([
  'QUOTA_FOLDER',
  'QUOTA_INSTANCE',
  'INVALID_PATH',
  'FILE_TOO_LARGE',
  'PAYLOAD_TOO_LARGE',
  'LINK_INVALID',
  'UNAUTHORIZED',
  'FORBIDDEN',
  'NO_ACCESS',
  'FORBIDDEN_ORIGIN'
])

export function isUserRetryable(
  error: AnyErrorCode | null | undefined
): boolean {
  return error != null && !NOT_RETRYABLE.has(error)
}

/** The next step for a failure that a retry cannot fix (null when a retry is the next step). */
export type NextStep = 'rename' | 'space' | null

export function nextStepFor(error: AnyErrorCode | null | undefined): NextStep {
  if (error === 'INVALID_PATH') {
    return 'rename'
  }

  if (error === 'QUOTA_FOLDER' || error === 'QUOTA_INSTANCE') {
    return 'space'
  }

  return null
}
