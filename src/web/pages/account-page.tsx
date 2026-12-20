/** "/account" — the signed-in person's name, email, password (when that feature is on) and sessions. */
import { useQuery } from '@tanstack/preact-query'
import type { JSX } from 'preact'
import { useEffect, useId, useState } from 'preact/hooks'
import type { SessionDto } from '../../shared/api'
import {
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  OWNER_ID
} from '../../shared/constants'
import { t } from '../i18n'
import { authClient, postAuth } from '../lib/auth-client'
import { deviceName } from '../lib/device'
import { errorCodeOf, errorText, signInErrorText } from '../lib/errors'
import { formatDate } from '../lib/format'
import { FieldError } from '../components/admin/new-folder-dialog'
import { NotificationSetting } from '../components/notification-setting'
import { Badge } from '../components/badge'
import { ConfirmDialog } from '../components/confirm-dialog'
import { Delayed } from '../components/delayed'
import { Section } from '../components/section'
import {
  btn,
  container,
  credit,
  divided,
  field,
  link,
  page,
  titlePage
} from '../components/ui'
import { queryClient } from '../queries/client'
import {
  activeSessionsQuery,
  hasPasswordQuery,
  signInMethodsQuery
} from '../queries/session'
import { pageTitle } from '../state/branding'
import { navigate } from '../state/router'
import {
  handleOwnerError,
  loginUrl,
  rename,
  session,
  signOutEverywhere
} from '../state/session'
import { showToast } from '../state/toast'

type User = NonNullable<SessionDto['user']>

const Loading = () => (
  <Delayed>
    <p class={credit} data-testid="loading">
      {t('common.loading')}
    </p>
  </Delayed>
)

function Profile({ user }: { user: User }): JSX.Element {
  const id = useId()
  const [name, setName] = useState(user.name)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async (e: Event) => {
    e.preventDefault()
    const value = name.trim()

    if (!value) {
      setError(t('newFolder.nameRequired'))
      document.getElementById(`${id}-name`)?.focus()

      return
    }

    setBusy(true)
    setError(null)

    try {
      await rename(value)
      setName(value)
      showToast(t('toast.nameSaved'))
    } catch (err) {
      if (!handleOwnerError(err)) {
        setError(errorText(errorCodeOf(err)))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Section
      id={`${id}-title`}
      title={t('account.profile')}
      desc={t('account.profileDesc')}
    >
      <form
        class="flex max-w-md flex-col items-start gap-4"
        onSubmit={save}
        noValidate
      >
        <div class={`${field.group} w-full`}>
          <label class={field.label} for={`${id}-name`}>
            {t('account.name')}
          </label>
          <input
            id={`${id}-name`}
            name="name"
            type="text"
            autocomplete="name"
            maxLength={100}
            class={field.input}
            value={name}
            onInput={(e) => {
              setName(e.currentTarget.value)
              setError(null)
            }}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? `${id}-name-err` : undefined}
            data-testid="account-name"
          />
          {error && <FieldError id={`${id}-name-err`}>{error}</FieldError>}
        </div>
        <button
          type="submit"
          class={btn.secondary}
          disabled={busy}
          aria-busy={busy}
          data-testid="account-name-save"
        >
          {busy ? t('common.saving') : t('account.nameSave')}
        </button>
      </form>
      <dl class="flex max-w-md flex-col gap-2">
        <dt class={field.label}>{t('account.email')}</dt>
        <dd
          class="text-base/6 [overflow-wrap:anywhere] text-ink sm:text-sm/6"
          data-testid="account-email"
        >
          {user.email ?? t('account.emailNone')}
        </dd>
        {user.role === 'owner' && user.id === OWNER_ID && (
          <dd class={field.hint}>{t('account.emailHint')}</dd>
        )}
      </dl>
    </Section>
  )
}

function PasswordField({
  id,
  name,
  label,
  autocomplete,
  value,
  onValue,
  hint
}: {
  id: string
  name: string
  label: string
  autocomplete: 'current-password' | 'new-password' | 'off'
  value: string
  onValue: (value: string) => void
  hint?: string
}): JSX.Element {
  return (
    <div class={`${field.group} w-full`}>
      <label class={field.label} for={id}>
        {label}
      </label>
      <input
        id={id}
        name={name}
        type="password"
        autocomplete={autocomplete}
        class={field.input}
        value={value}
        onInput={(e) => onValue(e.currentTarget.value)}
        aria-describedby={hint ? `${id}-hint` : undefined}
        data-testid={`account-${name}`}
      />
      {hint && (
        <p id={`${id}-hint`} class={field.hint}>
          {hint}
        </p>
      )}
    </div>
  )
}

const EMPTY = { current: '', next: '', repeat: '' }

function PasswordForm({
  email,
  hasPassword,
  canRecover
}: {
  email: string
  hasPassword: boolean
  /** The owner password may stand in for a current password nobody knows. */
  canRecover: boolean
}): JSX.Element {
  const id = useId()
  const [recovering, setRecovering] = useState(false)
  const [values, setValues] = useState(EMPTY)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const set = (key: keyof typeof EMPTY) => (value: string) => {
    setValues({ ...values, [key]: value })
    setError(null)
  }

  const problem = () =>
    hasPassword && !values.current
      ? t(recovering ? 'login.passwordRequired' : 'account.currentRequired')
      : values.next.length < MIN_PASSWORD_LENGTH
        ? errorText('PASSWORD_TOO_SHORT')
        : values.next.length > MAX_PASSWORD_LENGTH
          ? errorText('PASSWORD_TOO_LONG')
          : values.next !== values.repeat
            ? t('account.passwordMismatch')
            : null

  const save = async (e: Event) => {
    e.preventDefault()
    const invalid = problem()

    if (busy || invalid) {
      setError(invalid)

      return
    }

    setBusy(true)
    setError(null)

    try {
      if (recovering) {
        await postAuth('/replace-password', {
          ownerPassword: values.current,
          newPassword: values.next
        })
      } else if (hasPassword) {
        await authClient.changePassword({
          currentPassword: values.current,
          newPassword: values.next,
          revokeOtherSessions: true
        })
      } else {
        await postAuth('/set-password', { newPassword: values.next })
      }

      setValues(EMPTY)
      setRecovering(false)
      showToast(t('toast.passwordSaved'))
      void queryClient.invalidateQueries({
        queryKey: hasPasswordQuery().queryKey
      })
      void queryClient.invalidateQueries({
        queryKey: activeSessionsQuery().queryKey
      })
    } catch (err) {
      if (!handleOwnerError(err)) {
        setError(
          errorCodeOf(err) === 'INVALID_PASSWORD' && !recovering
            ? t('account.currentWrong')
            : signInErrorText(err)
        )
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <form
      class="flex max-w-md flex-col items-start gap-4"
      onSubmit={save}
      noValidate
      data-testid="account-password-form"
    >
      {/* EXTERNAL: password managers read the account of a new password from a username field. */}
      <input
        type="email"
        name="username"
        autocomplete="username"
        value={email}
        readOnly
        hidden
      />
      {hasPassword && (
        <PasswordField
          id={`${id}-current`}
          name={recovering ? 'owner-password' : 'current-password'}
          label={t(
            recovering ? 'login.ownerPassword' : 'account.currentPassword'
          )}
          autocomplete={recovering ? 'off' : 'current-password'}
          value={values.current}
          onValue={set('current')}
        />
      )}
      {hasPassword && canRecover && (
        <button
          type="button"
          class={`${link} text-base/6 sm:text-sm/6`}
          onClick={() => {
            setRecovering(!recovering)
            set('current')('')
            document.getElementById(`${id}-current`)?.focus()
          }}
          data-testid="account-password-recover"
        >
          {t(recovering ? 'account.useCurrent' : 'account.forgot')}
        </button>
      )}
      <PasswordField
        id={`${id}-new`}
        name="new-password"
        label={t('account.newPassword')}
        autocomplete="new-password"
        value={values.next}
        onValue={set('next')}
        hint={t('account.newPasswordHint', { min: MIN_PASSWORD_LENGTH })}
      />
      <PasswordField
        id={`${id}-repeat`}
        name="repeat-password"
        label={t('account.repeatPassword')}
        autocomplete="new-password"
        value={values.repeat}
        onValue={set('repeat')}
      />
      {error && <FieldError>{error}</FieldError>}
      <button
        type="submit"
        class={btn.secondary}
        disabled={busy}
        aria-busy={busy}
        data-testid="account-password-save"
      >
        {busy
          ? t('common.saving')
          : t(hasPassword ? 'account.passwordChange' : 'account.passwordSet')}
      </button>
    </form>
  )
}

function Password({ user }: { user: User }): JSX.Element | null {
  const id = useId()
  const { data: methods } = useQuery(signInMethodsQuery())
  const on = methods?.passwordSignIn === true

  const { data: hasPassword, error } = useQuery({
    ...hasPasswordQuery(),
    enabled: on && user.email !== null
  })

  if (!on) {
    return null
  }

  return (
    <Section
      id={`${id}-title`}
      title={t('account.password')}
      desc={t(
        hasPassword ? 'account.passwordDescChange' : 'account.passwordDesc'
      )}
    >
      {user.email === null ? (
        <p class={credit}>{errorText('OWNER_EMAIL_MISSING')}</p>
      ) : hasPassword !== undefined ? (
        <PasswordForm
          key={String(hasPassword)}
          email={user.email}
          hasPassword={hasPassword}
          canRecover={
            user.role === 'owner' && session.value?.ownerPasswordSet === true
          }
        />
      ) : error ? (
        <FieldError>{errorText(errorCodeOf(error))}</FieldError>
      ) : (
        <Loading />
      )}
    </Section>
  )
}

function Sessions(): JSX.Element {
  const id = useId()
  const { data: sessions, error } = useQuery(activeSessionsQuery())
  const [confirming, setConfirming] = useState(false)

  return (
    <Section
      id={`${id}-title`}
      title={t('account.sessions')}
      desc={t('account.sessionsDesc')}
    >
      {sessions ? (
        <ul role="list" class={`${divided} max-w-md`}>
          {sessions.map((s) => (
            <li
              key={s.id}
              class="flex flex-col gap-0.5 py-3 sm:py-2.5"
              data-testid="account-session"
            >
              <p class="flex flex-wrap items-center gap-x-2 gap-y-1 text-base/6 font-medium text-ink sm:text-sm/6">
                {deviceName(s.userAgent) ?? t('account.unknownDevice')}
                {s.current && <Badge>{t('account.thisDevice')}</Badge>}
              </p>
              <p class={credit}>
                {t('account.sessionDates', {
                  since: formatDate(s.createdAt.getTime()),
                  used: formatDate(s.updatedAt.getTime())
                })}
              </p>
            </li>
          ))}
        </ul>
      ) : error ? (
        <FieldError>{errorText(errorCodeOf(error))}</FieldError>
      ) : (
        <Loading />
      )}
      <button
        type="button"
        class={`${btn.secondary} self-start`}
        onClick={() => setConfirming(true)}
        data-testid="sign-out-everywhere"
      >
        {t('account.signOutEverywhere')}
      </button>
      {confirming && (
        <ConfirmDialog
          title={t('account.signOutEverywhereTitle')}
          body={t('account.signOutEverywhereBody')}
          confirmLabel={t('account.signOutEverywhere')}
          danger={false}
          onCancel={() => setConfirming(false)}
          onConfirm={async () => {
            try {
              await signOutEverywhere()
            } catch (e) {
              if (handleOwnerError(e)) {
                return
              }

              throw e
            }
          }}
        />
      )}
    </Section>
  )
}

export function AccountPage(): JSX.Element {
  const s = session.value

  useEffect(() => {
    pageTitle.value = t('account.title')

    return () => {
      pageTitle.value = ''
    }
  }, [])

  useEffect(() => {
    if (s && !s.authenticated) {
      navigate(loginUrl(), { replace: true })
    }
  }, [s?.authenticated])

  if (!s?.user) {
    return <div class="py-24" aria-busy="true" />
  }

  return (
    <div class={container}>
      <div class={page}>
        <h1 class={titlePage}>{t('account.title')}</h1>
        <div class="flex flex-col gap-10">
          <Profile user={s.user} />
          <Password user={s.user} />
          <NotificationSetting />
          <Sessions />
        </div>
      </div>
    </div>
  )
}
