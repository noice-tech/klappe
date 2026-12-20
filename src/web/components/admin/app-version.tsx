/** The running version (package.json) and what changed since, at the bottom of Settings. */
import type { JSX } from 'preact'
import { version } from '../../../../package.json'
import { t } from '../../i18n'
import { credit, link } from '../ui'

const CHANGELOG_URL =
  'https://github.com/noice-tech/klappe/blob/main/CHANGELOG.md'

export function AppVersion(): JSX.Element {
  return (
    <p class={credit} data-testid="app-version">
      {t('settings.version', { version })}
      {' · '}
      <a href={CHANGELOG_URL} target="_blank" rel="noreferrer" class={link}>
        {t('settings.whatsNew')}
      </a>
    </p>
  )
}
