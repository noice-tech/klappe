/**
 * "/invite#token=<token>" — where an invite link leads. Like the sign-in link page, opening it changes
 * nothing: only the button uses the invite up.
 */
import type { JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { t } from '../i18n'
import { errorCodeOf, signInErrorText } from '../lib/errors'
import { FieldError } from '../components/admin/new-folder-dialog'
import { Link } from '../components/link'
import { SignInPanel } from '../components/sign-in-panel'
import { body, btn, btnSm, field } from '../components/ui'
import { pageTitle } from '../state/branding'
import { navigate } from '../state/router'
import { acceptInvite, isTeam, session } from '../state/session'

export function InvitePage(): JSX.Element {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const user = session.value?.user
  const params = new URLSearchParams(location.hash.slice(1))
  const team = params.get('for') === 'team'

  useEffect(() => {
    pageTitle.value = t('invite.pageTitle')

    return () => {
      pageTitle.value = ''
    }
  }, [])

  const open = async () => {
    const token = params.get('token')

    if (!token) {
      setError(t(team ? 'invite.teamInvalid' : 'invite.invalid'))

      return
    }

    setBusy(true)
    setError(null)

    try {
      navigate(await acceptInvite(token), { replace: true })
    } catch (err) {
      setError(
        errorCodeOf(err) === 'INVALID_TOKEN'
          ? t(team ? 'invite.teamInvalid' : 'invite.invalid')
          : signInErrorText(err)
      )
      setBusy(false)
    }
  }

  return (
    <SignInPanel>
      <div class="flex flex-col gap-2">
        <p class={`${body} text-pretty text-muted`}>
          {t(team ? 'invite.teamBody' : 'invite.body')}
        </p>
        {user && !error && (
          <p
            class={`${field.hint} [overflow-wrap:anywhere]`}
            data-testid="invite-signed-in"
          >
            {isTeam()
              ? t('invite.signedInTeam', { name: user.name })
              : t('invite.signedIn', { name: user.name })}
          </p>
        )}
      </div>
      <div class="flex flex-col gap-4">
        {error && (
          <div data-testid="invite-error">
            <FieldError>{error}</FieldError>
          </div>
        )}
        <button
          type="button"
          class={`${btn.primary} w-full`}
          onClick={open}
          disabled={busy}
          aria-busy={busy}
          data-testid="invite-open"
        >
          {busy
            ? t('common.working')
            : t(team ? 'invite.teamOpen' : 'invite.open')}
        </button>
        {error && (
          <Link href="/admin/login" class={`${btnSm.ghost} self-center`}>
            {t('login.submit')}
          </Link>
        )}
      </div>
    </SignInPanel>
  )
}
