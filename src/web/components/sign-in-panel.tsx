/** The panel on the paper that every sign-in step uses: logo, slate, title, then the step itself. */
import type { ComponentChildren, JSX } from 'preact'
import { t } from '../i18n'
import { branding } from '../state/branding'
import { Link } from './link'
import { btnSm, panel, slate, titlePage } from './ui'

export function SignInShell({
  children
}: {
  children: ComponentChildren
}): JSX.Element {
  return (
    <div class="flex flex-col items-center gap-4 px-4 pt-[12dvh] pb-16">
      {children}
      <Link href="/" class={btnSm.ghost}>
        {t('login.back')}
      </Link>
    </div>
  )
}

export function SignInPanel({
  children
}: {
  children: ComponentChildren
}): JSX.Element {
  const b = branding.value

  return (
    <SignInShell>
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
          <h1 class={`${titlePage} [overflow-wrap:anywhere]`}>
            {b.displayName.trim() || t('app.name')}
          </h1>
        </div>
        {children}
      </div>
    </SignInShell>
  )
}
