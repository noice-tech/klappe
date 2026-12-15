/**
 * Small HTTP helpers shared by the API route modules.
 */
import type { Context } from 'hono'
import type { AppEnv } from '../env'
import { ApiError } from './errors'

/** Largest JSON request body any route accepts. */
const MAX_JSON_BODY_BYTES = 64 * 1024

/** JSON response with the standard headers (charset + no-store). */
export function json(
  data: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders
    }
  })
}

/** 204 No Content with no-store. */
export function noContent(extraHeaders?: Record<string, string>): Response {
  return new Response(null, {
    status: 204,
    headers: { 'cache-control': 'no-store', ...extraHeaders }
  })
}

/**
 * Read a request body into memory, stopping as soon as it exceeds `max` bytes (the stream is then
 * cancelled and null is returned). Works for chunked bodies without Content-Length.
 */
export async function readBounded(
  body: ReadableStream<Uint8Array> | null,
  max: number
): Promise<Uint8Array | null> {
  if (!body) {
    return new Uint8Array(0)
  }

  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0

  for (;;) {
    const { done, value } = await reader.read()

    if (done) {
      break
    }

    total += value.byteLength

    if (total > max) {
      await reader.cancel().catch(() => undefined)

      return null
    }

    chunks.push(value)
  }

  if (chunks.length === 1) {
    return chunks[0]!
  }

  const out = new Uint8Array(total)
  let off = 0

  for (const ch of chunks) {
    out.set(ch, off)
    off += ch.byteLength
  }

  return out
}

/** Parse a JSON object body. Missing/invalid JSON or a non-object → 400 BAD_REQUEST. */
export async function readJsonObject(
  c: Context<AppEnv>
): Promise<Record<string, unknown>> {
  const declared = Number(c.req.header('content-length') ?? 'NaN')

  if (Number.isFinite(declared) && declared > MAX_JSON_BODY_BYTES) {
    throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'JSON body too large')
  }

  // EXTERNAL: Content-Length is optional (chunked bodies): never buffer more than the limit.
  const bytes = await readBounded(c.req.raw.body, MAX_JSON_BODY_BYTES)

  if (!bytes) {
    throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'JSON body too large')
  }

  let value: unknown

  try {
    value = JSON.parse(
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)
    )
  } catch {
    throw new ApiError(400, 'BAD_REQUEST', 'Body is not valid JSON')
  }

  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError(400, 'BAD_REQUEST', 'Body must be a JSON object')
  }

  return value as Record<string, unknown>
}

/** Run a promise after the response (best effort); errors are logged, never thrown. */
export function background(c: Context<AppEnv>, work: Promise<unknown>): void {
  const guarded = work.catch((e: unknown) =>
    console.error('background task failed', e)
  )

  try {
    c.executionCtx.waitUntil(guarded)
  } catch {
    // EXTERNAL: Hono throws on c.executionCtx without an ExecutionContext (e.g. app.request() in tests).
  }
}

/** Parse a cookie header into a map (first occurrence wins). */
export function parseCookies(
  header: string | undefined | null
): Map<string, string> {
  const out = new Map<string, string>()

  if (!header) {
    return out
  }

  for (const part of header.split(';')) {
    const eq = part.indexOf('=')

    if (eq < 0) {
      continue
    }

    const name = part.slice(0, eq).trim()

    if (!name || out.has(name)) {
      continue
    }

    out.set(name, part.slice(eq + 1).trim())
  }

  return out
}
