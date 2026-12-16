/**
 * Empty/status page pattern: left-aligned to the container edge, upper third —
 * slate, page title, one body sentence, one action. Used by the expired-link and not-found pages.
 */
import type { ComponentChildren, JSX } from 'preact'
import { useEffect } from 'preact/hooks'
import { t } from '../i18n'
import { Link } from '../components/link'
import { branding, pageTitle } from '../state/branding'
import { session } from '../state/session'
import { body, btnSm, container, slate, titlePage } from '../components/ui'

export function StatusLayout({
  testid,
  eyebrow,
  title,
  children,
  action
}: {
  testid?: string
  eyebrow: string
  title: string
  children: ComponentChildren
  action?: ComponentChildren
}): JSX.Element {
  const titleId = testid ? `${testid}-title` : undefined

  return (
    <div class={container}>
      <section
        class="flex flex-col items-start gap-6 pt-16 pb-24 sm:pt-24"
        data-testid={testid}
        aria-labelledby={titleId}
      >
        <div class="flex flex-col gap-2">
          <p class={slate}>{eyebrow}</p>
          <h1 id={titleId} class={titlePage}>
            {title}
          </h1>
        </div>
        <div
          class={`${body} flex max-w-[56ch] flex-col gap-2 text-pretty text-muted`}
        >
          {children}
        </div>
        {action}
      </section>
    </div>
  )
}

export function ExpiredPage({
  rateLimited = false
}: {
  rateLimited?: boolean
}): JSX.Element {
  useEffect(() => {
    pageTitle.value = t('expired.pageTitle')

    return () => {
      pageTitle.value = ''
    }
  }, [])
  const ownerName = branding.value.displayName.trim()
  const owner = session.value?.authenticated === true

  return (
    <StatusLayout
      testid="expired-page"
      eyebrow={t('expired.slate')}
      title={t('expired.title')}
      action={
        <Link href={owner ? '/admin' : '/'} class={btnSm.secondary}>
          {owner ? t('nav.dashboard') : t('notFound.home')}
        </Link>
      }
    >
      <p>
        {rateLimited
          ? t('expired.rateLimited')
          : ownerName
            ? t('expired.askOwnerNamed', { ownerName })
            : t('expired.askOwner')}
      </p>
    </StatusLayout>
  )
}

export function NotFoundPage(): JSX.Element {
  useEffect(() => {
    pageTitle.value = t('notFound.pageTitle')

    return () => {
      pageTitle.value = ''
    }
  }, [])

  return (
    <StatusLayout
      testid="not-found-page"
      eyebrow="404"
      title={t('notFound.title')}
      action={
        <Link href="/" class={btnSm.secondary}>
          {t('notFound.home')}
        </Link>
      }
    >
      <p>{t('notFound.body')}</p>
    </StatusLayout>
  )
}
