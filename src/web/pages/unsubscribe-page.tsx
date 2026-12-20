/**
 * "/unsubscribe#token=<token>" — where the link in an email about new files leads, signed in or not. Opening
 * it changes nothing, because mail scanners open links too: only the button unsubscribes.
 */
import type { JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { t } from '../i18n'
import { api } from '../lib/api-client'
import { errorCodeOf, errorText } from '../lib/errors'
import { FieldError } from '../components/admin/new-folder-dialog'
import { btn } from '../components/ui'
import { branding, pageTitle } from '../state/branding'
import { StatusLayout } from './status-pages'

export function UnsubscribePage(): JSX.Element {
  const [state, setState] = useState<'ask' | 'busy' | 'done'>('ask')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    pageTitle.value = t('unsubscribe.title')

    return () => {
      pageTitle.value = ''
    }
  }, [])

  const unsubscribe = async () => {
    setState('busy')
    setError(null)

    try {
      await api.unsubscribe(
        new URLSearchParams(location.hash.slice(1)).get('token') ?? ''
      )
      setState('done')
    } catch (e) {
      const code = errorCodeOf(e)
      setError(
        code === 'INVALID_TOKEN' ? t('unsubscribe.invalid') : errorText(code)
      )
      setState('ask')
    }
  }

  return (
    <StatusLayout
      testid="unsubscribe-page"
      eyebrow={branding.value.displayName.trim() || t('app.name')}
      title={t('unsubscribe.title')}
      action={
        state !== 'done' && (
          <div class="flex flex-col items-start gap-4">
            {error && <FieldError>{error}</FieldError>}
            <button
              type="button"
              class={btn.primary}
              onClick={unsubscribe}
              disabled={state === 'busy'}
              aria-busy={state === 'busy'}
              data-testid="unsubscribe"
            >
              {t(state === 'busy' ? 'common.working' : 'unsubscribe.button')}
            </button>
          </div>
        )
      }
    >
      {state === 'done' ? (
        <div class="flex flex-col gap-2" role="status">
          <p class="text-ink">{t('unsubscribe.done')}</p>
          <p>{t('unsubscribe.back')}</p>
        </div>
      ) : (
        <p>{t('unsubscribe.body')}</p>
      )}
    </StatusLayout>
  )
}
