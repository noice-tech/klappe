/**
 * "/admin/login" — owner password form in a panel on the paper. When the
 * OWNER_PASSWORD secret is missing the form is replaced by setup instructions (no other path ever
 * grants owner rights).
 */
import type { JSX } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { t } from '../i18n'
import { ApiClientError, api } from '../lib/api-client'
import { errorCodeOf, errorText } from '../lib/errors'
import {
  body,
  btn,
  btnSm,
  field,
  panel,
  slate,
  titlePage
} from '../components/ui'
import { Icon } from '../components/icon'
import { Link } from '../components/link'
import { branding, pageTitle } from '../state/branding'
import { navigate, safeNextPath, search } from '../state/router'
import { loadSession, session } from '../state/session'

function nextTarget(): string {
  return safeNextPath(new URLSearchParams(search.value).get('next')) ?? '/admin'
}

function Shell({ children }: { children: JSX.Element }): JSX.Element {
  return (
    <div class="flex flex-col items-center gap-4 px-4 pt-[12dvh] pb-16">
      {children}
      <Link href="/" class={btnSm.ghost}>
        {t('login.back')}
      </Link>
    </div>
  )
}

export function SetupMessage(): JSX.Element {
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
          {t('login.setupStep2')} <code class="font-mono">OWNER_PASSWORD</code>
        </li>
        <li>{t('login.setupStep3')}</li>
        <li>{t('login.setupStep4')}</li>
      </ol>
      <p class={field.hint}>{t('login.setupSecure')}</p>
    </div>
  )
}

export function LoginPage(): JSX.Element {
  const s = session.value
  const b = branding.value
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    pageTitle.value = t('login.pageTitle')

    return () => {
      pageTitle.value = ''
    }
  }, [])

  useEffect(() => {
    if (s?.authenticated) {
      navigate(nextTarget(), { replace: true })
    }
  }, [s?.authenticated])

  const showForm = s !== null && s.loginAvailable && !s.authenticated
  useEffect(() => {
    if (showForm) {
      inputRef.current?.focus()
    }
  }, [showForm])

  const submit = async (e: Event) => {
    e.preventDefault()

    if (busy) {
      return
    }

    if (password.length === 0) {
      setError(t('login.passwordRequired'))
      inputRef.current?.focus()

      return
    }

    setBusy(true)
    setError(null)

    try {
      await api.login({ password })
      await loadSession()
      navigate(nextTarget(), { replace: true })
    } catch (err) {
      const code = errorCodeOf(err)

      if (code === 'LOGIN_DISABLED') {
        session.value = { authenticated: false, loginAvailable: false }
      }

      const retryAfter =
        err instanceof ApiClientError ? err.retryAfterSeconds : undefined

      setError(
        code === 'RATE_LIMITED' && retryAfter
          ? t('login.rateLimited', {
              minutes: Math.max(1, Math.ceil(retryAfter / 60))
            })
          : code === 'INVALID_PASSWORD'
            ? t('login.wrongPassword')
            : errorText(code)
      )
      setBusy(false)
      // Clear and refocus: no wrong password stays selected.
      setPassword('')
      queueMicrotask(() => inputRef.current?.focus())
    }
  }

  if (s === null) {
    return <div class="py-24" aria-busy="true" />
  }

  if (!s.loginAvailable) {
    return (
      <Shell>
        <SetupMessage />
      </Shell>
    )
  }

  const name = b.studioName.trim() || t('app.name')

  return (
    <Shell>
      <div class={`${panel} flex w-full max-w-sm flex-col gap-6 p-6 sm:p-8`}>
        {b.logoUrl && (
          <img
            src={b.logoUrl}
            alt=""
            class="h-7 w-auto max-w-40 self-start object-contain"
          />
        )}
        <div class="flex flex-col gap-2">
          <p class={slate}>{t('login.slate')}</p>
          <h1 class={`${titlePage} [overflow-wrap:anywhere]`}>{name}</h1>
        </div>
        <form class="flex flex-col gap-4" onSubmit={submit} noValidate>
          <div class={field.group}>
            <label for="login-password" class={field.label}>
              {t('login.password')}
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

                if (error) {
                  setError(null)
                }
              }}
              aria-invalid={error ? 'true' : undefined}
              aria-describedby={error ? 'login-error' : undefined}
              data-testid="login-password"
            />
            {error && (
              <p
                id="login-error"
                class={field.error}
                role="alert"
                data-testid="login-error"
              >
                <Icon name="exclamation-triangle" class="fill-danger" />
                <span>{error}</span>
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
      </div>
    </Shell>
  )
}
