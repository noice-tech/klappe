/**
 * Root component + tiny router. Routes are decided from the `pathname`
 * signal; share links are recognised with parseSharePath() (the code is the only credential).
 */
import { QueryClientProvider } from '@tanstack/preact-query'
import type { JSX } from 'preact'
import {
  ACCOUNT_PATH,
  INVITE_PATH,
  SHARED_PATH,
  SIGN_IN_LINK_PATH,
  TEAM_PATH,
  UNSUBSCRIBE_PATH
} from '../shared/constants'
import { parseSharePath } from '../shared/slug'
import { t } from './i18n'
import { Header, LangSwitch } from './components/header'
import { ToastHost } from './components/toast'
import { container, credit, focusRing } from './components/ui'
import { AccountPage } from './pages/account-page'
import { DashboardPage } from './pages/dashboard-page'
import { InvitePage } from './pages/invite-page'
import { LandingPage } from './pages/landing-page'
import { LoginPage } from './pages/login-page'
import { SettingsPage } from './pages/settings-page'
import { SharePage } from './pages/share-page'
import { SharedPage } from './pages/shared-page'
import { SignInLinkPage } from './pages/sign-in-link-page'
import { NotFoundPage } from './pages/status-pages'
import { TeamPage } from './pages/team-page'
import { UnsubscribePage } from './pages/unsubscribe-page'
import { queryClient } from './queries/client'
import { pathname } from './state/router'

function normalize(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path
}

function Route(): JSX.Element {
  const path = normalize(pathname.value)

  if (path === '/') {
    return <LandingPage />
  }

  if (path === '/admin') {
    return <DashboardPage />
  }

  if (path === '/admin/login') {
    return <LoginPage />
  }

  if (path === '/admin/settings') {
    return <SettingsPage />
  }

  if (path === TEAM_PATH) {
    return <TeamPage />
  }

  if (path === ACCOUNT_PATH) {
    return <AccountPage />
  }

  if (path === SHARED_PATH) {
    return <SharedPage />
  }

  if (path === INVITE_PATH) {
    return <InvitePage />
  }

  if (path === SIGN_IN_LINK_PATH) {
    return <SignInLinkPage />
  }

  if (path === UNSUBSCRIBE_PATH) {
    return <UnsubscribePage />
  }

  if (!path.startsWith('/admin/')) {
    const share = parseSharePath(path)

    if (share) {
      return <SharePage key={share.code} code={share.code} />
    }
  }

  return <NotFoundPage />
}

export function App(): JSX.Element {
  return (
    <div class="flex min-h-dvh flex-col">
      <a
        href="#main"
        class={`sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-4 focus:z-50 focus:rounded-control focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:text-ink ${focusRing}`}
      >
        {t('app.skipToContent')}
      </a>
      <Header />
      <main id="main" class="flex-1 focus:outline-none" tabIndex={-1}>
        <QueryClientProvider client={queryClient}>
          <Route />
        </QueryClientProvider>
      </main>
      <footer class="border-t border-line">
        <div
          class={`${container} flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-6`}
        >
          <p class={credit}>{t('app.footer')}</p>
          <LangSwitch />
        </div>
      </footer>
      <ToastHost />
    </div>
  )
}
