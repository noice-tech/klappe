/**
 * Confirmation. Delete: title names the object (curly quotes), body states the
 * consequence, Cancel (ghost, `confirm-cancel`) + Delete (filled red, `confirm-ok`). Non-destructive
 * confirmations (New link) pass `danger={false}` for a primary confirm. The request's error is
 * shown inline and the dialog stays open.
 */
import type { JSX } from 'preact'
import { useState } from 'preact/hooks'
import type { AnyErrorCode } from '../../shared/api'
import { t } from '../i18n'
import { errorText } from '../lib/errors'
import { ApiClientError } from '../lib/api-client'
import { Dialog } from './dialog'
import { Icon } from './icon'
import { btn, field } from './ui'

export interface ConfirmDialogProps {
  title: string
  body: string
  confirmLabel: string
  danger?: boolean
  /** May throw; the error is shown and the dialog stays open. Resolve to close. */
  onConfirm: () => Promise<void> | void
  onCancel: () => void
  /** Focus target after closing when the opener is gone (see Dialog). */
  fallbackFocus?: () => HTMLElement | null | undefined
}

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  danger = true,
  onConfirm,
  onCancel,
  fallbackFocus
}: ConfirmDialogProps): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<AnyErrorCode | null>(null)

  const confirm = async () => {
    setBusy(true)
    setError(null)

    try {
      await onConfirm()
    } catch (e) {
      setError(e instanceof ApiClientError ? e.code : 'UNKNOWN')
      setBusy(false)
    }
  }

  return (
    <Dialog
      title={title}
      description={body}
      onClose={onCancel}
      dismissible={!busy}
      size="sm"
      role="alertdialog"
      closeOnBackdrop
      fallbackFocus={fallbackFocus}
      actions={
        <>
          <button
            type="button"
            class={btn.ghost}
            onClick={onCancel}
            disabled={busy}
            data-testid="confirm-cancel"
            data-autofocus
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            class={danger ? btn.danger : btn.primary}
            onClick={confirm}
            disabled={busy}
            data-testid="confirm-ok"
            aria-busy={busy}
          >
            {busy ? t('common.working') : confirmLabel}
          </button>
        </>
      }
    >
      {error && (
        <p class={field.error} role="alert">
          <Icon name="exclamation-triangle" class="fill-danger" />
          {errorText(error)}
        </p>
      )}
    </Dialog>
  )
}
