/**
 * Native <select> with the form-controls chevron: 36px like inputs, follows the OS
 * scheme (html has `scheme-light-dark`). Pass <option> children; all other props go to <select>
 * (id, name, value, disabled, aria-*, data-testid via `testid`).
 */
import type {
  ComponentChildren,
  GenericEventHandler,
  JSX,
  Ref,
  SelectHTMLAttributes
} from 'preact'
import { field } from './ui'

export type SelectProps = Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  'role' | 'multiple' | 'size' | 'class' | 'className' | 'ref' | 'onChange'
> & {
  children: ComponentChildren
  /** Called with the new value. */
  onValue?: (value: string) => void
  /** Raw change handler (alternative to onValue). */
  onChange?: GenericEventHandler<HTMLSelectElement>
  /** Classes for the wrapper (width: `w-full`, `w-48`, `max-w-md`…). Default `w-full`. */
  class?: string
  testid?: string
  invalid?: boolean
  selectRef?: Ref<HTMLSelectElement>
}

export function Select({
  children,
  onValue,
  onChange,
  class: cls = 'w-full',
  testid,
  invalid,
  selectRef,
  ...rest
}: SelectProps): JSX.Element {
  return (
    <span class={`inline-grid grid-cols-[1fr_--spacing(8)] ${cls}`}>
      <select
        {...rest}
        ref={selectRef}
        class={field.select}
        data-testid={testid}
        aria-invalid={invalid ? 'true' : rest['aria-invalid']}
        onChange={(e) => {
          onChange?.(e)
          onValue?.(e.currentTarget.value)
        }}
      >
        {children}
      </select>
      <svg
        viewBox="0 0 8 5"
        width="8"
        height="5"
        fill="none"
        aria-hidden="true"
        class="pointer-events-none col-start-2 row-start-1 place-self-center stroke-muted"
      >
        <path d="M.5.5 4 4 7.5.5" />
      </svg>
    </span>
  )
}
