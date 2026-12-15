/**
 * New folder dialog: name + expiry (+ link style). After creation the same dialog
 * shows "Link ready": the read-only link, the full URL printed below it, and Copy link as the
 * focused primary, so the owner can paste it into an email at once.
 */
import type { JSX } from 'preact'
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { FolderSummaryDto } from '../../../shared/api'
import { t } from '../../i18n'
import { api } from '../../lib/api-client'
import { errorCodeOf, errorText } from '../../lib/errors'
import { formatDate, shareUrl } from '../../lib/format'
import { handleOwnerError } from '../../state/session'
import { Checkbox } from '../checkbox'
import { CopyButton } from '../copy-button'
import { Dialog } from '../dialog'
import {
  ExpiryFields,
  expiryFromDefaultDays,
  toExpiryInput,
  type ExpiryValue
} from '../expiry-fields'
import { Icon } from '../icon'
import { Link } from '../link'
import { btn, credit, field, monoData } from '../ui'

export interface NewFolderDialogProps {
  defaultExpiryDays: number | null
  onCreated: (folder: FolderSummaryDto) => void
  onClose: () => void
}

export function FieldError({
  id,
  children
}: {
  id?: string
  children: string
}): JSX.Element {
  return (
    <p id={id} class={field.error} role="alert">
      <Icon name="exclamation-triangle" class="fill-danger" />
      <span>{children}</span>
    </p>
  )
}

function LinkBlock({ folder }: { folder: FolderSummaryDto }): JSX.Element {
  const url = shareUrl(folder.sharePath)
  const id = useId()

  return (
    <div class={field.group}>
      <label class={field.label} for={id}>
        {t('newFolder.linkLabel')}
      </label>
      <input
        id={id}
        name="share-link"
        type="text"
        readOnly
        value={url}
        class={`${field.inputMono} select-all`}
        onFocus={(e) => e.currentTarget.select()}
        data-testid="share-link-input"
        aria-describedby={`${id}-hint`}
      />
      <p
        class={`${monoData} text-muted [overflow-wrap:anywhere]`}
        aria-hidden="true"
      >
        {url}
      </p>
      <p id={`${id}-hint`} class={credit}>
        {folder.expiresAt === null
          ? t('newFolder.linkHintNever')
          : t('newFolder.linkHint', { date: formatDate(folder.expiresAt) })}
      </p>
    </div>
  )
}

export function NewFolderDialog({
  defaultExpiryDays,
  onCreated,
  onClose
}: NewFolderDialogProps): JSX.Element {
  const [name, setName] = useState('')

  const [expiry, setExpiry] = useState<ExpiryValue>(() =>
    expiryFromDefaultDays(defaultExpiryDays)
  )

  const [showSlug, setShowSlug] = useState(true)
  const [busy, setBusy] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [expiryError, setExpiryError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [created, setCreated] = useState<FolderSummaryDto | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const copyRef = useRef<HTMLButtonElement>(null)
  const id = useId()
  const formId = `${id}-form`

  // The dialog stays mounted when it switches to "Link ready": move focus to Copy link.
  useLayoutEffect(() => {
    if (created) {
      copyRef.current?.focus()
    }
  }, [created])

  const submit = async (e: Event) => {
    e.preventDefault()

    if (busy) {
      return
    }

    const trimmed = name.trim()
    setNameError(null)
    setExpiryError(null)
    setFormError(null)

    if (trimmed.length === 0) {
      setNameError(t('newFolder.nameRequired'))
      nameRef.current?.focus()

      return
    }

    if (trimmed.length > 200) {
      setNameError(t('newFolder.nameTooLong'))
      nameRef.current?.focus()

      return
    }

    const ex = toExpiryInput(expiry)

    if ('error' in ex) {
      setExpiryError(t(ex.error))

      return
    }

    setBusy(true)

    try {
      const folder = await api.createFolder({
        name: trimmed,
        expiry: ex.input,
        showSlug
      })

      setCreated(folder)
      onCreated(folder)
    } catch (err) {
      if (handleOwnerError(err)) {
        return
      }

      const fieldName = (err as { details?: Record<string, unknown> })?.details
        ?.field

      if (fieldName === 'name') {
        setNameError(errorText(errorCodeOf(err)))
      } else if (fieldName === 'expiry') {
        setExpiryError(t('newFolder.dateInPast'))
      } else {
        setFormError(errorText(errorCodeOf(err)))
      }
    } finally {
      setBusy(false)
    }
  }

  if (created) {
    const url = shareUrl(created.sharePath)

    return (
      <Dialog
        title={t('newFolder.createdTitle')}
        description={t('newFolder.createdBody', { name: created.name })}
        onClose={onClose}
        closeOnBackdrop
        testid="new-folder-dialog"
        actions={
          <>
            <button type="button" class={btn.ghost} onClick={onClose}>
              {t('common.done')}
            </button>
            <Link href={created.sharePath} class={btn.secondary}>
              {t('newFolder.openFolder')}
            </Link>
            <CopyButton
              text={() => url}
              testid="copy-link-button"
              variant="primary"
              buttonRef={copyRef}
              autofocus
            />
          </>
        }
      >
        <LinkBlock folder={created} />
      </Dialog>
    )
  }

  return (
    <Dialog
      title={t('newFolder.title')}
      onClose={onClose}
      dismissible={!busy}
      testid="new-folder-dialog"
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
            data-testid="new-folder-submit"
          >
            {busy ? t('newFolder.creating') : t('newFolder.create')}
          </button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={submit}
        noValidate
        class="flex flex-col gap-6"
      >
        <div class={field.group}>
          <label class={field.label} for={`${id}-name`}>
            {t('newFolder.name')}
          </label>
          <input
            ref={nameRef}
            id={`${id}-name`}
            name="name"
            type="text"
            class={field.input}
            value={name}
            maxLength={200}
            placeholder={t('newFolder.namePlaceholder')}
            onInput={(e) => {
              setName(e.currentTarget.value)

              if (nameError) {
                setNameError(null)
              }
            }}
            aria-invalid={nameError ? 'true' : undefined}
            aria-describedby={nameError ? `${id}-name-err` : `${id}-name-hint`}
            data-testid="new-folder-name"
            data-autofocus
            autocomplete="off"
            required
          />
          {nameError ? (
            <FieldError id={`${id}-name-err`}>{nameError}</FieldError>
          ) : (
            <p id={`${id}-name-hint`} class={field.hint}>
              {t('newFolder.nameHint')}
            </p>
          )}
        </div>
        <ExpiryFields
          value={expiry}
          onChange={(v) => {
            setExpiry(v)

            if (expiryError) {
              setExpiryError(null)
            }
          }}
          selectTestId="new-folder-expiry"
          dateTestId="new-folder-date"
          error={expiryError}
          disabled={busy}
        />
        <div class="flex gap-3">
          <div class="flex h-lh items-center text-base/6 sm:text-sm/6">
            <Checkbox
              id={`${id}-slug`}
              name="show-slug"
              checked={showSlug}
              onChecked={setShowSlug}
              disabled={busy}
              aria-describedby={`${id}-slug-hint`}
            />
          </div>
          <div class="flex flex-col gap-1">
            <label for={`${id}-slug`} class={field.label}>
              {t('newFolder.showSlug')}
            </label>
            <p id={`${id}-slug-hint`} class={field.hint}>
              {t('newFolder.showSlugHint')}
            </p>
          </div>
        </div>
        {formError && <FieldError>{formError}</FieldError>}
      </form>
    </Dialog>
  )
}
