/**
 * Access to the generated fixtures (scripts/make-fixtures.mjs). The generator is idempotent, so
 * calling ensureFixtures() from every spec is cheap after the first run.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from './env'

export const FIXTURES_DIR = path.join(
  REPO_ROOT,
  'test',
  'fixtures',
  'generated'
)

export type FixtureSetName =
  | 'camera'
  | 'export'
  | 'resume'
  | 'dup1'
  | 'dup2'
  | 'dup3'
  | 'many'
  | 'concA'
  | 'concB'

export interface FixtureFile {
  set: FixtureSetName
  /** Relative to FIXTURES_DIR, "/"-separated, exactly as on disk (may be NFD). */
  diskPath: string
  /** Canonical NFC path the browser uploads (folder sets include the top folder name). */
  uploadPath: string
  size: number
  sha256: string
  crc32: number
  mtimeMs: number
  /** OS junk (.DS_Store, ._*) that the browser must skip. */
  ignored: boolean
}

export interface FixtureManifest {
  version: number
  sets: Record<FixtureSetName, { dir: string; mode: 'folder' | 'files' }>
  files: FixtureFile[]
}

let cached: Fixtures | undefined

export class Fixtures {
  constructor(readonly manifest: FixtureManifest) {}

  /** Uploadable (non-ignored) files of a set, or every file with `includeIgnored`. */
  files(set: FixtureSetName, { includeIgnored = false } = {}): FixtureFile[] {
    return this.manifest.files.filter(
      (f) => f.set === set && (includeIgnored || !f.ignored)
    )
  }

  /** The single file of a one-file set. */
  one(set: FixtureSetName): FixtureFile {
    const files = this.files(set)

    if (files.length !== 1) {
      throw new Error(`fixture set ${set} has ${files.length} files`)
    }

    return files[0]!
  }

  /** The file with this upload path (within `set`). */
  byUploadPath(set: FixtureSetName, uploadPath: string): FixtureFile {
    const f = this.files(set, { includeIgnored: true }).find(
      (x) => x.uploadPath === uploadPath
    )

    if (!f) {
      throw new Error(`fixture ${set}:${uploadPath} not found`)
    }

    return f
  }

  /** Absolute path of a fixture file. */
  abs(file: FixtureFile): string {
    return path.join(FIXTURES_DIR, ...file.diskPath.split('/'))
  }

  /** Absolute directory of a set (what `setInputFiles(dir)` receives for folder sets). */
  setDir(set: FixtureSetName): string {
    return path.join(FIXTURES_DIR, ...this.manifest.sets[set].dir.split('/'))
  }

  /** Name of the top folder a folder set is uploaded as. */
  setRootName(set: FixtureSetName): string {
    return path.posix.basename(this.manifest.sets[set].dir)
  }
}

/** Generates the fixtures if needed (fast no-op when current) and returns them. */
export function ensureFixtures(): Fixtures {
  if (cached) {
    return cached
  }

  execFileSync(
    process.execPath,
    [path.join(REPO_ROOT, 'scripts', 'make-fixtures.mjs'), '--quiet'],
    {
      cwd: REPO_ROOT,
      stdio: ['ignore', 'ignore', 'inherit']
    }
  )

  const manifest = JSON.parse(
    readFileSync(path.join(FIXTURES_DIR, 'manifest.json'), 'utf8')
  ) as FixtureManifest

  cached = new Fixtures(manifest)

  return cached
}
