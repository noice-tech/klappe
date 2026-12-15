/**
 * Streams a byte range of a ZIP layout.
 *
 * Generated segments (headers, central directory, tail) are written from JS; data segments are one
 * ranged `R2Bucket.get` each, opened lazily and one at a time, and piped natively into the output with
 * `pipeTo(…, { preventClose: true })` (no JS per chunk). The output is a `FixedLengthStream`, so the
 * response has an exact Content-Length and a short write errors the stream instead of producing a
 * silently shorter (and therefore corrupt) download.
 */
import { findSegment, segmentChunks, type ZipLayoutCore } from './layout'

/** The subset of R2Bucket the streamer needs (tests inject fakes). */
export interface ZipObjectSource {
  get(
    key: string,
    options: { range: { offset: number; length: number } }
  ): Promise<R2ObjectBody | R2Object | null>
}

export class ZipSourceError extends Error {
  override name = 'ZipSourceError'
}

export interface ZipStream {
  readable: ReadableStream<Uint8Array>
  /** Settles when the pump ends (rejects on a storage error; the readable is then errored). */
  done: Promise<void>
}

/**
 * Verifies that `obj` is the object the layout expects and that it delivers exactly
 * [offset, offset + length). Returns an error message, or null when it is fine.
 */
export function checkSourceObject(
  obj: R2ObjectBody | R2Object | null,
  expectedSize: number,
  offset: number,
  length: number
): string | null {
  if (obj === null) {
    return 'object missing'
  }

  if (!('body' in obj) || !obj.body) {
    return 'object has no body'
  }

  if (obj.size !== expectedSize) {
    return `object size ${obj.size} ≠ expected ${expectedSize}`
  }

  const r = obj.range as
    | { offset?: number; length?: number; suffix?: number }
    | undefined

  if (r === undefined) {
    // No range echoed: acceptable only when the whole object was requested.
    return offset === 0 && length === obj.size ? null : 'range not echoed'
  }

  if (r.suffix !== undefined) {
    return r.suffix === length && obj.size - r.suffix === offset
      ? null
      : 'unexpected suffix range'
  }

  const rOff = r.offset ?? 0
  const rLen = r.length ?? obj.size - rOff

  return rOff === offset && rLen === length
    ? null
    : `range ${rOff}+${rLen} ≠ requested ${offset}+${length}`
}

/**
 * Stream bytes [start, endInclusive] of the archive. The returned `readable` has exactly
 * `endInclusive − start + 1` bytes or errors. Does not block: pumping runs in a detached task
 * (`done`), which callers should hand to `ctx.waitUntil`.
 */
export function streamZipRange(
  layout: ZipLayoutCore,
  source: ZipObjectSource,
  start: number,
  endInclusive: number
): ZipStream {
  if (!(start >= 0 && endInclusive >= start && endInclusive < layout.total)) {
    throw new RangeError('range outside the archive')
  }

  const length = endInclusive - start + 1
  const { readable, writable } = new FixedLengthStream(length)
  const done = pump(layout, source, writable, start, endInclusive + 1)
  // The rejection is surfaced through the errored readable; keep `done` from being unhandled.
  done.catch(() => undefined)

  return { readable, done }
}

async function pump(
  layout: ZipLayoutCore,
  source: ZipObjectSource,
  writable: WritableStream<ArrayBuffer | ArrayBufferView>,
  from: number,
  to: number
): Promise<void> {
  let writer: WritableStreamDefaultWriter<
    ArrayBuffer | ArrayBufferView
  > | null = writable.getWriter()

  try {
    let pos = from
    let k = findSegment(layout, pos)

    while (pos < to) {
      const seg = layout.segments[k]!
      const segOff = pos - seg.start
      const take = Math.min(seg.start + seg.len, to) - pos

      if (seg.kind === 'data') {
        const entry = layout.entries[seg.entry]!

        const obj = await source.get(entry.key, {
          range: { offset: segOff, length: take }
        })

        const problem = checkSourceObject(obj, entry.size, segOff, take)

        if (problem !== null) {
          // Do not pipe a body we cannot trust; release it and fail the download (client resumes).
          if (obj && 'body' in obj && obj.body) {
            await obj.body.cancel().catch(() => undefined)
          }

          throw new ZipSourceError(`entry ${seg.entry}: ${problem}`)
        }

        writer.releaseLock()
        writer = null
        await (obj as R2ObjectBody).body.pipeTo(writable, {
          preventClose: true
        })
        writer = writable.getWriter()
      } else {
        for (const chunk of segmentChunks(layout, seg, segOff, segOff + take)) {
          await writer.write(chunk)
        }
      }

      pos += take
      k++
    }

    await writer.close()
  } catch (err) {
    try {
      const w = writer ?? writable.getWriter()
      await w.abort(err)
    } catch {
      // already errored (e.g. pipeTo aborted it)
    }

    throw err
  }
}
