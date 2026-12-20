/**
 * App header: logo or display name (links home) · owner navigation. LangSwitch (EN · DE) sits
 * in the footer.
 * Nav of signed-in people (guests: the folders shared with them and their account): text links + Sign out from `lg`; below `lg` a `bars-3` toggle opens a disclosure
 * panel under the header row. The nav element (and its single `logout-button`) is the same
 * element in both layouts; only CSS moves it.
 */
import type { JSX } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { ACCOUNT_PATH, SHARED_PATH } from '../../shared/constants'
import { lang, setLang, t, type Lang } from '../i18n'
import { branding } from '../state/branding'
import { navigate, pathname } from '../state/router'
import { isOwner, isTeam, logout, session } from '../state/session'
import { IconButton } from './icon-button'
import { Link } from './link'
import { btnSm, container, focusRing } from './ui'

export function LangSwitch(): JSX.Element {
  const current = lang.value

  const item = (l: Lang) => (
    <button
      type="button"
      lang={l}
      aria-pressed={current === l}
      aria-label={t(l === 'de' ? 'lang.deName' : 'lang.enName')}
      onClick={() => setLang(l)}
      class={`rounded-sm px-1 py-1 ${current === l ? 'text-ink' : 'text-muted hover:text-ink'} ${focusRing}`}
    >
      {t(l === 'de' ? 'lang.de' : 'lang.en')}
    </button>
  )

  return (
    <div
      role="group"
      aria-label={t('lang.switchLabel')}
      data-testid="lang-switch"
      data-lang={current}
      class="flex items-center gap-0.5 text-sm font-medium"
    >
      {item('en')}
      <span class="text-muted" aria-hidden="true">
        ·
      </span>
      {item('de')}
    </div>
  )
}

export function Header(): JSX.Element {
  const b = branding.value
  const signedIn = session.value?.authenticated === true
  const team = isTeam()
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const name = b.displayName.trim()
  const path = pathname.value

  useEffect(() => setOpen(false), [path])

  const onLogout = async () => {
    setBusy(true)

    try {
      await logout()
    } catch {
    } finally {
      setBusy(false)
      setOpen(false)
    }

    if (
      pathname.value.startsWith('/admin') ||
      pathname.value === ACCOUNT_PATH ||
      pathname.value === SHARED_PATH
    ) {
      navigate('/admin/login', { replace: true, force: true })
    }
  }

  const current = (href: string) =>
    path === href || path === `${href}/` ? ('page' as const) : undefined

  const navItem = `${focusRing} rounded-sm font-medium text-muted hover:text-ink aria-[current=page]:text-ink max-lg:py-3 max-lg:text-base lg:text-sm`

  return (
    <header class="border-b border-line">
      <div class={`${container} flex flex-wrap items-center gap-x-6`}>
        <Link
          href="/"
          aria-label={t('nav.home')}
          class={`flex h-14 min-w-0 items-center gap-2.5 rounded-sm ${focusRing}`}
        >
          {b.logoUrl ? (
            <img
              src={b.logoUrl}
              alt=""
              class="h-7 w-auto max-w-40 object-contain"
            />
          ) : null}
          {(!b.logoUrl || name) && (
            <span class="truncate text-base font-semibold text-ink">
              {name || t('app.name')}
            </span>
          )}
        </Link>
        <div class="ml-auto flex h-14 items-center gap-4">
          {signedIn && (
            <IconButton
              icon={open ? 'x-mark' : 'bars-3'}
              label={t('nav.menu')}
              class="-mr-2 lg:hidden"
              aria-expanded={open}
              aria-controls="owner-nav"
              onClick={() => setOpen(!open)}
            />
          )}
        </div>
        {signedIn && (
          <nav
            id="owner-nav"
            aria-label={t('nav.label')}
            class={`flex max-lg:order-last max-lg:basis-full max-lg:flex-col max-lg:border-t max-lg:border-line max-lg:pb-2 lg:items-center lg:gap-6 ${open ? '' : 'max-lg:hidden'}`}
          >
            <Link
              href={team ? '/admin' : SHARED_PATH}
              class={navItem}
              aria-current={current(team ? '/admin' : SHARED_PATH)}
            >
              {t(team ? 'nav.dashboard' : 'nav.shared')}
            </Link>
            {isOwner() && (
              <Link
                href="/admin/settings"
                class={navItem}
                aria-current={current('/admin/settings')}
              >
                {t('nav.settings')}
              </Link>
            )}
            <Link
              href={ACCOUNT_PATH}
              class={navItem}
              aria-current={current(ACCOUNT_PATH)}
            >
              {t('nav.account')}
            </Link>
            <button
              type="button"
              class={`${btnSm.ghost} max-lg:justify-start max-lg:px-0 max-lg:py-3 max-lg:hover:bg-transparent lg:-ml-2`}
              onClick={onLogout}
              disabled={busy}
              data-testid="logout-button"
            >
              {t('nav.logout')}
            </button>
          </nav>
        )}
      </div>
    </header>
  )
}
