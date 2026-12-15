/**
 * Duplicates: same path + same size + same SHA-256 → skipped ("already there");
 * different content at the same path → stored as "name (2).ext" with a "renamed" marker; never
 * overwritten.
 */
import { uniqueName } from './helpers/env'
import { recordEvidence } from './helpers/evidence'
import { expect, test } from './helpers/test'
import { chooseFiles, fileRow, openShare, waitForUploads } from './helpers/ui'

test.describe('duplicates', () => {
  test('identical reupload is skipped; different content is renamed (2), (3); nothing is overwritten', async ({
    guestPage,
    owner,
    guestApi,
    base,
    fx
  }, testInfo) => {
    test.setTimeout(180_000)
    const v1 = fx.one('dup1')
    const v2 = fx.one('dup2')
    const v3 = fx.one('dup3')
    expect(v1.size).toBe(v2.size) // same size, different bytes → needs the content hash
    expect(v1.sha256).not.toBe(v2.sha256)
    expect(v3.size).not.toBe(v1.size)

    const folder = await owner.createFolder({
      name: uniqueName('E2E duplicates'),
      expiry: { kind: 'days', days: 7 }
    })

    const shareUrl = new URL(folder.sharePath, base).toString()
    const page = guestPage

    // First upload of clip.mov.
    await openShare(page, shareUrl)
    await chooseFiles(page, [fx.abs(v1)])
    let rows = await waitForUploads(page, ['clip.mov'])
    expect(rows.get('clip.mov')!.status).toBe('done')
    expect(rows.get('clip.mov')!.renamed).toBe(false)

    // The same file again (fresh page = fresh engine) → skipped, nothing new stored.
    await openShare(page, shareUrl)
    await chooseFiles(page, [fx.abs(v1)])
    rows = await waitForUploads(page, ['clip.mov'])
    expect(rows.get('clip.mov')!.status).toBe('skipped')
    const secondUploadRow = rows.get('clip.mov')
    let view = await guestApi.share(folder.code)
    expect(view.files.map((f) => f.path)).toEqual(['clip.mov'])

    // Different content, same name and size → "clip (2).mov" with the renamed marker.
    await openShare(page, shareUrl)
    await chooseFiles(page, [fx.abs(v2)])
    rows = await waitForUploads(page, ['clip.mov'])
    expect(rows.get('clip.mov')!.status).toBe('done')
    expect(rows.get('clip.mov')!.renamed).toBe(true)
    await expect(
      page
        .locator('[data-testid="upload-row"][data-client-path="clip.mov"]')
        .getByTestId('upload-renamed')
    ).toBeVisible()

    // Different size → "clip (3).mov".
    await openShare(page, shareUrl)
    await chooseFiles(page, [fx.abs(v3)])
    rows = await waitForUploads(page, ['clip.mov'])
    expect(rows.get('clip.mov')!.renamed).toBe(true)

    view = await guestApi.share(folder.code)
    const byPath = new Map(view.files.map((f) => [f.path, f]))
    expect([...byPath.keys()].sort()).toEqual([
      'clip (2).mov',
      'clip (3).mov',
      'clip.mov'
    ])
    expect(byPath.get('clip.mov')!.sha256).toBe(v1.sha256) // original never overwritten
    expect(byPath.get('clip.mov')!.renamedFrom).toBeNull()
    expect(byPath.get('clip (2).mov')!.sha256).toBe(v2.sha256)
    expect(byPath.get('clip (2).mov')!.renamedFrom).toBe('clip.mov')
    expect(byPath.get('clip (3).mov')!.sha256).toBe(v3.sha256)
    expect(byPath.get('clip (3).mov')!.renamedFrom).toBe('clip.mov')

    await page.reload()

    for (const p of ['clip.mov', 'clip (2).mov', 'clip (3).mov']) {
      await expect(fileRow(page.getByTestId('file-tree'), p)).toBeVisible()
    }

    await recordEvidence(testInfo, 'scenario4-duplicates', {
      fixtures:
        'small: dup-v1/v2 (same name+size, different bytes), dup-v3 (different size)',
      steps: [
        { upload: 'v1 as clip.mov', sha256: v1.sha256, uiStatus: 'done' },
        {
          upload: 'v1 again',
          uiRow: secondUploadRow,
          expected: 'skipped, nothing stored'
        },
        {
          upload: 'v2 (same size, other bytes)',
          sha256: v2.sha256,
          uiStatus: 'done + renamed marker'
        },
        {
          upload: 'v3 (other size)',
          sha256: v3.sha256,
          uiStatus: 'done + renamed'
        }
      ],
      serverFiles: view.files.map((f) => ({
        path: f.path,
        size: f.size,
        sha256: f.sha256,
        renamedFrom: f.renamedFrom
      })),
      result:
        'all assertions passed: identical skipped, different content stored as (2)/(3), original sha256 unchanged'
    })
  })

  test('reselecting an already uploaded folder skips every file', async ({
    guestPage,
    owner,
    guestApi,
    base,
    fx
  }) => {
    test.setTimeout(240_000)

    const folder = await owner.createFolder({
      name: uniqueName('E2E reselect'),
      expiry: { kind: 'days', days: 7 }
    })

    const shareUrl = new URL(folder.sharePath, base).toString()
    const files = fx.files('camera')

    await openShare(guestPage, shareUrl)
    await guestPage
      .getByTestId('input-folder')
      .setInputFiles(fx.setDir('camera'))
    await waitForUploads(
      guestPage,
      files.map((f) => f.uploadPath)
    )

    await openShare(guestPage, shareUrl)
    await guestPage
      .getByTestId('input-folder')
      .setInputFiles(fx.setDir('camera'))

    const rows = await waitForUploads(
      guestPage,
      files.map((f) => f.uploadPath)
    )

    for (const f of files) {
      expect(rows.get(f.uploadPath)!.status, f.uploadPath).toBe('skipped')
    }

    const view = await guestApi.share(folder.code)
    expect(view.files).toHaveLength(files.length)
    expect(view.files.some((f) => f.renamedFrom !== null)).toBe(false)
  })
})
