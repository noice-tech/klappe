/**
 * Toast host: bottom center on mobile, bottom right from sm; above the mobile
 * Download all bar (z-60). The live region is always in the DOM so screen readers announce changes.
 */
import type { JSX } from 'preact'
import { toast } from '../state/toast'
import { Icon } from './icon'

export function ToastHost(): JSX.Element {
  const cur = toast.value

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      class="pointer-events-none fixed inset-x-4 bottom-4 z-60 flex justify-center sm:inset-x-auto sm:right-6 sm:bottom-6"
    >
      {cur && (
        <p
          key={cur.id}
          data-testid="toast"
          data-tone={cur.tone}
          class="pointer-events-auto flex max-w-md items-start gap-2 rounded-control bg-ink px-4 py-3 text-base/6 text-paper text-pretty shadow-lg sm:text-sm/6 dark:bg-surface dark:text-ink dark:shadow-none dark:inset-ring dark:inset-ring-white/10"
        >
          {cur.tone === 'danger' && (
            <Icon name="exclamation-triangle" class="fill-current" />
          )}
          {cur.message}
        </p>
      )}
    </div>
  )
}
