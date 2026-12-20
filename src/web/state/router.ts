/**
 * Tiny router: the current location lives in signals, `navigate()` pushes history entries, and
 * `popstate` keeps the signals in sync. A page can install a leave guard (e.g. while uploads are
 * running) that asks before an in-app navigation unmounts it.
 */
import { signal } from '@preact/signals'

export const pathname = signal(location.pathname)
export const search = signal(location.search)

type LeaveGuard = () => string | null

let leaveGuard: LeaveGuard | null = null
let currentUrl = location.pathname + location.search + location.hash

/** Install a guard that returns a confirmation question while leaving would lose work. Returns an uninstaller. */
export function setLeaveGuard(guard: LeaveGuard): () => void {
  leaveGuard = guard

  return () => {
    if (leaveGuard === guard) {
      leaveGuard = null
    }
  }
}

function confirmLeave(): boolean {
  const question = leaveGuard?.()

  return !question || window.confirm(question)
}

function sync(): void {
  pathname.value = location.pathname
  search.value = location.search
  currentUrl = location.pathname + location.search + location.hash
}

export interface NavigateOptions {
  replace?: boolean
  /** Skip the leave guard (used after the page itself decided to leave, e.g. folder deleted). */
  force?: boolean
}

export function navigate(to: string, opts: NavigateOptions = {}): void {
  const target = new URL(to, location.href)

  if (target.origin !== location.origin) {
    location.assign(target.href)

    return
  }

  const next = target.pathname + target.search + target.hash

  if (next === currentUrl) {
    return
  }

  if (!opts.force && target.pathname !== location.pathname && !confirmLeave()) {
    return
  }

  if (opts.replace) {
    history.replaceState(null, '', next)
  } else {
    history.pushState(null, '', next)
  }

  sync()

  if (!opts.replace) {
    window.scrollTo(0, 0)
  }
}

window.addEventListener('popstate', () => {
  const next = location.pathname + location.search + location.hash

  if (
    new URL(next, location.href).pathname !==
      new URL(currentUrl, location.href).pathname &&
    !confirmLeave()
  ) {
    // EXTERNAL: popstate cannot be cancelled; push the page we stay on back on top.
    history.pushState(null, '', currentUrl)

    return
  }

  sync()
})

/** Only paths on this site are accepted as redirect targets, judged after the browser's own URL parsing. */
export function safeNextPath(value: string | null): string | null {
  if (!value?.startsWith('/')) {
    return null
  }

  try {
    const target = new URL(value, location.origin)

    return target.origin === location.origin
      ? target.pathname + target.search + target.hash
      : null
  } catch {
    return null
  }
}
