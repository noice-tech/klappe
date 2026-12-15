/**
 * HTTP Range / If-Range handling shared by single-file and ZIP downloads (RFC 9110 §14).
 * Only single ranges are supported; multi-range requests are answered with the full body (200).
 */
export type RangeResult =
  /** No or ignored Range → 200 with the whole body. */
  | { kind: 'full' }
  /** Inclusive end → 206. */
  | { kind: 'partial'; start: number; end: number }
  /** → 416 with a Content-Range header naming the full size. */
  | { kind: 'unsatisfiable' }

export function parseRange(header: string | null, size: number): RangeResult {
  if (!header) {
    return { kind: 'full' }
  }

  const m = /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(header)

  // EXTERNAL: RFC 9110 lets a server ignore a malformed or multi-range Range header.
  if (!m) {
    return { kind: 'full' }
  }

  const [, a, b] = m

  if (a === '' && b === '') {
    return { kind: 'full' }
  }

  if (a === '') {
    const suffixLength = Number(b)

    if (suffixLength === 0) {
      return { kind: 'unsatisfiable' }
    }

    if (size === 0) {
      return { kind: 'unsatisfiable' }
    }

    const start = Math.max(0, size - suffixLength)

    return { kind: 'partial', start, end: size - 1 }
  }

  const start = Number(a)
  let end = b === '' ? Number.POSITIVE_INFINITY : Number(b)

  // EXTERNAL: last-pos < first-pos makes the range-spec invalid (RFC 9110 §14.1.1): ignore the header,
  // whatever first-pos is. Only a valid spec that starts past the end is unsatisfiable (416).
  if (end < start) {
    return { kind: 'full' }
  }

  if (!Number.isSafeInteger(start) || start >= size) {
    return { kind: 'unsatisfiable' }
  }

  if (end > size - 1) {
    end = size - 1
  }

  return { kind: 'partial', start, end }
}

/**
 * If-Range: the Range applies only when the validator matches the current representation.
 * We compare against our strong ETag (exact string match) or an HTTP-date equal to Last-Modified.
 */
export function ifRangeAllows(
  ifRange: string | null,
  etag: string,
  lastModifiedMs: number
): boolean {
  if (ifRange === null) {
    return true
  }

  const v = ifRange.trim()

  // EXTERNAL: If-Range requires a strong validator (RFC 9110 §13.1.5), so a weak ETag never matches.
  if (v.startsWith('"') || v.startsWith('W/')) {
    return v === etag
  }

  const t = Date.parse(v)

  return (
    Number.isFinite(t) &&
    Math.floor(t / 1000) === Math.floor(lastModifiedMs / 1000)
  )
}

/**
 * Resolve Range + If-Range in one go. Pass `lastModifiedMs = NaN` to accept ONLY an ETag in If-Range
 * (the ZIP endpoint: a date cannot identify an archive whose membership is positional).
 */
export function resolveRange(
  req: Request,
  size: number,
  etag: string,
  lastModifiedMs: number
): RangeResult {
  const range = req.headers.get('range')

  if (!range) {
    return { kind: 'full' }
  }

  if (!ifRangeAllows(req.headers.get('if-range'), etag, lastModifiedMs)) {
    return { kind: 'full' }
  }

  return parseRange(range, size)
}

/**
 * If-None-Match (RFC 9110 §13.1.2): weak comparison against our strong ETag, comma-separated lists
 * and "*". True → answer 304 (GET/HEAD).
 */
export function ifNoneMatchMatches(
  header: string | null,
  etag: string
): boolean {
  if (header === null) {
    return false
  }

  const want = etag.startsWith('W/') ? etag.slice(2) : etag

  for (const raw of header.split(',')) {
    const v = raw.trim()

    if (v === '*') {
      return true
    }

    if ((v.startsWith('W/') ? v.slice(2) : v) === want) {
      return true
    }
  }

  return false
}

export function contentRange(start: number, end: number, size: number): string {
  return `bytes ${start}-${end}/${size}`
}

/** RFC 6266 / 8187 Content-Disposition with an ASCII fallback and a UTF-8 filename*. */
export function contentDisposition(
  filename: string,
  type: 'attachment' | 'inline' = 'attachment'
): string {
  const ascii = filename
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\]/g, '_')

  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()
  )

  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

export function httpDate(ms: number): string {
  return new Date(ms).toUTCString()
}
