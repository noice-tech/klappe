/**
 * Network observation for upload/download tests: records every part PUT, init and file GET a
 * context sends, and can hold back part requests so an upload stops at a known point.
 */
import type { BrowserContext, Request, Response, Route } from '@playwright/test'
import type {
  InitUploadResponse,
  PartUploadResponse
} from '../../../src/shared/api'

const PART_RE = /\/api\/s\/([^/]+)\/uploads\/([^/?]+)\/parts\/(\d+)(?:\?|$)/
const INIT_RE = /\/api\/s\/([^/]+)\/uploads(?:\?|$)/
const FILE_RE = /\/api\/s\/([^/]+)\/files\/([^/?]+)(?:\?|$)/

export function partNumberOf(url: string): number | null {
  const m = PART_RE.exec(new URL(url).pathname)

  return m ? Number(m[3]) : null
}

export interface PartRequestRecord {
  code: string
  uploadId: string
  partNumber: number
  at: number
}

export interface PartResponseRecord extends PartRequestRecord {
  httpStatus: number
  /** Parsed body status ("stored" | "already_done"), or the error code. */
  result: string | null
}

export interface FileRequestRecord {
  fileId: string
  method: string
  range: string | null
  ifRange: string | null
  httpStatus: number | null
}

/** Records the upload protocol traffic of one browser context. */
export class UploadTraffic {
  readonly partRequests: PartRequestRecord[] = []
  readonly partResponses: PartResponseRecord[] = []
  readonly initResponses: InitUploadResponse[] = []
  private readonly pending: Promise<unknown>[] = []

  static attach(context: BrowserContext): UploadTraffic {
    const t = new UploadTraffic()
    context.on('request', (req) => t.onRequest(req))
    context.on('response', (res) => t.onResponse(res))

    return t
  }

  private onRequest(req: Request): void {
    if (req.method() !== 'PUT') {
      return
    }

    const m = PART_RE.exec(new URL(req.url()).pathname)

    if (m) {
      this.partRequests.push({
        code: m[1]!,
        uploadId: m[2]!,
        partNumber: Number(m[3]),
        at: Date.now()
      })
    }
  }

  private onResponse(res: Response): void {
    const req = res.request()
    const pathname = new URL(res.url()).pathname

    if (req.method() === 'PUT') {
      const m = PART_RE.exec(pathname)

      if (!m) {
        return
      }

      const base = {
        code: m[1]!,
        uploadId: m[2]!,
        partNumber: Number(m[3]),
        at: Date.now()
      }

      this.pending.push(
        res
          .json()
          .then((body: unknown) => {
            const b = body as Partial<PartUploadResponse> & {
              error?: { code?: string }
            }

            this.partResponses.push({
              ...base,
              httpStatus: res.status(),
              result: b.status ?? b.error?.code ?? null
            })
          })
          .catch(() =>
            this.partResponses.push({
              ...base,
              httpStatus: res.status(),
              result: null
            })
          )
      )
    } else if (
      req.method() === 'POST' &&
      INIT_RE.test(pathname) &&
      res.status() < 300
    ) {
      this.pending.push(
        res
          .json()
          .then((body: unknown) =>
            this.initResponses.push(body as InitUploadResponse)
          )
          .catch(() => undefined)
      )
    }
  }

  /** Waits for all response bodies seen so far to be parsed. */
  async settle(): Promise<void> {
    await Promise.allSettled(this.pending)
  }

  /** Part numbers whose PUT was answered 200 "stored". */
  storedParts(uploadId?: string): number[] {
    return uniqueSorted(
      this.partResponses
        .filter(
          (r) =>
            r.httpStatus === 200 &&
            r.result === 'stored' &&
            (!uploadId || r.uploadId === uploadId)
        )
        .map((r) => r.partNumber)
    )
  }

  /** Part numbers that left the browser (request events), deduplicated. */
  sentParts(uploadId?: string): number[] {
    return uniqueSorted(
      this.partRequests
        .filter((r) => !uploadId || r.uploadId === uploadId)
        .map((r) => r.partNumber)
    )
  }
}

/** Records file download requests (`/api/s/:code/files/:id`) with their Range headers. */
export class DownloadTraffic {
  readonly requests: FileRequestRecord[] = []
  private readonly pending: Promise<unknown>[] = []

  static attach(context: BrowserContext): DownloadTraffic {
    const t = new DownloadTraffic()
    context.on('request', (req) => {
      const m = FILE_RE.exec(new URL(req.url()).pathname)

      if (!m) {
        return
      }

      const record: FileRequestRecord = {
        fileId: m[2]!,
        method: req.method(),
        range: null,
        ifRange: null,
        httpStatus: null
      }

      t.requests.push(record)
      t.pending.push(
        req.allHeaders().then((h) => {
          record.range = h['range'] ?? null
          record.ifRange = h['if-range'] ?? null
        })
      )
    })
    context.on('response', (res) => {
      const m = FILE_RE.exec(new URL(res.url()).pathname)

      if (!m) {
        return
      }

      const record = [...t.requests]
        .reverse()
        .find((r) => r.fileId === m[2] && r.httpStatus === null)

      if (record) {
        record.httpStatus = res.status()
      }
    })

    return t
  }

  async settle(): Promise<void> {
    await Promise.allSettled(this.pending)
  }

  forFile(fileId: string): FileRequestRecord[] {
    return this.requests.filter((r) => r.fileId === fileId)
  }
}

/**
 * Lets part PUTs for which `allow(partNumber)` is true through and HOLDS every other part request
 * (never forwarded, never answered): the bytes never reach the server, exactly like a browser that
 * is closed mid-upload. Returns the held routes; closing the context discards them.
 */
export async function holdParts(
  context: BrowserContext,
  allow: (partNumber: number) => boolean
): Promise<Route[]> {
  const held: Route[] = []
  await context.route(PART_RE, async (route) => {
    const n = partNumberOf(route.request().url())

    if (n !== null && allow(n)) {
      await route.continue()
    } else {
      held.push(route)
    }
  })

  return held
}

function uniqueSorted(ns: number[]): number[] {
  return [...new Set(ns)].sort((a, b) => a - b)
}
