/**
 * ZIP mode (Safari/Firefox). The Worker streams deterministic
 * store-only ZIP64 archives; the browser's own download manager handles resume (Range/If-Range
 * against the archive ETag). Large selections are split into numbered archives, each offered
 * as its own link so every download starts from a user gesture.
 */
import type { ZipArchiveDto, ZipManifestDto } from '../../shared/api'
import { api, ApiClientError, toApiClientError } from '../lib/api-client'

/**
 * Fetch the archive list for `prefix` ("" = whole folder). Call it right before offering the links:
 * the archive URLs carry the current ETag (`v=`) and go stale when files are added or removed.
 * Throws ApiClientError (FILE_NOT_FOUND when the prefix has no files, LINK_INVALID, NETWORK, …).
 */
export function getZipManifest(
  code: string,
  prefix: string
): Promise<ZipManifestDto> {
  return api.zipManifest(code, prefix)
}

export interface ZipLink {
  archive: ZipArchiveDto
  /** 1-based part number and the number of parts ("Part 1 of 3"). */
  part: number
  parts: number
  href: string
  filename: string
  size: number
}

/** One link per archive, in order. A single archive is started by the UI directly. */
export function zipArchiveLinks(manifest: ZipManifestDto): ZipLink[] {
  const parts = manifest.archives.length

  return manifest.archives.map((archive) => ({
    archive,
    part: archive.index,
    parts,
    href: archive.url,
    filename: archive.filename,
    size: archive.size
  }))
}

/**
 * Cheap freshness check before a click starts a (possibly huge) archive download: a HEAD of the
 * versioned URL answers 412 ZIP_CHANGED when the archive changed since the manifest was fetched.
 * Resolves true when the link is current, false when the manifest must be fetched again.
 * Throws ApiClientError for other failures (LINK_INVALID, NETWORK, …).
 */
export async function isZipArchiveCurrent(
  archive: ZipArchiveDto,
  signal?: AbortSignal
): Promise<boolean> {
  let res: Response

  try {
    res = await fetch(archive.url, {
      method: 'HEAD',
      cache: 'no-store',
      credentials: 'same-origin',
      signal
    })
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') {
      throw e
    }

    throw new ApiClientError(
      0,
      'NETWORK',
      (e as Error)?.message ?? 'network error'
    )
  }

  if (res.ok) {
    return true
  }

  // 412 ZIP_CHANGED. A HEAD 404 has no body to tell ZIP_ARCHIVE_NOT_FOUND, FILE_NOT_FOUND and
  // LINK_INVALID apart: re-fetching the manifest surfaces the exact error.
  if (res.status === 412 || res.status === 404) {
    return false
  }

  throw await toApiClientError(res)
}
