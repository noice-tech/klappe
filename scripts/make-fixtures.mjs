#!/usr/bin/env node
/**
 * Deterministic test fixtures.
 *
 * Writes pseudo-random files (seeded xorshift128, one seed per file) into
 * `test/fixtures/generated/` (gitignored), sets fixed mtimes, writes `manifest.json` next to them
 * and prints the manifest JSON to stdout. Running it twice produces byte-identical files.
 *
 * Usage:
 *   node scripts/make-fixtures.mjs [--out <dir>] [--force] [--verify] [--quiet]
 *     --out     output directory (default: test/fixtures/generated)
 *     --force   regenerate even if an up-to-date manifest exists
 *     --verify  re-hash every file of an existing manifest instead of only checking size + mtime
 *     --quiet   do not print the manifest to stdout (only a one-line summary to stderr)
 *
 * Fixture sets (`set` in the manifest):
 *   camera  — `camera/Shoot_Day1/` nested camera folders, uploaded as a folder:
 *             duplicate basenames (Camera-A/C0001.mov + Camera-B/C0001.mov), a 40 MiB multi-part
 *             clip (3 parts at 16 MiB), a camera-card tree (A001/CLIP/A001C001.MXF …), a 0-byte
 *             file, a name stored in NFD on disk ("Szene_Ü_Straße.wav"), and OS junk files that
 *             the browser must skip (.DS_Store, ._AppleDouble).
 *   export  — `export/Final_Export_v1.mp4`, the studio's finished export (18 MiB, 2 parts).
 *   resume  — `resume/Interview_A_cam.mov`, 72 MiB + 123 B (5 parts) for interrupted-upload tests.
 *   dup1/2/3 — `dup-v1|v2|v3/clip.mov`: v1 and v2 have the same size but different content,
 *             v3 has a different size (collision → "clip (2).mov", "clip (3).mov").
 *   many    — `many/Batch_048/` 48 small files in 4 card folders (concurrency).
 *   concA/concB — `concurrent-a/Roll_A/`, `concurrent-b/Roll_B/` two small trees uploaded at once.
 */
import { createHash } from 'node:crypto'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeSync
} from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32 } from 'node:zlib'

/** Bump when the fixture definitions or the generator change (forces regeneration). */
export const FIXTURE_VERSION = 3

const KiB = 1024
const MiB = 1024 * KiB

/** 2026-11-20T09:00:00Z — every fixture gets BASE_MTIME + index minutes (whole seconds). */
const BASE_MTIME_MS = Date.UTC(2026, 10, 20, 9, 0, 0)

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..'
)

export const DEFAULT_OUT_DIR = path.join(
  repoRoot,
  'test',
  'fixtures',
  'generated'
)

/**
 * Upload base of each set: `folder` sets are uploaded with <input webkitdirectory> on `dir`, so the
 * uploaded path starts with basename(dir); `files` sets are uploaded file by file (path = file name).
 * @type {Record<string, { dir: string; mode: "folder" | "files" }>}
 */
export const SETS = {
  camera: { dir: 'camera/Shoot_Day1', mode: 'folder' },
  export: { dir: 'export', mode: 'files' },
  resume: { dir: 'resume', mode: 'files' },
  dup1: { dir: 'dup-v1', mode: 'files' },
  dup2: { dir: 'dup-v2', mode: 'files' },
  dup3: { dir: 'dup-v3', mode: 'files' },
  many: { dir: 'many/Batch_048', mode: 'folder' },
  concA: { dir: 'concurrent-a/Roll_A', mode: 'folder' },
  concB: { dir: 'concurrent-b/Roll_B', mode: 'folder' }
}

/** NFD on disk on purpose: the browser/server must canonicalise to NFC. */
const NFD_NAME = 'Szene_Ü_Straße.wav' // "Szene_Ü_Straße.wav" with a combining diaeresis

/**
 * @typedef {{ set: keyof typeof SETS; rel: string; size: number; seed?: string; text?: string; ignored?: boolean }} FixtureDef
 * `rel` is relative to the set's dir, "/"-separated, exactly as written to disk.
 */

/** @returns {FixtureDef[]} */
function definitions() {
  /** @type {FixtureDef[]} */
  const defs = [
    // camera: nested camera folders, duplicate basenames, multipart, camera card, 0-byte, NFD, junk
    { set: 'camera', rel: 'Camera-A/C0001.mov', size: 3 * MiB + 17 },
    { set: 'camera', rel: 'Camera-A/C0002.mov', size: 1 * MiB },
    { set: 'camera', rel: 'Camera-A/C0003.mov', size: 40 * MiB },
    { set: 'camera', rel: 'Camera-B/C0001.mov', size: 2 * MiB + 5 },
    { set: 'camera', rel: 'Camera-B/C0002.mov', size: 512 * KiB },
    { set: 'camera', rel: 'A001/CLIP/A001C001.MXF', size: 1536 * KiB },
    { set: 'camera', rel: 'A001/CLIP/A001C002.MXF', size: 700 * KiB + 3 },
    {
      set: 'camera',
      rel: 'A001/CLIP/A001C001M01.XML',
      size: 0,
      text: '<?xml version="1.0" encoding="UTF-8"?>\n<NonRealTimeMeta><Duration value="250"/></NonRealTimeMeta>\n'
    },
    { set: 'camera', rel: 'A001/GENERAL/INDEX.BIN', size: 0 },
    { set: 'camera', rel: `Audio/${NFD_NAME}`, size: 300 * KiB + 1 },
    { set: 'camera', rel: '.DS_Store', size: 6 * KiB, ignored: true },
    {
      set: 'camera',
      rel: 'Camera-A/._C0001.mov',
      size: 4 * KiB,
      ignored: true
    },
    // export from the studio
    { set: 'export', rel: 'Final_Export_v1.mp4', size: 18 * MiB },
    // interrupted multipart upload: 16+16+16+16+8 MiB (+123 B) = 5 parts
    { set: 'resume', rel: 'Interview_A_cam.mov', size: 72 * MiB + 123 },
    // duplicates: same name; v1/v2 same size, different content; v3 different size
    { set: 'dup1', rel: 'clip.mov', size: 256 * KiB, seed: 'dup-v1' },
    { set: 'dup2', rel: 'clip.mov', size: 256 * KiB, seed: 'dup-v2' },
    { set: 'dup3', rel: 'clip.mov', size: 300 * KiB, seed: 'dup-v3' }
  ]

  for (let card = 1; card <= 4; card++) {
    for (let i = 1; i <= 12; i++) {
      const n = (card - 1) * 12 + i
      defs.push({
        set: 'many',
        rel: `Card-0${card}/IMG_${String(n).padStart(4, '0')}.JPG`,
        size: 1 * KiB + ((n * 7919) % (96 * KiB))
      })
    }
  }

  for (const [set, prefix] of /** @type {const} */ ([
    ['concA', 'A'],
    ['concB', 'B']
  ])) {
    for (let i = 1; i <= 6; i++) {
      defs.push({
        set,
        rel: `${prefix}${String(i).padStart(3, '0')}.mov`,
        size: 600 * KiB + i * 131 * KiB
      })
    }
  }

  return defs
}

// ---- deterministic PRNG ---------------------------------------------------------------------------

/** FNV-1a 32-bit over the UTF-8 bytes of `s`. */
function fnv1a(s, basis = 0x811c9dc5) {
  let h = basis >>> 0

  for (const b of Buffer.from(s, 'utf8')) {
    h ^= b
    h = Math.imul(h, 0x01000193) >>> 0
  }

  return h >>> 0
}

/** xorshift128 stream; fills Uint32Array chunks. Never all-zero state. */
class XorShift128 {
  constructor(seedText) {
    this.x = fnv1a(seedText) || 0x9e3779b9
    this.y = fnv1a(seedText, 0x01234567) || 0x243f6a88
    this.z = fnv1a(seedText, 0x89abcdef) || 0xb7e15162
    this.w = fnv1a(seedText, 0xdeadbeef) || 0x6a09e667
  }
  /** @param {Uint32Array} out */
  fill(out) {
    let { x, y, z, w } = this

    for (let i = 0; i < out.length; i++) {
      const t = (x ^ (x << 11)) >>> 0
      x = y
      y = z
      z = w
      w = (w ^ (w >>> 19) ^ (t ^ (t >>> 8))) >>> 0
      out[i] = w
    }

    this.x = x
    this.y = y
    this.z = z
    this.w = w
  }
}

/** Writes `size` pseudo-random bytes to `file`; returns { sha256, crc32 }. */
function writeRandomFile(file, size, seedText) {
  const rng = new XorShift128(seedText)
  const chunkWords = MiB / 4
  const words = new Uint32Array(chunkWords)
  const bytes = new Uint8Array(words.buffer)
  const hash = createHash('sha256')
  let crc = 0
  const fd = openSync(file, 'w')

  try {
    let left = size

    while (left > 0) {
      rng.fill(words)
      const n = Math.min(left, bytes.length)
      const view = bytes.subarray(0, n)
      hash.update(view)
      crc = crc32(view, crc)
      let off = 0

      while (off < n) {
        off += writeSync(fd, view, off, n - off)
      }

      left -= n
    }
  } finally {
    closeSync(fd)
  }

  return { sha256: hash.digest('hex'), crc32: crc >>> 0 }
}

function writeTextFile(file, text) {
  const buf = Buffer.from(text, 'utf8')
  const fd = openSync(file, 'w')

  try {
    let off = 0

    while (off < buf.length) {
      off += writeSync(fd, buf, off, buf.length - off)
    }
  } finally {
    closeSync(fd)
  }

  return {
    size: buf.length,
    sha256: createHash('sha256').update(buf).digest('hex'),
    crc32: crc32(buf) >>> 0
  }
}

function hashFile(file) {
  const data = readFileSync(file)

  return {
    sha256: createHash('sha256').update(data).digest('hex'),
    crc32: crc32(data) >>> 0
  }
}

// ---- manifest -------------------------------------------------------------------------------------

/**
 * @typedef {object} ManifestFile
 * @property {string} set
 * @property {string} diskPath   path relative to the output dir, as written to disk (may be NFD)
 * @property {string} uploadPath canonical path the browser sends (NFC; includes the top folder for folder sets)
 * @property {number} size
 * @property {string} sha256
 * @property {number} crc32
 * @property {number} mtimeMs
 * @property {boolean} ignored   OS junk the browser skips (never uploaded)
 */

function buildEntry(def, index) {
  const set = SETS[def.set]
  const diskPath = `${set.dir}/${def.rel}`

  const uploadRel =
    set.mode === 'folder'
      ? `${path.posix.basename(set.dir)}/${def.rel}`
      : path.posix.basename(def.rel)

  return {
    set: def.set,
    diskPath,
    uploadPath: uploadRel.normalize('NFC'),
    mtimeMs: BASE_MTIME_MS + index * 60_000,
    ignored: def.ignored === true
  }
}

/** Generates every fixture into `outDir` and returns the manifest. */
export function generate(outDir = DEFAULT_OUT_DIR) {
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  const files = []
  definitions().forEach((def, index) => {
    const base = buildEntry(def, index)
    const abs = path.join(outDir, ...base.diskPath.split('/'))
    mkdirSync(path.dirname(abs), { recursive: true })
    let size = def.size
    let sums

    if (def.text !== undefined) {
      const r = writeTextFile(abs, def.text)
      size = r.size
      sums = r
    } else {
      sums = writeRandomFile(
        abs,
        def.size,
        `klappe-fixture:${def.seed ?? base.diskPath}`
      )
    }

    const t = new Date(base.mtimeMs)
    utimesSync(abs, t, t)
    files.push({ ...base, size, sha256: sums.sha256, crc32: sums.crc32 })
  })

  const manifest = {
    version: FIXTURE_VERSION,
    generator: 'scripts/make-fixtures.mjs',
    outDir: path.relative(repoRoot, outDir).split(path.sep).join('/'),
    sets: SETS,
    files
  }

  writeTextFile(
    path.join(outDir, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`
  )

  return manifest
}

/** Returns the existing manifest when it is current and every file is intact, else null. */
export function loadIfCurrent(
  outDir = DEFAULT_OUT_DIR,
  { verify = false } = {}
) {
  const manifestPath = path.join(outDir, 'manifest.json')

  if (!existsSync(manifestPath)) {
    return null
  }

  let manifest

  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch {
    return null
  }

  if (manifest?.version !== FIXTURE_VERSION || !Array.isArray(manifest.files)) {
    return null
  }

  for (const f of manifest.files) {
    const abs = path.join(outDir, ...f.diskPath.split('/'))
    let st

    try {
      st = statSync(abs)
    } catch {
      return null
    }

    if (st.size !== f.size || Math.round(st.mtimeMs) !== f.mtimeMs) {
      return null
    }

    if (verify) {
      const h = hashFile(abs)

      if (h.sha256 !== f.sha256 || h.crc32 !== f.crc32) {
        return null
      }
    }
  }

  return manifest
}

/** Loads a current manifest or regenerates. */
export function ensure(
  outDir = DEFAULT_OUT_DIR,
  { force = false, verify = false } = {}
) {
  if (!force) {
    const existing = loadIfCurrent(outDir, { verify })

    if (existing) {
      return { manifest: existing, generated: false }
    }
  }

  return { manifest: generate(outDir), generated: true }
}

function parseArgs(argv) {
  const opts = {
    out: DEFAULT_OUT_DIR,
    force: false,
    verify: false,
    quiet: false
  }

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]

    if (a === '--out') {
      opts.out = path.resolve(argv[++i] ?? '')
    } else if (a === '--force') {
      opts.force = true
    } else if (a === '--verify') {
      opts.verify = true
    } else if (a === '--quiet') {
      opts.quiet = true
    } else if (a === '--help' || a === '-h') {
      process.stdout.write(
        'Usage: node scripts/make-fixtures.mjs [--out <dir>] [--force] [--verify] [--quiet]\n'
      )
      process.exit(0)
    } else {
      process.stderr.write(`make-fixtures: unknown argument ${a}\n`)
      process.exit(2)
    }
  }

  return opts
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const opts = parseArgs(process.argv.slice(2))
  const started = Date.now()

  const { manifest, generated } = ensure(opts.out, {
    force: opts.force,
    verify: opts.verify
  })

  const total = manifest.files.reduce((s, f) => s + f.size, 0)
  process.stderr.write(
    `make-fixtures: ${generated ? 'generated' : 'up to date'} — ${manifest.files.length} files, ` +
      `${(total / MiB).toFixed(1)} MiB in ${path.relative(process.cwd(), opts.out) || '.'} (${Date.now() - started} ms)\n`
  )

  if (!opts.quiet) {
    process.stdout.write(`${JSON.stringify(manifest, null, 2)}\n`)
  }
}
