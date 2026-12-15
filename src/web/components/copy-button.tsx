/**
 * Copies text and confirms inline for two seconds: the icon becomes `check` and the
 * label "Copied" / "Kopiert", announced politely. The button keeps its width (both labels share
 * one grid cell). A failed copy shows a toast instead of a long in-button message.
 */
import type { JSX, Ref } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { t } from '../i18n'
import { copyText } from '../lib/clipboard'
import { showToast } from '../state/toast'
import { Icon, type IconName } from './icon'
import { btn, btnLead, btnSmLead, touchTarget } from './ui'

export interface CopyButtonProps {
  text: () => string
  /** Visible label (default "Copy link"). */
  label?: string
  testid?: string
  /**
   * primary | secondary | ghost; "icon" = icon-only button (needs `ariaLabel` or `label`).
   * Legacy "small" = secondary + size sm.
   */
  variant?: 'primary' | 'secondary' | 'ghost' | 'icon' | 'small'
  /** md = 36px (default), sm = 28px (inline row/form actions). */
  size?: 'md' | 'sm'
  /** Leading icon at rest (default `link`). */
  icon?: IconName
  buttonRef?: Ref<HTMLButtonElement>
  autofocus?: boolean
  /** Accessible name when the visible label is short or absent (e.g. "Copy link to Meyer Imagefilm"). */
  ariaLabel?: string
  class?: string
}

export function CopyButton({
  text,
  label,
  testid,
  variant = 'secondary',
  size = 'md',
  icon = 'link',
  buttonRef,
  autofocus,
  ariaLabel,
  class: cls = ''
}: CopyButtonProps): JSX.Element {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (timer.current) {
        clearTimeout(timer.current)
      }
    },
    []
  )

  const onClick = async () => {
    const ok = await copyText(text())

    if (timer.current) {
      clearTimeout(timer.current)
    }

    if (!ok) {
      setCopied(false)
      showToast(t('common.copyFailed'), { tone: 'danger' })

      return
    }

    setCopied(true)
    timer.current = setTimeout(() => setCopied(false), 2000)
  }

  const idle = label ?? t('common.copyLink')
  const done = t('common.copied')
  const shownIcon: IconName = copied ? 'check' : icon

  if (variant === 'icon') {
    const name = copied ? done : (ariaLabel ?? idle)

    return (
      <button
        type="button"
        ref={buttonRef}
        class={`${btn.icon} ${cls}`}
        onClick={onClick}
        data-testid={testid}
        data-autofocus={autofocus ? '' : undefined}
        data-state={copied ? 'copied' : 'idle'}
        aria-label={name}
        title={name}
      >
        <span class={touchTarget} aria-hidden="true" />
        <Icon name={shownIcon} class={copied ? 'fill-success' : ''} />
        <span class="sr-only" aria-live="polite">
          {copied ? done : ''}
        </span>
      </button>
    )
  }

  const tone = variant === 'small' ? 'secondary' : variant
  const sm = size === 'sm' || variant === 'small'
  const classes = sm ? btnSmLead[tone] : btnLead[tone]

  return (
    <button
      type="button"
      ref={buttonRef}
      class={`${classes} ${cls}`}
      onClick={onClick}
      data-testid={testid}
      data-autofocus={autofocus ? '' : undefined}
      aria-label={copied ? undefined : ariaLabel}
      data-state={copied ? 'copied' : 'idle'}
    >
      {sm && <span class={touchTarget} aria-hidden="true" />}
      <Icon name={shownIcon} />
      <span class="inline-grid">
        <span
          class={`col-start-1 row-start-1 ${copied ? 'invisible' : ''}`}
          aria-hidden={copied ? 'true' : undefined}
        >
          {idle}
        </span>
        <span
          class={`col-start-1 row-start-1 ${copied ? '' : 'invisible'}`}
          aria-hidden={copied ? undefined : 'true'}
          aria-live="polite"
        >
          {copied ? done : ''}
        </span>
        {/* Width reservation for "Copied" while idle (the live span above is empty then). */}
        <span class="invisible col-start-1 row-start-1" aria-hidden="true">
          {done}
        </span>
      </span>
    </button>
  )
}
