/**
 * Interrupted multipart upload, resumed after a browser restart.
 *
 * Run 1 (persistent profile): the guest selects a 5-part file; only parts 1..K may reach the server,
 * every later part request is held in the browser (never sent), then the browser is closed.
 * Run 2 (same profile, relaunched): the needs-attention banner names the file; the guest reselects
 * it. From the recorded network traffic we assert that parts 1..K were NOT sent again, that init
 * answered `resumed: true` with doneParts = 1..K, that no part answer was "already_done" (nothing
 * was retransmitted), and that the stored file's SHA-256 equals the original.
 *
 * A second test does the same across two unrelated contexts ("any browser with the link").
 */
import type { BrowserContext } from '@playwright/test'
import { partCountFor, partSizeFor } from '../../src/shared/constants'
import type { KlappeApi } from './helpers/api'
import { uniqueName } from './helpers/env'
import { recordEvidence } from './helpers/evidence'
import type { FixtureFile } from './helpers/fixtures'
import { sha256Hex } from './helpers/hash'
import { holdParts, partNumberOf, UploadTraffic } from './helpers/net'
import { contextOptionsFor, expect, test } from './helpers/test'
import { chooseFiles, openShare, waitForUploads } from './helpers/ui'
import { pollUntil, range1 } from './helpers/util'

/** Run 1: upload until parts 1..k are stored server-side, holding every later part in the browser. */
interface FirstRun {
  traffic: UploadTraffic
  /** Part numbers whose PUT was held in the browser (never reached the server) when the context closed. */
  heldParts: () => number[]
}

async function interruptedFirstRun(
  context: BrowserContext,
  shareUrl: string,
  file: string,
  k: number
): Promise<FirstRun> {
  const traffic = UploadTraffic.attach(context)
  const held = await holdParts(context, (n) => n <= k)
  const page = context.pages()[0] ?? (await context.newPage())
  await openShare(page, shareUrl)
  await chooseFiles(page, [file])
  await pollUntil(
    async () => {
      await traffic.settle()

      return traffic.storedParts().length >= k ? true : undefined
    },
    { timeout: 120_000, message: `parts 1..${k} stored` }
  )
  await traffic.settle()
  // Give the engine a moment to issue (held) requests for the next parts, so the log shows them.
  await new Promise((r) => setTimeout(r, 1_000))

  return {
    traffic,
    heldParts: () =>
      [...new Set(held.map((r) => partNumberOf(r.request().url())!))].sort(
        (a, b) => a - b
      )
  }
}

/** Server truth after the interruption: one unfinished session with exactly parts 1..k done. */
async function expectUnfinished(
  guestApi: KlappeApi,
  code: string,
  f: FixtureFile,
  k: number
) {
  const view = await guestApi.share(code)
  expect(
    view.files.find((x) => x.path === f.uploadPath),
    'incomplete upload must not be listed as a file'
  ).toBeUndefined()
  expect(view.incompleteUploads).toHaveLength(1)
  const inc = view.incompleteUploads[0]!
  expect(inc.clientPath).toBe(f.uploadPath)
  expect(inc.size).toBe(f.size)
  expect(inc.doneParts).toBe(k)

  return inc
}

/** Run 2: reselect and finish; asserts no retransmission and the checksum. */
async function resumeAndVerify(
  context: BrowserContext,
  shareUrl: string,
  code: string,
  f: FixtureFile,
  absFile: string,
  k: number,
  guestApi: KlappeApi,
  firstRun: UploadTraffic
): Promise<Record<string, unknown>> {
  const partCount = partCountFor(f.size, partSizeFor(f.size))
  const traffic = UploadTraffic.attach(context)
  const page = context.pages()[0] ?? (await context.newPage())
  await openShare(page, shareUrl)

  // "N files didn't finish … select X again"
  const banner = page.getByTestId('attention-banner')
  await expect(banner).toBeVisible()
  await expect(
    banner.locator(
      `[data-testid="attention-item"][data-client-path="${f.uploadPath}"]`
    )
  ).toBeVisible()

  await chooseFiles(page, [absFile])
  const rows = await waitForUploads(page, [f.uploadPath])
  expect(rows.get(f.uploadPath)!.status).toBe('done')
  await traffic.settle()

  // init resumed the server session with parts 1..k already done
  const init = traffic.initResponses.find((r) => r.action === 'upload')
  expect(init, 'init answered upload').toBeDefined()

  if (init?.action !== 'upload') {
    throw new Error('unreachable')
  }

  expect(init.resumed).toBe(true)
  expect(init.upload.doneParts).toEqual(range1(k))
  expect(init.upload.partCount).toBe(partCount)

  // No retransmission: the parts completed in run 1 never left the browser again …
  const sent = traffic.sentParts()

  for (const n of range1(k)) {
    expect(sent, `part ${n} must not be re-sent`).not.toContain(n)
  }

  expect(sent).toEqual(range1(partCount).filter((n) => n > k))
  // … and the server never had to answer "already_done" for a part.
  expect(
    traffic.partResponses.filter((r) => r.result === 'already_done')
  ).toEqual([])
  expect(
    traffic.partResponses.every(
      (r) => r.httpStatus === 200 && r.result === 'stored'
    )
  ).toBe(true)
  // Run 1 stored exactly parts 1..k.
  expect(firstRun.storedParts()).toEqual(range1(k))

  // Checksum: server-recorded SHA-256 and the downloaded bytes equal the original.
  const view = await guestApi.share(code)
  expect(view.incompleteUploads).toEqual([])
  const dto = view.files.find((x) => x.path === f.uploadPath)
  expect(dto).toBeDefined()
  expect(dto!.size).toBe(f.size)
  expect(dto!.sha256).toBe(f.sha256)
  expect(dto!.crc32).toBe(f.crc32)
  const dl = await guestApi.download(dto!.downloadUrl)
  expect(dl.status).toBe(200)
  expect(sha256Hex(dl.body)).toBe(f.sha256)
  await expect(banner).toHaveCount(0)

  return {
    secondRun: {
      initResponse: {
        action: init.action,
        resumed: init.resumed,
        uploadId: init.upload.id,
        partSize: init.upload.partSize,
        partCount: init.upload.partCount,
        doneParts: init.upload.doneParts
      },
      partRequests: traffic.partRequests.map((r) => ({
        part: r.partNumber,
        uploadId: r.uploadId,
        at: new Date(r.at).toISOString()
      })),
      partResponses: traffic.partResponses.map((r) => ({
        part: r.partNumber,
        http: r.httpStatus,
        result: r.result
      })),
      sentPartNumbers: sent,
      alreadyDoneAnswers: traffic.partResponses.filter(
        (r) => r.result === 'already_done'
      ).length
    },
    final: {
      serverSha256: dto!.sha256,
      serverCrc32: dto!.crc32,
      downloadedSha256: sha256Hex(dl.body),
      originalSha256: f.sha256,
      size: f.size
    }
  }
}

function firstRunEvidence(run: FirstRun): Record<string, unknown> {
  return {
    partRequests: run.traffic.partRequests.map((r) => ({
      part: r.partNumber,
      uploadId: r.uploadId,
      at: new Date(r.at).toISOString()
    })),
    partResponses: run.traffic.partResponses.map((r) => ({
      part: r.partNumber,
      http: r.httpStatus,
      result: r.result
    })),
    storedPartNumbers: run.traffic.storedParts(),
    heldNeverSentPartNumbers: run.heldParts()
  }
}

test.describe('interrupted multipart upload', () => {
  test('resumes after a browser restart without re-sending completed parts', async ({
    playwright,
    browserName,
    base,
    clientIp,
    owner,
    guestApi,
    fx
  }, testInfo) => {
    test.setTimeout(300_000)
    const f = fx.one('resume')
    expect(partCountFor(f.size, partSizeFor(f.size))).toBeGreaterThanOrEqual(4)
    const K = 2

    const folder = await owner.createFolder({
      name: uniqueName('E2E resume restart'),
      expiry: { kind: 'days', days: 7 }
    })

    const shareUrl = new URL(folder.sharePath, base).toString()
    const profile = testInfo.outputPath('browser-profile') // persists across the two launches

    const launch = () =>
      playwright[browserName].launchPersistentContext(profile, {
        ...contextOptionsFor(base, clientIp),
        headless: testInfo.project.use.headless ?? true
      })

    // Run 1, then "quit the browser".
    const first = await launch()
    let run1: FirstRun

    try {
      run1 = await interruptedFirstRun(first, shareUrl, fx.abs(f), K)
    } finally {
      await first.close()
    }

    const firstRun = run1.traffic
    const run1Evidence = firstRunEvidence(run1)
    expect(firstRun.sentParts().filter((n) => n <= K)).toEqual(range1(K))
    const inc = await expectUnfinished(guestApi, folder.code, f, K)

    // Run 2: relaunch the same profile and reselect the file.
    const second = await launch()
    let run2: Record<string, unknown>

    try {
      run2 = await resumeAndVerify(
        second,
        shareUrl,
        folder.code,
        f,
        fx.abs(f),
        K,
        guestApi,
        firstRun
      )
    } finally {
      await second.close()
    }

    await recordEvidence(testInfo, 'scenario2-upload-resume-browser-restart', {
      fixtures: `small: ${f.uploadPath}, ${f.size} B, ${partCountFor(f.size, partSizeFor(f.size))} parts of ${partSizeFor(f.size)} B`,
      interruption: `run 1 in a persistent context (profile dir ${profile}); PUTs for parts > ${K} were held in the browser via context.route (never forwarded), then the whole browser context was CLOSED`,
      reopen:
        'run 2 = launchPersistentContext on the same profile (a new browser process), share page opened, file reselected via input-files',
      run1: run1Evidence,
      serverAfterRun1: {
        incompleteUploadId: inc.id,
        doneParts: inc.doneParts,
        size: inc.size
      },
      ...run2,
      result:
        'all assertions passed: parts 1..K never re-sent, no already_done answers, sha256 equal'
    })
  })

  test('any other browser with the link can finish it (clean context, no local cache)', async ({
    newContext,
    owner,
    base,
    guestApi,
    fx
  }, testInfo) => {
    test.setTimeout(300_000)
    const f = fx.one('resume')
    const K = 3

    const folder = await owner.createFolder({
      name: uniqueName('E2E resume elsewhere'),
      expiry: { kind: 'days', days: 7 }
    })

    const shareUrl = new URL(folder.sharePath, base).toString()

    const a = await newContext()
    const run1 = await interruptedFirstRun(a, shareUrl, fx.abs(f), K)
    await a.close()
    const run1Evidence = firstRunEvidence(run1)
    const inc = await expectUnfinished(guestApi, folder.code, f, K)
    expect(inc.byOwner).toBe(false)

    const b = await newContext()

    const run2 = await resumeAndVerify(
      b,
      shareUrl,
      folder.code,
      f,
      fx.abs(f),
      K,
      guestApi,
      run1.traffic
    )

    await recordEvidence(
      testInfo,
      'scenario2b-upload-resume-other-clean-context',
      {
        fixtures: `small: ${f.uploadPath}, ${f.size} B`,
        interruption: `context A: parts > ${K} held in the browser, context A CLOSED; context B is a brand-new clean context (no cookies, no IndexedDB)`,
        run1: run1Evidence,
        serverAfterRun1: {
          incompleteUploadId: inc.id,
          doneParts: inc.doneParts
        },
        ...run2,
        result: 'all assertions passed'
      }
    )
  })
})
