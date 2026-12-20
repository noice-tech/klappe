/** Settings: the optional features, with what each needs or why it cannot be used here. */
import type { JSX } from 'preact'
import { useId } from 'preact/hooks'
import type { FeatureDto } from '../../../shared/api'
import type { FeatureId } from '../../../shared/features'
import { t } from '../../i18n'
import { Badge } from '../badge'
import { Checkbox } from '../checkbox'
import { field } from '../ui'

export type FeatureEdits = Partial<Record<FeatureId, boolean>>

export function FeatureSwitches({
  features,
  edits,
  onEdit
}: {
  features: FeatureDto[]
  edits: FeatureEdits
  onEdit: (id: FeatureId, enabled: boolean) => void
}): JSX.Element {
  const id = useId()

  return (
    <>
      {features.map((f) => {
        const reason = f.unavailableReason

        return (
          <div
            key={f.id}
            class="flex max-w-md gap-3"
            data-testid={`feature-${f.id}`}
          >
            <div class="flex h-lh items-center text-base/6 sm:text-sm/6">
              <Checkbox
                id={`${id}-${f.id}`}
                name={f.id}
                checked={!reason && (edits[f.id] ?? f.enabled)}
                disabled={reason !== null}
                onChecked={(checked) => onEdit(f.id, checked)}
                aria-describedby={`${id}-${f.id}-hint`}
              />
            </div>
            <div class="flex min-w-0 flex-col gap-1">
              <div class="flex flex-wrap items-center gap-x-2">
                <label for={`${id}-${f.id}`} class={field.label}>
                  {t(`feature.${f.id}`)}
                </label>
                {reason && <Badge>{t('settings.featureUnavailable')}</Badge>}
              </div>
              <div id={`${id}-${f.id}-hint`} class={field.hint}>
                <p>{t(`featureHint.${f.id}`)}</p>
                {reason && <p>{t(`featureUnavailable.${reason}`)}</p>}
                {f.requires.includes('workersPaid') && (
                  <p>{t('settings.featureWorkersPaid')}</p>
                )}
              </div>
            </div>
          </div>
        )
      })}
    </>
  )
}
