/** An upload in progress as one page sees it over time. All times are the server's, so clocks cannot differ. */
import type { UploadInProgressDto } from '../../shared/api'
import { UPLOAD_STALLED_MS } from '../../shared/constants'

/** The speed is the average over this many completed parts. */
const SPEED_SAMPLES = 12

/** Parts sent at the same time also finish together: over a shorter time the speed means nothing. */
const MIN_SPEED_SPAN_MS = 10_000

export interface LiveUpload extends UploadInProgressDto {
  /** Since the last progress, by the server's clock. */
  idleMs: number
  stalled: boolean
  /** It made progress while this page was watching. */
  moving: boolean
  /** null until enough was seen. */
  bytesPerSecond: number | null
  samples: { at: number; bytes: number }[]
}

/** Adds what was learned from earlier answers. `previous` is the same upload in the last one. */
export function track(
  u: UploadInProgressDto,
  now: number,
  previous: LiveUpload | undefined
): LiveUpload {
  const idleMs = Math.max(0, now - u.updatedAt)
  const sample = { at: u.updatedAt, bytes: u.doneBytes }
  const last = previous?.samples.at(-1)
  let samples = [sample]

  if (previous && last?.at === sample.at) {
    samples = previous.samples
  } else if (previous && last && sample.bytes > last.bytes) {
    samples = [...previous.samples, sample].slice(-SPEED_SAMPLES)
  }

  const first = samples[0]!
  const span = sample.at - first.at

  return {
    ...u,
    idleMs,
    stalled: idleMs >= UPLOAD_STALLED_MS,
    moving:
      previous !== undefined && (previous.moving || last!.at !== u.updatedAt),
    bytesPerSecond:
      span >= MIN_SPEED_SPAN_MS
        ? ((sample.bytes - first.bytes) * 1000) / span
        : null,
    samples
  }
}
