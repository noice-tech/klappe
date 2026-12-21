/** Turning thrown values into translated, user-facing messages. */
import type { AnyErrorCode } from '../../shared/api'
import { MAX_FILE_BYTES } from '../../shared/constants'
import { t, tError } from '../i18n'
import { ApiClientError } from './api-client'
import { formatBytes } from './format'

export function errorCodeOf(e: unknown): AnyErrorCode {
  return e instanceof ApiClientError ? e.code : 'UNKNOWN'
}

const ACCESS_LOST: ReadonlySet<AnyErrorCode> = new Set<AnyErrorCode>([
  'LINK_INVALID',
  'UNAUTHORIZED',
  'NO_ACCESS'
])

/** The folder no longer opens for this person: no other request for it can succeed either. */
export const accessLost = (code: AnyErrorCode) => ACCESS_LOST.has(code)

/** For sign-in and password forms: says how long to wait after too many attempts. */
export function signInErrorText(e: unknown): string {
  const code = errorCodeOf(e)

  const retryAfter =
    e instanceof ApiClientError ? e.retryAfterSeconds : undefined

  return code === 'RATE_LIMITED' && retryAfter
    ? t('login.rateLimited', {
        minutes: Math.max(1, Math.ceil(retryAfter / 60))
      })
    : errorText(code)
}

/** Translated message for an error code (fills in the placeholders some messages need). */
export function errorText(code: AnyErrorCode): string {
  return tError(code, { max: formatBytes(MAX_FILE_BYTES) })
}
