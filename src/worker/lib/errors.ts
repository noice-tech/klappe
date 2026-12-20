import type { ApiErrorBody, ErrorCode } from '../../shared/api'

/** Throw from any handler; the app's onError turns it into the JSON error body. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode,
    message?: string,
    readonly details?: Record<string, unknown>,
    readonly headers?: Record<string, string>
  ) {
    super(message ?? code)
    this.name = 'ApiError'
  }
}

export function errorBody(
  code: ErrorCode,
  message: string,
  details?: Record<string, unknown>
): ApiErrorBody {
  return { error: details ? { code, message, details } : { code, message } }
}

export function errorResponse(err: ApiError): Response {
  return new Response(
    JSON.stringify(errorBody(err.code, err.message, err.details)),
    {
      status: err.status,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        ...err.headers
      }
    }
  )
}

/** The message of an error and its causes (Drizzle wraps D1 errors). */
export function errorMessage(e: unknown): string {
  if (!(e instanceof Error)) {
    return String(e)
  }

  return e.cause === undefined
    ? e.message
    : `${e.message} ${errorMessage(e.cause)}`
}

/** Seconds until the next 00:00 UTC (when D1 Free daily quotas reset). */
export function secondsUntilUtcMidnight(nowMs: number = Date.now()): number {
  const d = new Date(nowMs)
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)

  return Math.max(1, Math.ceil((next - nowMs) / 1000))
}

/**
 * Is this the D1 "daily limit exceeded" error (Free plan quota)? The exact wording is not documented;
 * this matches conservatively and is verified on the live Free deploy.
 */
export function isD1DailyLimitError(e: unknown): boolean {
  const msg = errorMessage(e).toLowerCase()

  return (
    msg.includes('daily') && (msg.includes('limit') || msg.includes('exceeded'))
  )
}

/**
 * Map D1 errors to ApiErrors: trigger errors (messages contain 'KLAPPE_<X>'), UNIQUE races on the
 * path reservation, and the Free daily quota (503 DAILY_LIMIT + Retry-After). Returns null if not ours.
 * The app's onError MUST run every non-ApiError through this before answering 500.
 */
export function mapD1Error(e: unknown): ApiError | null {
  const msg = errorMessage(e)

  if (isD1DailyLimitError(e)) {
    const s = secondsUntilUtcMidnight()

    return new ApiError(
      503,
      'DAILY_LIMIT',
      'Daily database quota exhausted',
      { retryAfterSeconds: s },
      { 'retry-after': String(s) }
    )
  }

  if (msg.includes('KLAPPE_QUOTA_FOLDER')) {
    return new ApiError(507, 'QUOTA_FOLDER', 'Folder quota exceeded')
  }

  if (msg.includes('KLAPPE_QUOTA_INSTANCE')) {
    return new ApiError(507, 'QUOTA_INSTANCE', 'Instance storage cap exceeded')
  }

  if (msg.includes('KLAPPE_LAST_OWNER')) {
    return new ApiError(409, 'LAST_OWNER', 'At least one owner must remain')
  }

  if (msg.includes('KLAPPE_DIR_NOT_FOUND')) {
    return new ApiError(404, 'DIR_NOT_FOUND', 'Folder not found')
  }

  if (msg.includes('KLAPPE_DIR_BUSY')) {
    return new ApiError(409, 'DIR_BUSY', 'Files are being uploaded into it')
  }

  if (msg.includes('KLAPPE_NAME_TAKEN')) {
    return new ApiError(409, 'NAME_TAKEN', 'The name is already used there')
  }

  if (msg.includes('KLAPPE_PATH_TOO_LONG')) {
    return new ApiError(400, 'INVALID_PATH', 'A path would get too long', {
      reason: 'too_long'
    })
  }

  if (
    msg.includes('KLAPPE_PATH_TAKEN') ||
    /UNIQUE constraint failed: (uploads|files)\.folder_id, \1\.path_fold/.test(
      msg
    )
  ) {
    return new ApiError(
      503,
      'INTERNAL',
      'Path reservation race (retry)',
      undefined,
      { 'retry-after': '1' }
    )
  }

  return null
}

/** R2 errors carry their numeric code at the end of the message, e.g. "... (10024)". */
export function r2ErrorCode(e: unknown): number | null {
  const msg = errorMessage(e)
  const m = /\((\d{5,6})\)\s*$/.exec(msg)

  return m ? Number(m[1]) : null
}
