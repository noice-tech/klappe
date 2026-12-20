/**
 * "/sign-in/link?next=<path>#token=<token>" — where an emailed sign-in link leads. Opening it changes
 * nothing, because mail scanners open links too: only the button signs in.
 */
import type { JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { t } from '../i18n'
import { errorText, signInErrorText } from '../lib/errors'
import { FieldError } from '../components/admin/new-folder-dialog'
import { Link } from '../components/link'
import { SignInPanel } from '../components/sign-in-panel'
import { body, btn, btnSm } from '../components/ui'
import { pageTitle } from '../state/branding'
import { navigate, safeNextPath, search } from '../state/router'
import { homePath, signInWithLink } from '../state/session'

export function SignInLinkPage(): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const next = safeNextPath(new URLSearchParams(search.value).get('next'))

  useEffect(() => {
    pageTitle.value = t('login.pageTitle')

    return () => {
      pageTitle.value = ''
    }
  }, [])

  const signIn = async () => {
    const token = new URLSearchParams(location.hash.slice(1)).get('token')

    if (!token) {
      setError(errorText('INVALID_TOKEN'))

      return
    }

    setBusy(true)
    setError(null)

    try {
      await signInWithLink(token)
      navigate(next ?? homePath(), { replace: true })
    } catch (err) {
      setError(signInErrorText(err))
      setBusy(false)
    }
  }

  return (
    <SignInPanel>
      <p class={`${body} text-pretty text-muted`}>{t('login.linkConfirm')}</p>
      <div class="flex flex-col gap-4">
        {error && (
          <div data-testid="login-error">
            <FieldError>{error}</FieldError>
          </div>
        )}
        <button
          type="button"
          class={`${btn.primary} w-full`}
          onClick={signIn}
          disabled={busy}
          aria-busy={busy}
          data-testid="link-sign-in"
        >
          {busy ? t('login.signingIn') : t('login.submit')}
        </button>
        {error && (
          <Link
            href={
              next
                ? `/admin/login?next=${encodeURIComponent(next)}`
                : '/admin/login'
            }
            class={`${btnSm.ghost} self-center`}
          >
            {t('login.linkAgain')}
          </Link>
        )}
      </div>
    </SignInPanel>
  )
}
