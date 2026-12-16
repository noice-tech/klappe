/**
 * Thin determinate progress bar / usage meter. Track `bg-track`, fill width from the
 * `--progress` CSS variable. Quota meters render only at 80% or more, always next to text — the
 * caller decides (see `showMeter`).
 */
import type { JSX } from 'preact'

export type ProgressTone =
  | 'running'
  | 'checking'
  | 'paused'
  | 'warning'
  | 'danger'

export interface ProgressBarProps {
  /** 0..1 */
  value: number
  /** Accessible name. */
  label: string
  /** Human-readable value for screen readers ("12 GB of 40 GB"). */
  valueText?: string
  /**
   * running → accent; checking/paused → muted; warning; danger. Legacy values still accepted:
   * "accent" = running, "muted" = checking, "success" = running.
   */
  tone?: ProgressTone | 'accent' | 'muted' | 'success'
  /** sm = h-1 (rows, meters), md = h-1.5 (overall upload bar). */
  size?: 'sm' | 'md'
  /** A meter (usage) instead of a task progress bar. */
  meter?: boolean
  class?: string
}

const tones: Record<NonNullable<ProgressBarProps['tone']>, string> = {
  running: 'bg-accent-ui',
  accent: 'bg-accent-ui',
  success: 'bg-accent-ui',
  checking: 'bg-muted/50',
  muted: 'bg-muted/50',
  paused: 'bg-muted/50',
  warning: 'bg-warning',
  danger: 'bg-danger'
}

/** Quota meters appear only at 80% or more. */
export function showMeter(fraction: number): boolean {
  return Number.isFinite(fraction) && fraction >= 0.8
}

/** Meter tone for a usage fraction: danger when full, warning from 80%. */
export function meterTone(fraction: number): 'warning' | 'danger' {
  return fraction >= 1 ? 'danger' : 'warning'
}

export function ProgressBar({
  value,
  label,
  valueText,
  tone = 'running',
  size = 'sm',
  meter = false,
  class: cls = ''
}: ProgressBarProps): JSX.Element {
  const v = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0

  return (
    <div
      role={meter ? 'meter' : 'progressbar'}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v * 100)}
      aria-valuetext={valueText}
      class={`w-full overflow-hidden rounded-full bg-track ${size === 'md' ? 'h-1.5' : 'h-1'} ${cls}`}
    >
      <div
        class={`h-full w-(--progress) rounded-full transition-[width] duration-300 ease-out ${tones[tone]}`}
        style={{ '--progress': `${(v * 100).toFixed(2)}%` }}
      />
    </div>
  )
}
