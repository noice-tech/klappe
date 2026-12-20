/** Inviting somebody to a folder or to the team: the form, and what became of the invite. */
import type { JSX } from 'preact'
import { useId, useState } from 'preact/hooks'
import type { InviteResultDto, TeamInviteResultDto } from '../../../shared/api'
import { t } from '../../i18n'
import { errorCodeOf, errorText } from '../../lib/errors'
import { shareUrl } from '../../lib/format'
import { handleOwnerError, session } from '../../state/session'
import { CopyButton } from '../copy-button'
import { Icon } from '../icon'
import { LinkField } from '../link-field'
import { Select } from '../select'
import { btn, credit, field, well } from '../ui'
import { FieldError } from './new-folder-dialog'

const LINK_TEXTS = {
  email: ['sharing.sendLink', 'sharing.linkHint'],
  link: ['sharing.sendLink', 'sharing.linkHint'],
  folder: ['sharing.sendFolderLink', 'sharing.folderLinkHint'],
  account: ['team.sendAccountLink', 'team.accountLinkHint']
} as const

/** Sent, or a link for whoever invites to pass on. */
export function InviteResult({
  result
}: {
  result: InviteResultDto | TeamInviteResultDto
}): JSX.Element {
  const { person, delivery, path, emailFailed } = result
  const email = person.email ?? ''

  if (path === null) {
    return (
      <p
        class={`${credit} flex items-start gap-1.5 text-ink`}
        role="status"
        data-testid="invite-sent"
      >
        <Icon name="check-circle" class="fill-success" />
        <span class="min-w-0 [overflow-wrap:anywhere]">
          {t('sharing.sent', { email })}
        </span>
      </p>
    )
  }

  const url = shareUrl(path)
  const [send, hint] = LINK_TEXTS[delivery]

  return (
    <div class={`${well} flex flex-col gap-3`} data-testid="invite-link">
      <p class={`${credit} text-ink [overflow-wrap:anywhere]`} role="status">
        {emailFailed && `${t('sharing.emailFailed', { email })} `}
        {t(send, { name: person.name })}
      </p>
      <LinkField
        label={t('sharing.linkFor', { name: person.name })}
        url={url}
        testid="invite-link-input"
      >
        {t(hint)}
      </LinkField>
      <CopyButton
        text={() => url}
        class="self-start"
        testid="invite-link-copy"
      />
    </div>
  )
}

export const EMPTY_INVITE = { email: '', name: '' }

type InviteValues = typeof EMPTY_INVITE

export function InviteFields({
  values,
  onValues,
  role,
  onInvite
}: {
  values: InviteValues
  onValues: (values: InviteValues) => void
  role: {
    label: string
    value: string
    onValue: (value: string) => void
    options: { value: string; label: string }[]
  }
  /** May throw; the error is shown and the fields stay. */
  onInvite: (person: InviteValues) => Promise<void>
}): JSX.Element {
  const id = useId()
  const [busy, setBusy] = useState(false)

  const [error, setError] = useState<{
    field?: keyof InviteValues
    text: string
  } | null>(null)

  const fail = (key: keyof InviteValues, text: string) => {
    setError({ field: key, text })
    document.getElementById(`${id}-${key}`)?.focus()
  }

  const submit = async (e: Event) => {
    e.preventDefault()
    const email = values.email.trim()
    const name = values.name.trim()

    if (busy) {
      return
    }

    if (!/^\S+@\S+\.\S+$/.test(email)) {
      return fail('email', t('sharing.emailRequired'))
    }

    if (!name) {
      return fail('name', t('newFolder.nameRequired'))
    }

    setBusy(true)
    setError(null)

    try {
      await onInvite({ email, name })
      onValues(EMPTY_INVITE)
    } catch (err) {
      if (!handleOwnerError(err)) {
        const key = (err as { details?: Record<string, unknown> })?.details
          ?.field

        if (key === 'email') {
          fail('email', t('sharing.emailRequired'))
        } else {
          setError({ text: errorText(errorCodeOf(err)) })
        }
      }
    } finally {
      setBusy(false)
    }
  }

  const input = (key: keyof InviteValues, label: string, maxLength: number) => {
    const invalid = error?.field === key

    return (
      <div class={`${field.group} min-w-0`}>
        <label class={field.label} for={`${id}-${key}`}>
          {label}
        </label>
        <input
          id={`${id}-${key}`}
          name={key}
          type="text"
          inputMode={key === 'email' ? 'email' : undefined}
          maxLength={maxLength}
          autocomplete="off"
          class={field.input}
          value={values[key]}
          onInput={(e) => {
            onValues({ ...values, [key]: e.currentTarget.value })
            setError(null)
          }}
          aria-invalid={invalid ? 'true' : undefined}
          aria-describedby={invalid ? `${id}-err` : undefined}
          data-autofocus={key === 'email' ? '' : undefined}
          data-testid={`invite-${key}`}
        />
      </div>
    )
  }

  return (
    <form class="flex flex-col gap-4" onSubmit={submit} noValidate>
      <div class="grid gap-4 sm:grid-cols-2">
        {input('email', t('sharing.email'), 254)}
        {input('name', t('sharing.name'), 100)}
      </div>
      <div class="flex flex-col gap-4 sm:flex-row sm:items-end">
        <div class={`${field.group} flex-1`}>
          <label class={field.label} for={`${id}-role`}>
            {role.label}
          </label>
          <Select
            id={`${id}-role`}
            name="role"
            value={role.value}
            onValue={role.onValue}
            testid="invite-role"
          >
            {role.options.map(({ value, label }) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        <button
          type="submit"
          class={btn.primary}
          disabled={busy}
          aria-busy={busy}
          data-testid="invite-submit"
        >
          {busy ? t('sharing.inviting') : t('sharing.invite')}
        </button>
      </div>
      {error && <FieldError id={`${id}-err`}>{error.text}</FieldError>}
      {session.value?.user?.email === null && (
        <p class={credit}>{t('sharing.ownAddressHint')}</p>
      )}
    </form>
  )
}
