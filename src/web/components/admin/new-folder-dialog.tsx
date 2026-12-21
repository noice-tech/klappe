/**
 * New folder dialog: name + expiry (+ who may open it, link style). After creation the same dialog shows
 * the link and focuses the next step: Copy link when anyone with the link can open the folder, else
 * Invite people.
 */
import type { JSX } from 'preact'
import { useId, useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { FolderSummaryDto } from '../../../shared/api'
import { t } from '../../i18n'
import { api } from '../../lib/api-client'
import { errorCodeOf, errorText } from '../../lib/errors'
import { formatDate, shareUrl } from '../../lib/format'
import { handleOwnerError } from '../../state/session'
import { CheckField } from '../check-field'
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
import { LinkField } from '../link-field'
import { btn, field } from '../ui'
import { OpenLinkField } from './open-link-field'

export interface NewFolderDialogProps {
  defaultExpiryDays: number | null
  onCreated: (folder: FolderSummaryDto) => void
  /** Invite people to the new folder. */
  onShare: (folder: FolderSummaryDto) => void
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

export function NewFolderDialog({
  defaultExpiryDays,
  onCreated,
  onShare,
  onClose
}: NewFolderDialogProps): JSX.Element {
  const [name, setName] = useState('')

  const [expiry, setExpiry] = useState<ExpiryValue>(() =>
    expiryFromDefaultDays(defaultExpiryDays)
  )

  const [showSlug, setShowSlug] = useState(true)
  const [anyoneWithLink, setAnyoneWithLink] = useState(false)
  const [busy, setBusy] = useState(false)
  const [nameError, setNameError] = useState<string | null>(null)
  const [expiryError, setExpiryError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [created, setCreated] = useState<FolderSummaryDto | null>(null)
  const nameRef = useRef<HTMLInputElement>(null)
  const mainRef = useRef<HTMLButtonElement>(null)
  const id = useId()
  const formId = `${id}-form`

  useLayoutEffect(() => {
    if (created) {
      mainRef.current?.focus()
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
        showSlug,
        anyoneWithLink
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
        size="lg"
        description={t(
          created.anyoneWithLink
            ? 'newFolder.createdBody'
            : 'newFolder.createdClosed',
          { name: created.name }
        )}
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
              variant={created.anyoneWithLink ? 'primary' : 'secondary'}
              buttonRef={created.anyoneWithLink ? mainRef : undefined}
            />
            {!created.anyoneWithLink && (
              <button
                type="button"
                ref={mainRef}
                class={btn.primary}
                onClick={() => onShare(created)}
                data-testid="new-folder-share"
              >
                {t('newFolder.invite')}
              </button>
            )}
          </>
        }
      >
        <LinkField
          label={t('newFolder.linkLabel')}
          url={url}
          testid="share-link-input"
        >
          {created.expiresAt === null
            ? t('newFolder.linkHintNever')
            : t('newFolder.linkHint', { date: formatDate(created.expiresAt) })}
        </LinkField>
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
        <OpenLinkField
          checked={anyoneWithLink}
          onChecked={setAnyoneWithLink}
          disabled={busy}
        />
        <CheckField
          name="show-slug"
          label={t('newFolder.showSlug')}
          checked={showSlug}
          onChecked={setShowSlug}
          disabled={busy}
        >
          {t('newFolder.showSlugHint')}
        </CheckField>
        {formError && <FieldError>{formError}</FieldError>}
      </form>
    </Dialog>
  )
}
