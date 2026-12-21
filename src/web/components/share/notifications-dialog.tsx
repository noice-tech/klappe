/** Emails about new files in one folder: as set for the account, or always or never for this folder. */
import { useQuery } from '@tanstack/preact-query'
import type { JSX } from 'preact'
import { useId, useState } from 'preact/hooks'
import { t } from '../../i18n'
import { api } from '../../lib/api-client'
import { errorCodeOf, errorText } from '../../lib/errors'
import { queryClient } from '../../queries/client'
import { folderNotificationsQuery } from '../../queries/notifications'
import { handleOwnerError } from '../../state/session'
import { showToast } from '../../state/toast'
import { FieldError } from '../admin/new-folder-dialog'
import { Dialog } from '../dialog'
import { Select } from '../select'
import { btn, credit, field } from '../ui'

type Choice = 'account' | 'on' | 'off'

const toChoice = (folder: boolean | null): Choice =>
  folder === null ? 'account' : folder ? 'on' : 'off'

export function NotificationsDialog({
  code,
  onClose
}: {
  code: string
  onClose: () => void
}): JSX.Element {
  const id = useId()

  const { data, error: loadError } = useQuery({
    ...folderNotificationsQuery(code),
    refetchOnMount: 'always'
  })

  const [edited, setEdited] = useState<Choice | null>(null)
  const [busy, setBusy] = useState(false)
  const [saveError, setSaveError] = useState<unknown>(null)
  const error = saveError ?? loadError

  const submit = async (e: Event) => {
    e.preventDefault()

    if (edited === null) {
      return onClose()
    }

    setBusy(true)
    setSaveError(null)

    try {
      queryClient.setQueryData(
        folderNotificationsQuery(code).queryKey,
        await api.setFolderNotifications(
          code,
          edited === 'account' ? null : edited === 'on'
        )
      )
      showToast(t('toast.notificationsSaved'))
      onClose()
    } catch (err) {
      if (!handleOwnerError(err)) {
        setSaveError(err)
        setBusy(false)
      }
    }
  }

  return (
    <Dialog
      title={t('notifications.folderTitle')}
      onClose={onClose}
      dismissible={!busy}
      testid="notifications-dialog"
      actions={
        <>
          <button
            type="button"
            class={btn.ghost}
            onClick={onClose}
            disabled={busy}
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            form={`${id}-form`}
            class={btn.primary}
            disabled={busy || !data || data.unavailable !== null}
            aria-busy={busy}
            data-testid="notifications-save"
          >
            {busy ? t('common.saving') : t('common.save')}
          </button>
        </>
      }
    >
      <form
        id={`${id}-form`}
        class="flex flex-col gap-4"
        onSubmit={submit}
        noValidate
      >
        <div class={field.group}>
          <label class={field.label} for={`${id}-choice`}>
            {t('notifications.folderLabel')}
          </label>
          <Select
            id={`${id}-choice`}
            name="notifications"
            value={edited ?? toChoice(data?.folder ?? null)}
            onValue={(value) => setEdited(value as Choice)}
            disabled={busy || !data || data.unavailable !== null}
            testid="notifications-choice"
          >
            <option value="account">
              {t(
                data?.enabled === false
                  ? 'notifications.asAccountOff'
                  : 'notifications.asAccountOn'
              )}
            </option>
            <option value="on">{t('notifications.on')}</option>
            <option value="off">{t('notifications.off')}</option>
          </Select>
        </div>
        <p class={credit} data-testid="notifications-note">
          {t(
            data?.unavailable
              ? `notifications.unavailable.${data.unavailable}`
              : 'notifications.desc'
          )}
        </p>
        {error && <FieldError>{errorText(errorCodeOf(error))}</FieldError>}
      </form>
    </Dialog>
  )
}
