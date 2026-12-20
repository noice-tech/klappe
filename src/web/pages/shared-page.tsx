/** "/shared" — where guests land: the folders shared with them. */
import { useQuery } from '@tanstack/preact-query'
import type { JSX } from 'preact'
import { useEffect } from 'preact/hooks'
import { t } from '../i18n'
import { errorCodeOf, errorText } from '../lib/errors'
import { formatDate, formatDateTime, formatDay } from '../lib/format'
import { FieldError } from '../components/admin/new-folder-dialog'
import { Badge } from '../components/badge'
import { Delayed } from '../components/delayed'
import { Link } from '../components/link'
import {
  btnSm,
  container,
  credit,
  divided,
  focusRing,
  page,
  titlePage
} from '../components/ui'
import { sharedFoldersQuery } from '../queries/people'
import { branding, pageTitle } from '../state/branding'
import { navigate } from '../state/router'
import { isTeam, loginUrl, session } from '../state/session'

export function SharedPage(): JSX.Element {
  const s = session.value
  const guest = s?.authenticated === true && !isTeam()

  const {
    data: folders,
    error,
    refetch
  } = useQuery({ ...sharedFoldersQuery(), enabled: guest })

  useEffect(() => {
    pageTitle.value = t('shared.title')

    return () => {
      pageTitle.value = ''
    }
  }, [])

  useEffect(() => {
    if (s && !guest) {
      navigate(s.authenticated ? '/admin' : loginUrl(), { replace: true })
    }
  }, [s, guest])

  if (!guest) {
    return <div class="py-24" aria-busy="true" />
  }

  const ownerName = branding.value.displayName.trim()

  return (
    <div class={container}>
      <div class={page}>
        <h1 class={titlePage}>{t('shared.title')}</h1>
        {error && (
          <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
            <FieldError>{errorText(errorCodeOf(error))}</FieldError>
            <button
              type="button"
              class={btnSm.secondary}
              onClick={() => void refetch()}
            >
              {t('common.retry')}
            </button>
          </div>
        )}
        {folders ? (
          folders.length === 0 ? (
            <p class={credit} data-testid="shared-empty">
              {t('shared.empty')}
            </p>
          ) : (
            <ul
              role="list"
              aria-label={t('shared.title')}
              class={`${divided} border-b`}
            >
              {folders.map((f) => (
                <li
                  key={f.sharePath}
                  class="relative flex flex-col py-3 hover:bg-hover"
                  data-testid="shared-folder"
                >
                  <p class="flex flex-wrap items-center gap-x-2 text-base/6 font-medium text-ink sm:text-sm/6">
                    <Link
                      href={f.sharePath}
                      class={`min-w-0 rounded-sm [overflow-wrap:anywhere] after:absolute after:inset-0 ${focusRing}`}
                    >
                      {f.name}
                    </Link>
                    {f.role === 'view' && (
                      <Badge>{t('sharing.roleLabel.view')}</Badge>
                    )}
                  </p>
                  <p class={credit}>
                    {ownerName && `${t('shared.by', { ownerName })} · `}
                    <time
                      dateTime={new Date(f.lastActivityAt).toISOString()}
                      title={formatDateTime(f.lastActivityAt)}
                    >
                      {t('dashboard.updated', {
                        date: formatDay(f.lastActivityAt)
                      })}
                    </time>
                    {' · '}
                    {f.expiresAt === null
                      ? t('share.expiresNever')
                      : t('share.expiresOn', { date: formatDate(f.expiresAt) })}
                  </p>
                </li>
              ))}
            </ul>
          )
        ) : (
          !error && (
            <Delayed>
              <p class={credit} data-testid="loading">
                {t('common.loading')}
              </p>
            </Delayed>
          )
        )}
      </div>
    </div>
  )
}
