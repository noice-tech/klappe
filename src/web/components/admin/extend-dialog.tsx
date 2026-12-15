/** Dashboard dialog to change a folder's expiry — the only way to revive an expired folder. */
import type { JSX } from 'preact'
import { useId, useState } from 'preact/hooks'
import type { FolderSummaryDto } from '../../../shared/api'
import { t } from '../../i18n'
import { api } from '../../lib/api-client'
import { errorCodeOf, errorText } from '../../lib/errors'
import { handleOwnerError } from '../../state/session'
import { Dialog } from '../dialog'
import {
  ExpiryFields,
  expiryFromDefaultDays,
  toExpiryInput,
  type ExpiryValue
} from '../expiry-fields'
import { btn } from '../ui'

export interface ExtendDialogProps {
  folder: FolderSummaryDto
  defaultExpiryDays: number | null
  onSaved: (folder: FolderSummaryDto) => void
  onClose: () => void
}

export function ExtendDialog({
  folder,
  defaultExpiryDays,
  onSaved,
  onClose
}: ExtendDialogProps): JSX.Element {
  const [value, setValue] = useState<ExpiryValue>(() =>
    expiryFromDefaultDays(defaultExpiryDays ?? 30)
  )

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const formId = `${useId()}-form`

  const submit = async (e: Event) => {
    e.preventDefault()
    const ex = toExpiryInput(value)

    if ('error' in ex) {
      setError(t(ex.error))

      return
    }

    setBusy(true)
    setError(null)

    try {
      onSaved(await api.updateFolder(folder.id, { expiry: ex.input }))
    } catch (err) {
      if (handleOwnerError(err)) {
        return
      }

      setError(errorText(errorCodeOf(err)))
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={t('dashboard.extendTitle', { name: folder.name })}
      description={
        folder.expired ? t('dashboard.extendExpiredBody') : undefined
      }
      onClose={onClose}
      dismissible={!busy}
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
            form={formId}
            class={btn.primary}
            disabled={busy}
            aria-busy={busy}
            data-testid="extend-submit"
          >
            {busy ? t('common.saving') : t('common.save')}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate>
        <ExpiryFields
          value={value}
          onChange={(v) => {
            setValue(v)

            if (error) {
              setError(null)
            }
          }}
          selectTestId="extend-expiry"
          dateTestId="extend-date"
          error={error}
          disabled={busy}
          label={t('dashboard.extendLabel')}
        />
      </form>
    </Dialog>
  )
}
