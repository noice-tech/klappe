/**
 * Expiry choice: 7 / 30 / 90 days, a custom date, or never. Used by the New folder dialog and the
 * owner bar. The value is converted to an ExpiryInput with `toExpiryInput`.
 */
import type { JSX } from 'preact'
import { useId } from 'preact/hooks'
import type { ExpiryInput } from '../../shared/schemas'
import { t } from '../i18n'
import { endOfLocalDay, formatDateFull, toDateInputValue } from '../lib/format'
import { Icon } from './icon'
import { Select } from './select'
import { field } from './ui'

export type ExpiryChoice = '7' | '30' | '90' | 'custom' | 'never'

export interface ExpiryValue {
  choice: ExpiryChoice
  /** "YYYY-MM-DD" when choice = custom. */
  date: string
}

const DAY_MS = 86_400_000

/** Initial value from a default number of days (settings) — 7/30/90 map to presets, others to a date. */
export function expiryFromDefaultDays(days: number | null): ExpiryValue {
  if (days === null) {
    return { choice: 'never', date: toDateInputValue(Date.now() + 30 * DAY_MS) }
  }

  if (days === 7 || days === 30 || days === 90) {
    return {
      choice: String(days) as ExpiryChoice,
      date: toDateInputValue(Date.now() + days * DAY_MS)
    }
  }

  return {
    choice: 'custom',
    date: toDateInputValue(Date.now() + days * DAY_MS)
  }
}

/** null + error key when the custom date is missing or not in the future. */
export function toExpiryInput(
  v: ExpiryValue
):
  | { input: ExpiryInput }
  | { error: 'newFolder.dateRequired' | 'newFolder.dateInPast' } {
  switch (v.choice) {
    case 'never':
      return { input: { kind: 'never' } }
    case 'custom': {
      const at = endOfLocalDay(v.date)

      if (at === null) {
        return { error: 'newFolder.dateRequired' }
      }

      if (at <= Date.now()) {
        return { error: 'newFolder.dateInPast' }
      }

      return { input: { kind: 'date', at } }
    }

    default:
      return { input: { kind: 'days', days: Number(v.choice) } }
  }
}

export interface ExpiryFieldsProps {
  value: ExpiryValue
  onChange: (v: ExpiryValue) => void
  selectTestId: string
  dateTestId: string
  error?: string | null
  label?: string
  disabled?: boolean
  /**
   * stack (default): label above, controls full width (dialogs).
   * inline: label left of the select on one line (owner strip); pair with `selectClass="w-48"`.
   */
  layout?: 'stack' | 'inline'
  /** Wrapper width class of the select (default `w-full` in stack, `w-48` inline). */
  selectClass?: string
  /** `name` attribute of the select (form-controls: every control has a name). */
  name?: string
}

/**
 * Expiry select (+ native date input for "Custom date…", inline after the select, wrapping as one
 * group) and a full-date read-back in the UI locale ("Expires on Friday, 15 January 2027.").
 */
export function ExpiryFields({
  value,
  onChange,
  selectTestId,
  dateTestId,
  error,
  label,
  disabled,
  layout = 'stack',
  selectClass,
  name = 'expiry'
}: ExpiryFieldsProps): JSX.Element {
  const id = useId()
  const errId = `${id}-err`
  const echoId = `${id}-echo`
  const today = toDateInputValue(Date.now())
  const custom = value.choice === 'custom'
  const at = custom ? endOfLocalDay(value.date) : null
  const inline = layout === 'inline'

  return (
    <div
      class={
        inline ? 'flex flex-wrap items-center gap-x-3 gap-y-2' : field.group
      }
    >
      <label class={field.label} for={`${id}-sel`}>
        {label ?? t('newFolder.expiry')}
      </label>
      <div
        class={`flex flex-wrap items-center gap-2 ${inline ? '' : 'w-full'}`}
      >
        <Select
          id={`${id}-sel`}
          name={name}
          class={
            selectClass ??
            (inline ? 'w-48' : custom ? 'min-w-0 flex-1 basis-48' : 'w-full')
          }
          value={value.choice}
          disabled={disabled}
          testid={selectTestId}
          onValue={(v) => onChange({ ...value, choice: v as ExpiryChoice })}
        >
          <option value="7">{t('expiry.days', { days: 7 })}</option>
          <option value="30">{t('expiry.days', { days: 30 })}</option>
          <option value="90">{t('expiry.days', { days: 90 })}</option>
          <option value="custom">{t('expiry.custom')}</option>
          <option value="never">{t('expiry.never')}</option>
        </Select>
        {custom && (
          <input
            id={`${id}-date`}
            name={`${name}-date`}
            type="date"
            class={
              inline
                ? field.input.replace('w-full', 'w-44')
                : `${field.input} min-w-0 flex-1 basis-40`
            }
            min={today}
            value={value.date}
            disabled={disabled}
            required
            data-testid={dateTestId}
            aria-label={t('expiry.date')}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? errId : at !== null ? echoId : undefined}
            onInput={(e) => onChange({ ...value, date: e.currentTarget.value })}
          />
        )}
      </div>
      {custom && at !== null && !error && (
        <p id={echoId} class={`${field.hint} ${inline ? 'basis-full' : ''}`}>
          {t('expiry.dateEcho', { date: formatDateFull(at) })}
        </p>
      )}
      {error && (
        <p
          id={errId}
          class={`${field.error} ${inline ? 'basis-full' : ''}`}
          role="alert"
        >
          <Icon name="exclamation-triangle" class="fill-danger" />
          {error}
        </p>
      )}
    </div>
  )
}
