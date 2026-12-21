/** Account page: whether this person gets emails about new files. Saved at once. */
import { useQuery } from '@tanstack/preact-query'
import type { JSX } from 'preact'
import { useId, useState } from 'preact/hooks'
import { t } from '../i18n'
import { api } from '../lib/api-client'
import { errorCodeOf, errorText } from '../lib/errors'
import { queryClient } from '../queries/client'
import { notificationsQuery } from '../queries/notifications'
import { handleOwnerError } from '../state/session'
import { showToast } from '../state/toast'
import { FieldError } from './admin/new-folder-dialog'
import { CheckField } from './check-field'
import { Delayed } from './delayed'
import { Section } from './section'
import { credit } from './ui'

export function NotificationSetting(): JSX.Element {
  const id = useId()
  const { data, error: loadError } = useQuery(notificationsQuery())
  /** What was just chosen, while it is being saved. */
  const [saving, setSaving] = useState<boolean | null>(null)
  const [saveError, setSaveError] = useState<unknown>(null)
  const error = saveError ?? loadError

  const save = async (enabled: boolean) => {
    if (saving !== null) {
      return
    }

    setSaving(enabled)
    setSaveError(null)

    try {
      const saved = await api.setNotifications(enabled)
      const { queryKey } = notificationsQuery()
      await queryClient.cancelQueries({ queryKey })
      queryClient.setQueryData(queryKey, saved)
      void queryClient.invalidateQueries({ queryKey })
      showToast(t('toast.notificationsSaved'))
    } catch (e) {
      if (!handleOwnerError(e)) {
        setSaveError(e)
      }
    } finally {
      setSaving(null)
    }
  }

  return (
    <Section
      id={`${id}-title`}
      title={t('notifications.title')}
      desc={t('notifications.desc')}
    >
      {data ? (
        <div class="max-w-md">
          <CheckField
            name="notifications"
            label={t('notifications.label')}
            checked={(saving ?? data.enabled) && !data.unavailable}
            onChecked={(enabled) => void save(enabled)}
            disabled={data.unavailable !== null}
            testid="account-notifications"
          >
            {t(
              data.unavailable
                ? `notifications.unavailable.${data.unavailable}`
                : 'notifications.hint'
            )}
          </CheckField>
        </div>
      ) : (
        !error && (
          <Delayed>
            <p class={credit} data-testid="loading">
              {t('common.loading')}
            </p>
          </Delayed>
        )
      )}
      {error && <FieldError>{errorText(errorCodeOf(error))}</FieldError>}
    </Section>
  )
}
