/**
 * Native checkbox from the form-controls guideline, accent-filled when checked.
 * Put it in an `h-lh` flex wrapper next to its label so it centers on the first text line:
 *
 *   <div class="flex gap-3">
 *     <div class="flex h-lh items-center text-base/6 sm:text-sm/6"><Checkbox id=… name=… /></div>
 *     <div class="flex flex-col gap-1"><label for=… class={field.label}>…</label><p class={field.hint}>…</p></div>
 *   </div>
 */
import type { GenericEventHandler, InputHTMLAttributes, JSX, Ref } from 'preact'

export type CheckboxProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'role' | 'class' | 'className' | 'ref' | 'onChange'
> & {
  /** Called with the new checked state. */
  onChecked?: (checked: boolean) => void
  onChange?: GenericEventHandler<HTMLInputElement>
  testid?: string
  inputRef?: Ref<HTMLInputElement>
}

export function Checkbox({
  onChecked,
  onChange,
  testid,
  inputRef,
  ...rest
}: CheckboxProps): JSX.Element {
  return (
    <span class="group inline-grid size-5 grid-cols-1 sm:size-4">
      <input
        {...rest}
        ref={inputRef}
        type="checkbox"
        data-testid={testid}
        onChange={(e) => {
          onChange?.(e)
          onChecked?.(e.currentTarget.checked)
        }}
        class="col-start-1 row-start-1 appearance-none rounded-sm border border-line-strong bg-surface checked:border-accent-ui checked:bg-accent indeterminate:border-accent-ui indeterminate:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus disabled:border-line disabled:bg-sunken disabled:checked:bg-sunken dark:border-white/10 dark:bg-white/5 dark:checked:border-accent-ui dark:checked:bg-accent dark:indeterminate:border-accent-ui dark:indeterminate:bg-accent dark:disabled:border-white/5 dark:disabled:bg-white/10 dark:disabled:checked:bg-white/10 forced-colors:appearance-auto"
      />
      <svg
        viewBox="0 0 14 14"
        fill="none"
        aria-hidden="true"
        class="pointer-events-none col-start-1 row-start-1 size-7/8 self-center justify-self-center stroke-on-accent group-has-disabled:stroke-ink/25"
      >
        <path
          d="M3 8L6 11L11 3.5"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="group-not-has-checked:opacity-0"
        />
        <path
          d="M3 7H11"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          class="group-not-has-indeterminate:opacity-0"
        />
      </svg>
    </span>
  )
}
