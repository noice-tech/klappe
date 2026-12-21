/** A checkbox with its label and a sentence that explains it. */
import type { ComponentChildren, JSX } from 'preact'
import { useId } from 'preact/hooks'
import { Checkbox } from './checkbox'
import { field } from './ui'

export function CheckField({
  name,
  label,
  checked,
  onChecked,
  disabled,
  testid,
  children
}: {
  name: string
  label: string
  checked: boolean
  onChecked: (checked: boolean) => void
  disabled?: boolean
  testid?: string
  children: ComponentChildren
}): JSX.Element {
  const id = useId()

  return (
    <div class="flex gap-3">
      <div class="flex h-lh items-center text-base/6 sm:text-sm/6">
        <Checkbox
          id={id}
          name={name}
          checked={checked}
          onChecked={onChecked}
          disabled={disabled}
          testid={testid}
          aria-describedby={`${id}-hint`}
        />
      </div>
      <div class="flex min-w-0 flex-col gap-1">
        <label for={id} class={field.label}>
          {label}
        </label>
        <p id={`${id}-hint`} class={field.hint}>
          {children}
        </p>
      </div>
    </div>
  )
}
