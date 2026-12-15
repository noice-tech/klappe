/**
 * Decorative URL slug derived from a folder name. Never used for lookup; only `code` matters.
 * Rules: German transliteration (ä→ae, ö→oe, ü→ue, ß→ss), then strip remaining diacritics (NFKD),
 * lowercase, every run of non [a-z0-9] → "-", trim "-", cut to ≤ 40 chars at a "-" boundary
 * when possible. May return "" (then the share path is just "/<code>").
 */
export const SLUG_MAX = 40

export function slugify(name: string): string {
  let s = name
    .replace(/Ä/g, 'Ae')
    .replace(/Ö/g, 'Oe')
    .replace(/Ü/g, 'Ue')
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')

  if (s.length > SLUG_MAX) {
    const cut = s.slice(0, SLUG_MAX)
    const lastDash = cut.lastIndexOf('-')
    s = (lastDash >= 20 ? cut.slice(0, lastDash) : cut).replace(/-+$/g, '')
  }

  return s
}

/** Canonical share path for a folder. */
export function sharePath(
  slug: string,
  showSlug: boolean,
  code: string
): string {
  return showSlug && slug ? `/${slug}-${code}` : `/${code}`
}

/**
 * Parse the first path segment of a share URL ("/<slug>-<code>" or "/<code>").
 * Returns the code (last 12 chars) when the segment is shaped like a share link, else null.
 * The slug part is ignored for lookup (wrong slug + right code → redirect to canonical).
 */
export function parseSharePath(pathname: string): { code: string } | null {
  const m = /^\/(?:([^/]*)-)?([abcdefghijkmnpqrstuvwxyz23456789]{12})\/?$/.exec(
    pathname
  )

  if (!m) {
    return null
  }

  return { code: m[2]! }
}
