/** "/" — studio slate, title, one sentence, studio login link. Owners go to the dashboard. */
import type { JSX } from 'preact'
import { useEffect } from 'preact/hooks'
import { t } from '../i18n'
import { Link } from '../components/link'
import { btn } from '../components/ui'
import { branding } from '../state/branding'
import { navigate } from '../state/router'
import { session } from '../state/session'
import { StatusLayout } from './status-pages'

export function LandingPage(): JSX.Element {
  const s = session.value
  useEffect(() => {
    if (s?.authenticated) {
      navigate('/admin', { replace: true })
    }
  }, [s?.authenticated])
  const studio = branding.value.studioName.trim()

  return (
    <StatusLayout
      eyebrow={studio || t('app.name')}
      title={t('landing.title')}
      action={
        <Link href="/admin/login" class={btn.secondary}>
          {t('landing.login')}
        </Link>
      }
    >
      <p>{studio ? t('landing.body', { studio }) : t('landing.bodyUnnamed')}</p>
    </StatusLayout>
  )
}
