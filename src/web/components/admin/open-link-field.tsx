/** The switch "Anyone with the link" of one folder. It does nothing while the feature is off in Settings. */
import { useQuery } from '@tanstack/preact-query'
import type { JSX } from 'preact'
import type { SettingsDto } from '../../../shared/api'
import { t } from '../../i18n'
import { settingsQuery } from '../../queries/settings'
import { CheckField } from '../check-field'

/** Whether folders may be open at all. Settings that are not loaded yet count as on, the default. */
export const openLinksOn = (settings: SettingsDto | undefined): boolean =>
  settings?.features.find((f) => f.id === 'anyoneWithLink')?.enabled !== false

export function OpenLinkField({
  checked,
  onChecked,
  disabled
}: {
  checked: boolean
  onChecked: (checked: boolean) => void
  disabled?: boolean
}): JSX.Element {
  const { data: settings } = useQuery(settingsQuery())

  const off = !openLinksOn(settings)

  return (
    <CheckField
      name="anyone-with-link"
      label={t('sharing.anyone')}
      checked={checked && !off}
      onChecked={onChecked}
      disabled={disabled || off}
      testid="anyone-with-link"
    >
      {t(off ? 'sharing.anyoneOff' : 'sharing.anyoneHint')}
    </CheckField>
  )
}
