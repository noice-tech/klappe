/** The feature tables in the docs say what src/shared/features.ts says. */
import { expect, it } from 'vitest'
import readme from '../../README.md?raw'
import setupDe from '../../docs/SETUP.de.md?raw'
import setup from '../../docs/SETUP.md?raw'
import {
  FEATURE_IDS,
  FEATURE_REQUIREMENTS,
  FEATURES,
  type FeatureRequirement
} from '../../src/shared/features'
import { scripts } from '../../package.json'
import viteConfig from '../../vite.config.ts?raw'
import wrangler from '../../wrangler.jsonc?raw'
import { de } from '../../src/web/i18n/de'
import { NOTIFICATIONS_CRON } from '../../src/worker/lib/notifications'
import { en } from '../../src/web/i18n/en'

const NEEDS_EN = {
  workersPaid: FEATURE_REQUIREMENTS.workersPaid.label,
  emailBinding: FEATURE_REQUIREMENTS.emailBinding.label
} satisfies Record<FeatureRequirement, string>

const NEEDS_DE: Record<FeatureRequirement, string> = {
  workersPaid: 'Tarif Workers Paid',
  emailBinding: 'E-Mail-Versand über eine eigene Domain'
}

function tableRows(markdown: string): string[][] {
  const [, rest = ''] = markdown.split(/<!-- features:.*-->\s*/)

  return rest
    .split('\n\n')[0]!
    .split('\n')
    .slice(2)
    .map((line) =>
      line
        .split('|')
        .slice(1, -1)
        .map((cell) => cell.trim())
    )
}

it.each([
  ['README.md', readme, en, NEEDS_EN, 'On', 'Off'],
  ['docs/SETUP.md', setup, en, NEEDS_EN, 'On', 'Off'],
  ['docs/SETUP.de.md', setupDe, de, NEEDS_DE, 'An', 'Aus']
])(
  '%s lists every feature with its requirements',
  (_, text, dict, needs, on, off) => {
    expect(tableRows(text)).toEqual(
      FEATURE_IDS.map((id) => [
        dict[`feature.${id}`],
        FEATURES[id].requires.map((r) => needs[r]).join(', '),
        FEATURES[id].default ? on : off
      ])
    )
  }
)

it('deploys the directory that is built, whatever the Worker is called', () => {
  const [, name] = /viteEnvironment: { name: '(\w+)' }/.exec(viteConfig)!

  const configs = [...scripts.deploy.matchAll(/dist\/(\w+)\/wrangler\.json/g)]
  expect(configs.map((m) => m[1])).toEqual([name, name])
  expect(scripts.deploy).toMatch(/^wrangler deploy --dry-run /)
})

it('runs the cron that sends notifications', () => {
  expect(wrangler).toContain(JSON.stringify(NOTIFICATIONS_CRON))
})
