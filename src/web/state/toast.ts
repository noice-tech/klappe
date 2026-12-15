/**
 * One toast at a time. `showToast(message)` replaces the current toast; it hides
 * after 4 s. Rendered by <ToastHost> (components/toast.tsx) in the app shell.
 */
import { signal } from '@preact/signals'

export type ToastTone = 'neutral' | 'danger'

export interface ToastState {
  id: number
  message: string
  tone: ToastTone
}

export const toast = signal<ToastState | null>(null)

let seq = 0
let timer: ReturnType<typeof setTimeout> | null = null

export const TOAST_MS = 4000

export function showToast(
  message: string,
  opts: { tone?: ToastTone; durationMs?: number } = {}
): void {
  if (timer) {
    clearTimeout(timer)
  }

  const id = ++seq
  toast.value = { id, message, tone: opts.tone ?? 'neutral' }
  timer = setTimeout(() => {
    if (toast.value?.id === id) {
      toast.value = null
    }

    timer = null
  }, opts.durationMs ?? TOAST_MS)
}

export function dismissToast(): void {
  if (timer) {
    clearTimeout(timer)
  }

  timer = null
  toast.value = null
}
