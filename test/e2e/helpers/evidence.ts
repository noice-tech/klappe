/**
 * Evidence capture for the end-to-end scenarios. Every call attaches the JSON to the Playwright
 * report; when `KLAPPE_E2E_EVIDENCE_DIR` is set it is also written to
 * `<dir>/<project>/<name>.json` (small, text only) so a test run can be archived.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { TestInfo } from '@playwright/test'

export async function recordEvidence(
  testInfo: TestInfo,
  name: string,
  data: Record<string, unknown>
): Promise<void> {
  const payload = {
    scenario: name,
    test: testInfo.titlePath.slice(1).join(' › '),
    project: testInfo.project.name,
    recordedAt: new Date().toISOString(),
    ...data
  }

  const text = JSON.stringify(payload, null, 2) + '\n'
  await testInfo.attach(`evidence-${name}.json`, {
    body: text,
    contentType: 'application/json'
  })
  const dir = process.env.KLAPPE_E2E_EVIDENCE_DIR

  if (!dir) {
    return
  }

  const out = path.join(dir, testInfo.project.name)
  mkdirSync(out, { recursive: true })
  writeFileSync(path.join(out, `${name}.json`), text)
}
