/**
 * "/admin/login" — email and password or an emailed link, whatever this instance offers, and the owner
 * password for recovery. Without either email method the owner password form comes first. When nobody
 * can sign in because a secret is missing, setup instructions replace the form.
 */
import { useQuery } from '@tanstack/preact-query'
import type { JSX } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import type { SignInMethodsDto } from '../../shared/api'
import { t } from '../i18n'
import { errorCodeOf, signInErrorText } from '../lib/errors'
import { FieldError } from '../components/admin/new-folder-dialog'
import { SignInPanel, SignInShell } from '../components/sign-in-panel'
import {
  body,
  btn,
  btnSm,
  field,
  panel,
  slate,
  titlePage
} from '../components/ui'
import { signInMethodsQuery } from '../queries/session'
import { pageTitle } from '../state/branding'
import { navigate, safeNextPath, search } from '../state/router'
import {
  homePath,
  requestSignInLink,
  session,
  signInWithOwnerPassword,
  signInWithPassword,
  type SessionState
} from '../state/session'

const nextPath = () =>
  safeNextPath(new URLSearchParams(search.value).get('next'))

function SetupMessage({
  missing
}: {
  missing: { name: string; hint: string }[]
}): JSX.Element {
  return (
    <div
      data-testid="setup-message"
      class={`${panel} flex w-full max-w-lg flex-col gap-6 p-6 sm:p-8`}
      role="status"
    >
      <div class="flex flex-col gap-2">
        <p class={slate}>{t('login.slate')}</p>
        <h1 class={titlePage}>{t('login.setupTitle')}</h1>
      </div>
      <ol
        class={`${body} flex list-decimal flex-col gap-2 pl-5 text-ink marker:text-muted`}
      >
        <li>{t('login.setupStep1')}</li>
        <li>
          {t('login.setupStep2')}
          <ul class="flex list-disc flex-col gap-1 pl-5 marker:text-muted">
            {missing.map(({ name, hint }) => (
              <li key={name}>
                <code class="font-mono">{name}</code>: {hint}
              </li>
            ))}
          </ul>
        </li>
        <li>{t('login.setupStep3')}</li>
      </ol>
      <p class={field.hint}>{t('login.setupSecure')}</p>
    </div>
  )
}

function OwnerPasswordForm({ onBack }: { onBack?: () => void }): JSX.Element {
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => inputRef.current?.focus(), [])

  const fail = (message: string) => {
    setError(message)
    setPassword('')
    queueMicrotask(() => inputRef.current?.focus())
  }

  const submit = async (e: Event) => {
    e.preventDefault()

    if (busy) {
      return
    }

    if (password.length === 0) {
      fail(t('login.passwordRequired'))

      return
    }

    setBusy(true)
    setError(null)

    try {
      await signInWithOwnerPassword(password)
      navigate(nextPath() ?? homePath(), { replace: true })
    } catch (err) {
      setBusy(false)
      fail(
        errorCodeOf(err) === 'INVALID_PASSWORD'
          ? t('login.wrongPassword')
          : signInErrorText(err)
      )
    }
  }

  return (
    <>
      <form class="flex flex-col gap-4" onSubmit={submit} noValidate>
        <div class={field.group}>
          <label for="login-password" class={field.label}>
            {t('login.ownerPassword')}
          </label>
          <input
            ref={inputRef}
            id="login-password"
            name="password"
            type="password"
            autocomplete="current-password"
            required
            class={field.input}
            value={password}
            onInput={(e) => {
              setPassword(e.currentTarget.value)
              setError(null)
            }}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? 'login-error' : 'login-password-hint'}
            data-testid="login-password"
          />
          {error ? (
            <div data-testid="login-error">
              <FieldError id="login-error">{error}</FieldError>
            </div>
          ) : (
            <p id="login-password-hint" class={field.hint}>
              {t('login.ownerPasswordHint')}
            </p>
          )}
        </div>
        <button
          type="submit"
          class={`${btn.primary} w-full`}
          disabled={busy}
          aria-busy={busy}
          data-testid="login-submit"
        >
          {busy ? t('login.signingIn') : t('login.submit')}
        </button>
      </form>
      {!onBack && <p class={field.hint}>{t('login.invitedHint')}</p>}
      {onBack && (
        <button
          type="button"
          class={`${btnSm.ghost} self-center`}
          onClick={onBack}
        >
          {t('login.withEmail')}
        </button>
      )}
    </>
  )
}

type Action = 'password' | 'link'

function EmailForm({
  methods,
  onRecover
}: {
  methods: SignInMethodsDto
  onRecover?: () => void
}): JSX.Element {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState<Action | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [sentTo, setSentTo] = useState<string | null>(null)
  const emailRef = useRef<HTMLInputElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)
  const sentRef = useRef<HTMLParagraphElement>(null)

  useEffect(() => (sentTo ? sentRef : emailRef).current?.focus(), [sentTo])

  const run = async (action: Action) => {
    if (busy) {
      return
    }

    const address = email.trim()

    if (!/^\S+@\S+\.\S+$/.test(address)) {
      setError(t('login.emailRequired'))
      emailRef.current?.focus()

      return
    }

    if (action === 'password' && password.length === 0) {
      setError(t('login.passwordRequired'))
      passwordRef.current?.focus()

      return
    }

    setBusy(action)
    setError(null)

    try {
      if (action === 'password') {
        await signInWithPassword(address, password)
        navigate(nextPath() ?? homePath(), { replace: true })

        return
      }

      await requestSignInLink(address, nextPath())
      setSentTo(address)
    } catch (err) {
      setError(signInErrorText(err))

      if (action === 'password') {
        setPassword('')
        queueMicrotask(() => passwordRef.current?.focus())
      }
    }

    setBusy(null)
  }

  if (sentTo) {
    return (
      <>
        <div class="flex flex-col gap-2" data-testid="login-link-sent">
          <p
            ref={sentRef}
            tabIndex={-1}
            class={`${body} [overflow-wrap:anywhere] text-ink focus:outline-none`}
          >
            {t('login.linkSent', { email: sentTo })}
          </p>
          <p class={field.hint}>{t('login.linkSentHint')}</p>
        </div>
        <button
          type="button"
          class={`${btn.secondary} w-full`}
          onClick={() => setSentTo(null)}
        >
          {t('login.linkAgain')}
        </button>
      </>
    )
  }

  const describedBy = error ? 'login-error' : undefined

  const linkButton = (tone: string) => (
    <button
      type={methods.passwordSignIn ? 'button' : 'submit'}
      class={`${tone} w-full`}
      onClick={methods.passwordSignIn ? () => void run('link') : undefined}
      disabled={busy !== null}
      aria-busy={busy === 'link'}
      data-testid="login-send-link"
    >
      {busy === 'link' ? t('login.linkSending') : t('login.sendLink')}
    </button>
  )

  return (
    <>
      <form
        class="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault()
          void run(methods.passwordSignIn ? 'password' : 'link')
        }}
        noValidate
      >
        <div class={field.group}>
          <label for="login-email" class={field.label}>
            {t('login.email')}
          </label>
          <input
            ref={emailRef}
            id="login-email"
            name="email"
            type="email"
            autocomplete="username"
            required
            class={field.input}
            value={email}
            onInput={(e) => {
              setEmail(e.currentTarget.value)
              setError(null)
            }}
            aria-describedby={describedBy}
            data-testid="login-email"
          />
        </div>
        {methods.passwordSignIn && (
          <div class={field.group}>
            <label for="login-account-password" class={field.label}>
              {t('login.password')}
            </label>
            <input
              ref={passwordRef}
              id="login-account-password"
              name="password"
              type="password"
              autocomplete="current-password"
              class={field.input}
              value={password}
              onInput={(e) => {
                setPassword(e.currentTarget.value)
                setError(null)
              }}
              aria-describedby={describedBy}
              data-testid="login-account-password"
            />
          </div>
        )}
        {error && (
          <div data-testid="login-error">
            <FieldError id="login-error">{error}</FieldError>
          </div>
        )}
        {methods.passwordSignIn && (
          <button
            type="submit"
            class={`${btn.primary} w-full`}
            disabled={busy !== null}
            aria-busy={busy === 'password'}
            data-testid="login-email-submit"
          >
            {busy === 'password' ? t('login.signingIn') : t('login.submit')}
          </button>
        )}
        {methods.magicLink &&
          linkButton(methods.passwordSignIn ? btn.secondary : btn.primary)}
      </form>
      {onRecover && (
        <button
          type="button"
          class={`${btnSm.ghost} self-center`}
          onClick={onRecover}
          data-testid="login-recover"
        >
          {t('login.recover')}
        </button>
      )}
    </>
  )
}

const NO_METHODS: SignInMethodsDto = { passwordSignIn: false, magicLink: false }

function missingSecrets(s: SessionState, byEmail: boolean) {
  return [
    ...(s.authConfigured
      ? []
      : [{ name: 'BETTER_AUTH_SECRET', hint: t('login.setupAuthSecret') }]),
    ...(s.ownerPasswordSet || (s.authConfigured && byEmail)
      ? []
      : [{ name: 'OWNER_PASSWORD', hint: t('login.setupOwnerPassword') }])
  ]
}

export function LoginPage(): JSX.Element {
  const s = session.value
  const [recovering, setRecovering] = useState(false)

  const { data, error } = useQuery({
    ...signInMethodsQuery(),
    enabled: s !== null && !s.authenticated
  })

  useEffect(() => {
    pageTitle.value = t('login.pageTitle')

    return () => {
      pageTitle.value = ''
    }
  }, [])

  useEffect(() => {
    if (s?.authenticated) {
      navigate(nextPath() ?? homePath(), { replace: true })
    }
  }, [s?.authenticated])

  const methods = data ?? (error ? NO_METHODS : null)

  if (!s || s.authenticated || !methods) {
    return <div class="py-24" aria-busy="true" />
  }

  const byEmail = methods.passwordSignIn || methods.magicLink
  const missing = missingSecrets(s, byEmail)

  if (missing.length > 0) {
    return (
      <SignInShell>
        <SetupMessage missing={missing} />
      </SignInShell>
    )
  }

  return (
    <SignInPanel>
      {byEmail && !recovering ? (
        <EmailForm
          methods={methods}
          onRecover={s.ownerPasswordSet ? () => setRecovering(true) : undefined}
        />
      ) : (
        <OwnerPasswordForm
          onBack={byEmail ? () => setRecovering(false) : undefined}
        />
      )}
    </SignInPanel>
  )
}
