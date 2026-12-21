/**
 * UI helpers that drive Klappe through its real screens, using only their data-testids.
 */
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import path from 'node:path'
import {
  expect,
  type Download,
  type Locator,
  type Page
} from '@playwright/test'
import { parseSharePath } from '../../../src/shared/slug'
import { cssString, FatalPollError, pollUntil } from './util'

/** data-status of an upload row (src/web/upload FileUploadStatus). */
type FileUploadStatus =
  | 'queued'
  | 'uploading'
  | 'paused'
  | 'done'
  | 'skipped'
  | 'error'

/** On the sign-in page: submits the owner password, which is one click away when email is set up. */
export async function submitOwnerPassword(
  page: Page,
  password: string
): Promise<void> {
  const recover = page.getByTestId('login-recover')
  const input = page.getByTestId('login-password')
  await expect(recover.or(input)).toBeVisible()

  if (await recover.isVisible()) {
    await recover.click()
  }

  await expect(input).toBeFocused()
  await input.fill(password)
  await page.getByTestId('login-submit').click()
}

/** Logs in through /admin/login with the owner password and waits for the dashboard. */
export async function loginViaUi(page: Page, password: string): Promise<void> {
  await page.goto('/admin/login')
  await submitOwnerPassword(page, password)
  await page.waitForURL((url) => url.pathname === '/admin')
  await expect(page.getByTestId('new-folder-button')).toBeVisible()
}

export type UiExpiry =
  | '7'
  | '30'
  | '90'
  | 'never'
  | { /** YYYY-MM-DD */ custom: string }

export interface CreatedFolder {
  name: string
  shareUrl: string
  sharePath: string
  code: string
}

/**
 * Creates a folder that anyone with the link can open through the dashboard's "New folder" dialog (the
 * page must be an owner page).
 * Asserts that the result shows the full link with the Copy button focused.
 */
export async function createFolderViaUi(
  page: Page,
  name: string,
  expiry: UiExpiry = '30'
): Promise<CreatedFolder> {
  const current = page.url()

  if (!current.startsWith('http') || new URL(current).pathname !== '/admin') {
    await page.goto('/admin')
  }

  await page.getByTestId('new-folder-button').click()
  await page.getByTestId('new-folder-name').fill(name)
  const expirySelect = page.getByTestId('new-folder-expiry')

  if (typeof expiry === 'string') {
    await expirySelect.selectOption(expiry)
  } else {
    await expirySelect.selectOption('custom')
    await page.getByTestId('new-folder-date').fill(expiry.custom)
  }

  await page.getByTestId('anyone-with-link').check()
  await page.getByTestId('new-folder-submit').click()
  const linkInput = page.getByTestId('share-link-input')
  await expect(linkInput).toBeVisible()
  await expect(page.getByTestId('copy-link-button')).toBeFocused()
  const shareUrl = await linkInput.inputValue()
  const url = new URL(shareUrl)
  const parsed = parseSharePath(url.pathname)

  if (!parsed) {
    throw new Error(`share-link-input does not hold a share link: ${shareUrl}`)
  }

  return { name, shareUrl, sharePath: url.pathname, code: parsed.code }
}

/** Opens a share link and waits until the folder page rendered. */
export async function openShare(
  page: Page,
  shareUrlOrPath: string
): Promise<void> {
  await page.goto(shareUrlOrPath)
  await expect(page.getByTestId('folder-title')).toBeVisible()
}

/** Selects a directory through `<input webkitdirectory>` (relative paths keep the top folder). */
export async function chooseFolder(page: Page, dir: string): Promise<void> {
  await page.getByTestId('input-folder').setInputFiles(dir)
}

/** Selects files through `<input type=file multiple>`. */
export async function chooseFiles(page: Page, files: string[]): Promise<void> {
  await page.getByTestId('input-files').setInputFiles(files)
}

export interface UploadRowState {
  clientPath: string
  status: FileUploadStatus | string
  renamed: boolean
}

export async function uploadRows(page: Page): Promise<UploadRowState[]> {
  return page.getByTestId('upload-row').evaluateAll((els) =>
    els.map((el) => ({
      clientPath: el.getAttribute('data-client-path') ?? '',
      status: el.getAttribute('data-status') ?? '',
      renamed: el.querySelector('[data-testid="upload-renamed"]') !== null
    }))
  )
}

const FINAL_OK: readonly string[] = ['done', 'skipped']
const FINAL_BAD: readonly string[] = ['error']

/**
 * Waits until the progress panel shows `paths` (client paths) and every one of them is final
 * (done/skipped). An "error"/"cancelled" row fails at once.
 */
export async function waitForUploads(
  page: Page,
  paths: readonly string[],
  timeout = 180_000
): Promise<Map<string, UploadRowState>> {
  const want = new Set(paths)

  return pollUntil(
    async () => {
      const rows = await uploadRows(page)

      const byPath = new Map(
        rows
          .filter((r) => want.has(r.clientPath))
          .map((r) => [r.clientPath, r] as const)
      )

      const bad = [...byPath.values()].filter((r) =>
        FINAL_BAD.includes(r.status)
      )

      if (bad.length) {
        throw new FatalPollError(`upload rows failed: ${JSON.stringify(bad)}`)
      }

      if (byPath.size < want.size) {
        return undefined
      }

      return [...byPath.values()].every((r) => FINAL_OK.includes(r.status))
        ? byPath
        : undefined
    },
    { timeout, interval: 500, message: `${want.size} upload rows to finish` }
  )
}

/** Locator for the file row with this exact path inside `scope`. */
export function fileRow(scope: Page | Locator, filePath: string): Locator {
  return scope.locator(
    `[data-testid="file-row"][data-path=${cssString(filePath)}]`
  )
}

/** Paths of every file row inside `scope` (e.g. the file tree). */
export async function fileRowPaths(scope: Locator): Promise<string[]> {
  return scope
    .locator('[data-testid="file-row"]')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-path') ?? ''))
}

/**
 * Expands every collapsed folder in the tree, so all file rows are rendered.
 */
export async function expandFileTree(page: Page): Promise<void> {
  const tree = page.getByTestId('file-tree')

  for (let round = 0; round < 64; round++) {
    const clicked = await tree.evaluate((root) => {
      const toggles = Array.from(
        root.querySelectorAll<HTMLElement>(
          '[data-testid="folder-toggle"][aria-expanded="false"]'
        )
      )

      for (const el of toggles) {
        el.click()
      }

      return toggles.length
    })

    if (clicked === 0) {
      return
    }
  }
}

/** Locator for the row of a folder in the tree (with everything in it). */
export const dirRow = (page: Page, dirPath: string): Locator =>
  page.locator(`[data-testid="tree-folder"][data-path=${cssString(dirPath)}]`)

/** Chooses an entry in the menu of a folder in the tree. */
export async function dirMenu(
  page: Page,
  dirPath: string,
  item: 'dir-rename' | 'dir-move' | 'folder-delete'
): Promise<void> {
  await dirRow(page, dirPath).getByTestId('dir-menu').first().click()
  await page.getByTestId(item).click()
}

/** Waits until the file tree lists exactly `expected` (after expanding folders). */
export async function expectFileTree(
  page: Page,
  expected: readonly string[],
  timeout = 30_000
): Promise<void> {
  const want = [...expected].sort()
  await expect
    .poll(
      async () => {
        await expandFileTree(page)

        return (await fileRowPaths(page.getByTestId('file-tree'))).sort()
      },
      { timeout }
    )
    .toEqual(want)
}

/** Clicks a download link and saves the browser download; returns path + sha256. */
export async function saveDownload(
  page: Page,
  trigger: Locator,
  dir: string
): Promise<{ file: string; sha256: string; download: Download }> {
  const pending = page.waitForEvent('download')
  await trigger.click()
  const download = await pending
  const file = path.join(dir, download.suggestedFilename())
  await download.saveAs(file)
  const failure = await download.failure()

  if (failure) {
    throw new Error(`download failed: ${failure}`)
  }

  const hash = createHash('sha256')

  for await (const chunk of createReadStream(file)) {
    hash.update(chunk as Buffer)
  }

  return { file, sha256: hash.digest('hex'), download }
}

/**
 * ZIP mode: clicks `trigger` ("Download all" or a folder ↓) and collects the archive download(s).
 * One archive starts by itself; several are offered as `zip-archive-link`s that are clicked one by one.
 * Returns the downloads in archive order.
 */
export async function collectZipDownloads(
  page: Page,
  trigger: Locator,
  timeout = 60_000
): Promise<Download[]> {
  const downloads: Download[] = []
  const onDownload = (d: Download) => downloads.push(d)
  page.on('download', onDownload)

  try {
    await trigger.click()
    const links = page.getByTestId('zip-archive-link')
    await pollUntil(
      async () =>
        downloads.length > 0 || (await links.count()) > 0 ? true : undefined,
      {
        timeout,
        message: 'a ZIP download or archive links'
      }
    )

    if (downloads.length === 0) {
      await pollUntil(async () => (downloads.length > 0 ? true : undefined), {
        timeout: 2_000,
        message: 'auto-started ZIP'
      }).catch(() => undefined)
    }

    if (downloads.length === 0) {
      const n = await links.count()

      for (let i = 0; i < n; i++) {
        const before = downloads.length
        await links.nth(i).click()
        await pollUntil(
          async () => (downloads.length > before ? true : undefined),
          { timeout, message: `archive ${i + 1} download` }
        )
      }
    }

    return downloads
  } finally {
    page.off('download', onDownload)
  }
}
