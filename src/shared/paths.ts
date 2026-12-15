/**
 * Canonical relative paths for uploaded files. Used by the browser (to build clientPath) and by
 * the Worker (to validate). A canonical path:
 *   - is Unicode NFC,
 *   - uses "/" separators, no leading/trailing "/", no empty segments,
 *   - has no "." or ".." segment, no "\" and no control characters (U+0000–U+001F, U+007F),
 *   - has no C1 controls, bidi controls or invisible format characters (FORMAT_CHARS) that make a
 *     name display differently from what it is ("Rechnung<U+202E>fdp.exe" shows as "…exe.pdf"),
 *   - has ≤ MAX_PATH_SEGMENTS segments, each ≤ MAX_SEGMENT_BYTES UTF-8 bytes,
 *   - is ≤ MAX_PATH_BYTES UTF-8 bytes in total.
 */
export const MAX_PATH_BYTES = 1024
export const MAX_SEGMENT_BYTES = 255
export const MAX_PATH_SEGMENTS = 64

/** OS junk the browser skips when collecting files (compared against the last segment). */
export const IGNORED_FILE_NAMES: ReadonlySet<string> = new Set([
  '.DS_Store',
  'Thumbs.db',
  'desktop.ini',
  '.localized'
])

/** Also skipped: AppleDouble files ("._name") and Chrome swap files ("*.crswap"). */
export function isIgnoredFileName(name: string): boolean {
  return (
    IGNORED_FILE_NAMES.has(name) ||
    name.startsWith('._') ||
    name.endsWith('.crswap')
  )
}

const encoder = new TextEncoder()

export function utf8Length(s: string): number {
  return encoder.encode(s).length
}

export type PathProblem =
  | 'empty'
  | 'dot_segment'
  | 'control_char'
  | 'format_char'
  | 'backslash'
  | 'too_long'
  | 'segment_too_long'
  | 'too_deep'
  | 'not_canonical'

/**
 * Characters that spoof how a name looks: C1 controls (U+0080–U+009F), the Arabic letter mark
 * (U+061C), zero-width space (U+200B), LRM/RLM (U+200E/U+200F), bidi embeddings/overrides
 * (U+202A–U+202E), word joiner and invisible operators (U+2060–U+2064), bidi isolates
 * (U+2066–U+2069) and the BOM / zero-width no-break space (U+FEFF). ZWNJ/ZWJ (U+200C/U+200D) are
 * allowed: they are part of emoji sequences and of normal Persian/Indic spelling.
 * The client replaces them with "_" (canonicalizeClientPath); the server rejects them.
 */
const FORMAT_CHARS =
  /[\u0080-\u009f\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/

const FORMAT_CHARS_G = new RegExp(FORMAT_CHARS.source, 'g')

/**
 * Client side: turn a dropped entry fullPath ("/Camera A/clip.mov"), a webkitRelativePath
 * ("Camera A/clip.mov") or a bare File.name into canonical form. Backslashes are replaced by "_"
 * (they can only come from exotic file names). Does not validate length — call validatePath.
 */
export function canonicalizeClientPath(input: string): string {
  return input
    .normalize('NFC')
    .replace(/\\/g, '_')
    .replace(FORMAT_CHARS_G, '_')
    .split('/')
    .filter((seg) => seg.length > 0)
    .join('/')
}

/** Server side (and client pre-check). Returns null when `path` is canonical and valid. */
export function validatePath(path: string): PathProblem | null {
  if (path.length === 0) {
    return 'empty'
  }

  if (path.normalize('NFC') !== path) {
    return 'not_canonical'
  }

  if (path.includes('\\')) {
    return 'backslash'
  }

  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(path)) {
    return 'control_char'
  }

  if (FORMAT_CHARS.test(path)) {
    return 'format_char'
  }

  const segs = path.split('/')

  if (segs.length > MAX_PATH_SEGMENTS) {
    return 'too_deep'
  }

  for (const seg of segs) {
    if (seg.length === 0) {
      return 'not_canonical'
    }

    if (seg === '.' || seg === '..') {
      return 'dot_segment'
    }

    if (utf8Length(seg) > MAX_SEGMENT_BYTES) {
      return 'segment_too_long'
    }
  }

  if (utf8Length(path) > MAX_PATH_BYTES) {
    return 'too_long'
  }

  return null
}

/** "a/b/c.mov" → ["a", "a/b"] */
export function ancestorDirs(path: string): string[] {
  const segs = path.split('/')
  const out: string[] = []

  for (let i = 1; i < segs.length; i++) {
    out.push(segs.slice(0, i).join('/'))
  }

  return out
}

/** Last segment. */
export function baseName(path: string): string {
  const i = path.lastIndexOf('/')

  return i < 0 ? path : path.slice(i + 1)
}

/** Directory part without trailing slash ("" for top level). */
export function dirName(path: string): string {
  const i = path.lastIndexOf('/')

  return i < 0 ? '' : path.slice(0, i)
}

/**
 * Collision rename: "dir/name.ext" + 2 → "dir/name (2).ext"; "dir/README" + 3 → "dir/README (3)".
 * The extension is the part after the last "." of the last segment, unless that "." is the first char.
 */
export function withCopySuffix(path: string, n: number): string {
  const dir = dirName(path)
  const base = baseName(path)
  const dot = base.lastIndexOf('.')

  const renamed =
    dot > 0
      ? `${base.slice(0, dot)} (${n})${base.slice(dot)}`
      : `${base} (${n})`

  return dir ? `${dir}/${renamed}` : renamed
}

/** Is `path` inside directory `prefix` ("" = root)? prefix has no trailing slash. */
export function isUnderPrefix(path: string, prefix: string): boolean {
  return prefix === '' || path.startsWith(prefix + '/')
}

/**
 * Byte-wise UTF-8 comparison (deterministic ordering for listings and ZIP entries). UTF-8 byte order
 * equals Unicode code point order, so this compares code points and allocates nothing. It matches
 * SQLite's BINARY collation on a UTF-8 database (`ORDER BY path`), which is the preferred way to sort
 * large lists (share view, ZIP entry order).
 */
export function compareUtf8(a: string, b: string): number {
  if (a === b) {
    return 0
  }

  let i = 0
  let j = 0

  while (i < a.length && j < b.length) {
    const ca = a.codePointAt(i)!
    const cb = b.codePointAt(j)!

    if (ca !== cb) {
      return ca - cb
    }

    i += ca > 0xffff ? 2 : 1
    j += cb > 0xffff ? 2 : 1
  }

  return a.length - i - (b.length - j)
}

/**
 * Case-insensitive uniqueness key of a canonical path (stored as files.path_fold / uploads.path_fold).
 * Two paths with equal folds collide (APFS/NTFS are case-insensitive), so the second one is renamed.
 * Locale-independent; the result is an opaque key (not necessarily NFC), never shown to users.
 */
export function foldPath(path: string): string {
  return path.normalize('NFC').toLowerCase()
}

/**
 * Half-open range [lo, hi) of folded keys that start with `foldPath(dir) + "/"` — every path inside
 * directory `dir`. Use as `path_fold >= ? AND path_fold < ?` so the (folder_id, path_fold) index is
 * used (never LIKE: SQLite LIKE is case-insensitive and cannot use a BINARY index).
 */
export function foldedDirRange(dir: string): [string, string] {
  const f = foldPath(dir)

  return [f + '/', f + '0'] // "0" (0x30) is the byte after "/" (0x2F)
}

/**
 * Half-open range of folded keys for copy-suffix candidates of `path`: everything starting with the
 * folded stem + " (" (see withCopySuffix). ")" (0x29) is the byte after "(" (0x28).
 */
export function foldedCopySuffixRange(path: string): [string, string] {
  const dir = dirName(path)
  const base = baseName(path)
  const dot = base.lastIndexOf('.')
  const stem = dot > 0 ? base.slice(0, dot) : base
  const f = foldPath(dir ? `${dir}/${stem}` : stem)

  return [f + ' (', f + ' )']
}

// ---- names on disk (directory download) and inside ZIP archives -------------------------------

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i

/**
 * One path segment made safe for macOS/Windows/Linux file systems and ZIP extractors:
 * `<>:"\|?*`, control characters and FORMAT_CHARS → "_" (this also removes drive prefixes like "C:"), trailing dots
 * and spaces are trimmed, Windows reserved device names get a "_" prefix, empty → "_".
 */
export function diskSafeSegment(seg: string): string {
  // eslint-disable-next-line no-control-regex
  let out = seg
    .replace(/[<>:"\\|?*\u0000-\u001f\u007f]/g, '_')
    .replace(FORMAT_CHARS_G, '_')
    .replace(/[. ]+$/, '')

  if (out === '') {
    out = '_'
  }

  if (WINDOWS_RESERVED.test(out)) {
    out = '_' + out
  }

  return out
}

/**
 * Deterministic mapping from relative paths to names that are unique on a case-insensitive file
 * system after diskSafeSegment(). Used by BOTH the ZIP layout (entry names) and the directory
 * download (relative paths on disk), over the whole selection BEFORE it is split into archives.
 *
 * `entries` must be in a deterministic order: directory download uses path order (UTF-8 bytes); the
 * ZIP uses its entry order. The order decides which duplicate keeps the plain name.
 * The first entry to claim a (case-folded, sanitized) name in a directory keeps it; a later file
 * gets " (<id first 8 chars>)" before its extension, a later directory gets the same suffix using
 * the id of the first file that needed it. Files and directories share one namespace per directory.
 * Returns fileId → relative disk path ("/"-separated).
 */
export function assignDiskPaths(
  entries: readonly { id: string; path: string }[]
): Map<string, string> {
  const out = new Map<string, string>()
  const dirMap = new Map<string, string>() // original dir path → disk dir path
  const taken = new Map<string, Set<string>>() // disk dir path → folded child names

  const claim = (
    parent: string,
    name: string,
    suffixId: string,
    isFile: boolean
  ): string => {
    let set = taken.get(parent)

    if (!set) {
      taken.set(parent, (set = new Set()))
    }

    let candidate = name
    let key = candidate.toLowerCase()

    if (set.has(key)) {
      const dot = isFile ? name.lastIndexOf('.') : -1

      const add = (tag: string) =>
        dot > 0
          ? `${name.slice(0, dot)} (${tag})${name.slice(dot)}`
          : `${name} (${tag})`

      candidate = add(suffixId.slice(0, 8))
      key = candidate.toLowerCase()

      if (set.has(key)) {
        candidate = add(suffixId)
        key = candidate.toLowerCase()
      }
    }

    set.add(key)

    return candidate
  }

  for (const { id, path } of entries) {
    const segs = path.split('/')
    let parentDisk = ''
    let dirPath = ''

    for (let i = 0; i < segs.length - 1; i++) {
      dirPath = i === 0 ? segs[0]! : `${dirPath}/${segs[i]!}`
      let disk = dirMap.get(dirPath)

      if (disk === undefined) {
        const name = claim(parentDisk, diskSafeSegment(segs[i]!), id, false)
        disk = parentDisk ? `${parentDisk}/${name}` : name
        dirMap.set(dirPath, disk)
      }

      parentDisk = disk
    }

    const leaf = claim(
      parentDisk,
      diskSafeSegment(segs[segs.length - 1]!),
      id,
      true
    )

    out.set(id, parentDisk ? `${parentDisk}/${leaf}` : leaf)
  }

  return out
}
