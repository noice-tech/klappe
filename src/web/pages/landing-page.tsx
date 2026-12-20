/** "/" — name slate, title, one sentence, sign-in link. Signed-in people go to their folders. */
import type { JSX } from 'preact'
import { useEffect } from 'preact/hooks'
import { t } from '../i18n'
import { Link } from '../components/link'
import { btn } from '../components/ui'
import { branding } from '../state/branding'
import { navigate } from '../state/router'
import { homePath, session } from '../state/session'
import { StatusLayout } from './status-pages'

export function LandingPage(): JSX.Element {
  const s = session.value
  useEffect(() => {
    if (s?.authenticated) {
      navigate(homePath(), { replace: true })
    }
  }, [s?.authenticated])
  const ownerName = branding.value.displayName.trim()

  return (
    <StatusLayout
      eyebrow={ownerName || t('app.name')}
      title={t('landing.title')}
      action={
        <Link href="/admin/login" class={btn.secondary}>
          {t('landing.login')}
        </Link>
      }
    >
      <p>
        {ownerName
          ? t('landing.body', { ownerName })
          : t('landing.bodyUnnamed')}
      </p>
    </StatusLayout>
  )
}
