/**
 * Modal dialog on the native <dialog> element: showModal() renders it in the top
 * layer (outside #app, like a portal) and makes the rest of the page inert.
 * Structure: title → description (muted) → children → optional `actions` row (mobile: stacked,
 * the primary — last in DOM — on top and full width). One primary per dialog.
 * Mount it only while open: `{open && <Dialog …/>}`. Focus moves to the first `[data-autofocus]`
 * element (or the first control), Tab is trapped inside, Esc closes, and focus returns to the
 * element that opened it — or, when that element is gone (its row was deleted), to `fallbackFocus`.
 */
import type {
  ComponentChildren,
  JSX,
  TargetedKeyboardEvent,
  TargetedMouseEvent
} from 'preact'
import { useEffect, useId, useLayoutEffect, useRef } from 'preact/hooks'
import { body, dialogActions, dialogTitle, floating } from './ui'

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.offsetParent !== null || el === document.activeElement
  )
}

export interface DialogProps {
  title: string
  onClose: () => void
  children?: ComponentChildren
  /** Short text under the title (also used as aria-describedby). */
  description?: string
  /** Close on Esc / backdrop click (default true). Set false while a request is running. */
  dismissible?: boolean
  /** Clicking the backdrop closes (default false: forms should not lose input by a stray click). */
  closeOnBackdrop?: boolean
  size?: 'sm' | 'md' | 'lg'
  /** Action buttons, in DOM order Cancel … Primary. Rendered in the standard action row. */
  actions?: ComponentChildren
  testid?: string
  /** Alert dialogs (confirmations) get role="alertdialog". */
  role?: 'dialog' | 'alertdialog'
  /** Where focus goes on close when the opener no longer exists (e.g. a section heading). */
  fallbackFocus?: () => HTMLElement | null | undefined
}

/**
 * Move focus to `target` when focus was lost (it sits on <body>), e.g. because the focused control
 * was removed with its row. Runs after the current render so removals of the same commit are seen.
 * Elements that are not focusable by default get tabIndex=-1.
 */
export function restoreLostFocus(
  target: () => HTMLElement | null | undefined
): void {
  setTimeout(() => {
    const active = document.activeElement

    if (active && active !== document.body && active.isConnected) {
      return
    }

    const el = target()

    if (!el || !el.isConnected) {
      return
    }

    if (el.tabIndex < 0 && !el.hasAttribute('tabindex')) {
      el.tabIndex = -1
    }

    el.focus()
  }, 0)
}

export function Dialog(props: DialogProps): JSX.Element {
  const {
    title,
    onClose,
    children,
    description,
    dismissible = true,
    closeOnBackdrop = false,
    size = 'md',
    testid,
    role = 'dialog',
    actions
  } = props

  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descId = useId()
  const closeRef = useRef(onClose)
  closeRef.current = onClose
  const dismissRef = useRef(dismissible)
  dismissRef.current = dismissible
  const fallbackRef = useRef(props.fallbackFocus)
  fallbackRef.current = props.fallbackFocus
  /** Set while unmounting: the "close" event that follows is ours, not the browser's. */
  const unmounting = useRef(false)

  useLayoutEffect(() => {
    const d = ref.current

    if (!d) {
      return
    }

    const opener = document.activeElement as HTMLElement | null

    if (!d.open) {
      d.showModal()
    }

    const target =
      d.querySelector<HTMLElement>('[data-autofocus]') ?? focusables(d)[0]

    target?.focus()

    return () => {
      unmounting.current = true

      if (d.open) {
        d.close()
      }

      if (opener && opener.isConnected) {
        opener.focus()
      }

      // The opener may be gone, or be removed in this same render (a deleted row): fall back.
      restoreLostFocus(() =>
        opener && opener.isConnected ? opener : fallbackRef.current?.()
      )
    }
  }, [])

  useEffect(() => {
    const d = ref.current

    if (!d) {
      return
    }

    const onCancel = (e: Event) => {
      e.preventDefault()

      if (dismissRef.current) {
        closeRef.current()
      }
    }

    // The browser can close a modal dialog without a cancelable "cancel" (Chromium close watchers:
    // a second Esc without user activation in between). The component is still mounted, so keep
    // state and DOM in step: report the close, or — while it must stay open — open it again.
    const onNativeClose = () => {
      if (unmounting.current || !d.isConnected) {
        return
      }

      if (dismissRef.current) {
        closeRef.current()

        return
      }

      try {
        d.showModal()

        const target =
          d.querySelector<HTMLElement>('[data-autofocus]') ?? focusables(d)[0]

        target?.focus()
      } catch (err) {
        console.error('could not reopen dialog', err)
      }
    }

    d.addEventListener('cancel', onCancel)
    d.addEventListener('close', onNativeClose)

    return () => {
      d.removeEventListener('cancel', onCancel)
      d.removeEventListener('close', onNativeClose)
    }
  }, [])

  const onKeyDown = (e: TargetedKeyboardEvent<HTMLDialogElement>) => {
    if (e.key !== 'Tab') {
      return
    }

    const d = ref.current

    if (!d) {
      return
    }

    const items = focusables(d)

    if (items.length === 0) {
      e.preventDefault()

      return
    }

    const first = items[0]!
    const last = items[items.length - 1]!
    const active = document.activeElement

    if (e.shiftKey && (active === first || !d.contains(active))) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && (active === last || !d.contains(active))) {
      e.preventDefault()
      first.focus()
    }
  }

  const onClick = (e: TargetedMouseEvent<HTMLDialogElement>) => {
    // A click on the ::backdrop targets the <dialog> itself (the content wrapper covers the box).
    if (e.target === ref.current && closeOnBackdrop && dismissible) {
      onClose()
    }
  }

  const width =
    size === 'sm' ? 'max-w-sm' : size === 'lg' ? 'max-w-2xl' : 'max-w-md'

  return (
    <dialog
      ref={ref}
      role={role}
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      data-testid={testid}
      class={`m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] ${width} overflow-y-auto text-ink ${floating}`}
      onKeyDown={onKeyDown}
      onClick={onClick}
    >
      {/* The wrapper covers the whole box, so a click that targets <dialog> itself is the backdrop. */}
      <div class="p-5 sm:p-6">
        <div class="flex flex-col gap-2">
          <h2 id={titleId} class={dialogTitle}>
            {title}
          </h2>
          {description && (
            <p id={descId} class={`${body} text-muted text-pretty`}>
              {description}
            </p>
          )}
        </div>
        {children != null && children !== false && children !== '' && (
          <div class="pt-4">{children}</div>
        )}
        {actions && <div class={dialogActions}>{actions}</div>}
      </div>
    </dialog>
  )
}
