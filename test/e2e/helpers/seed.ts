/** Seeds folders with fixture files through the real HTTP upload protocol (fast, UI-independent). */
import type { FileDto } from '../../../src/shared/api'
import type { KlappeApi } from './api'
import type { FixtureFile, Fixtures, FixtureSetName } from './fixtures'

/** Uploads every non-ignored file of `set` as a link holder; returns uploadPath → FileDto. */
export async function seedSet(
  api: KlappeApi,
  code: string,
  fx: Fixtures,
  set: FixtureSetName
): Promise<Map<string, FileDto>> {
  const out = new Map<string, FileDto>()

  for (const f of fx.files(set)) {
    const r = await api.uploadFile(code, f.uploadPath, fx.abs(f), f.mtimeMs)
    out.set(f.uploadPath, r.file)
  }

  return out
}

/** Uploads one fixture file under an explicit client path. */
export async function seedFile(
  api: KlappeApi,
  code: string,
  fx: Fixtures,
  file: FixtureFile,
  clientPath = file.uploadPath
): Promise<FileDto> {
  return (await api.uploadFile(code, clientPath, fx.abs(file), file.mtimeMs))
    .file
}
