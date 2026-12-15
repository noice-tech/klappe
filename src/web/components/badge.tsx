/**
 * Small status badge: no uppercase, no accent, no border. Tones carry one meaning
 * each: warning = needs attention, danger = expired/failed/full, success = done, neutral = info
 * ("renamed", "Never").
 */
import type { ComponentChildren, JSX } from 'preact'
import { Icon, type IconName } from './icon'
import { badge } from './ui'

export type BadgeTone = 'neutral' | 'warning' | 'danger' | 'success'

export interface BadgeProps {
  tone?: BadgeTone
  /** Optional leading Micro icon (colored like the text). */
  icon?: IconName
  children: ComponentChildren
  class?: string
  testid?: string
  title?: string
}

const iconFill: Record<BadgeTone, string> = {
  neutral: 'fill-muted',
  warning: 'fill-warning',
  danger: 'fill-danger',
  success: 'fill-success'
}

export function Badge({
  tone = 'neutral',
  icon,
  children,
  class: cls = '',
  testid,
  title
}: BadgeProps): JSX.Element {
  return (
    <span
      class={`${badge.base} ${badge[tone]} ${icon ? 'pr-1.5 pl-0.5' : 'px-1.5'} ${cls}`}
      data-testid={testid}
      title={title}
    >
      {icon && <Icon name={icon} class={iconFill[tone]} />}
      {children}
    </span>
  )
}
