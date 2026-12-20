/** A read-only link with the full address printed below it, to copy by hand or to check before sending. */
import type { ComponentChildren, JSX } from 'preact'
import { useId } from 'preact/hooks'
import { credit, field, monoData } from './ui'

export function LinkField({
  label,
  url,
  testid,
  children
}: {
  label: string
  url: string
  testid: string
  /** How long it works, or what it does. */
  children: ComponentChildren
}): JSX.Element {
  const id = useId()

  return (
    <div class={field.group}>
      <label class={field.label} for={id}>
        {label}
      </label>
      <input
        id={id}
        name={testid}
        type="text"
        readOnly
        value={url}
        class={`${field.inputMono} select-all`}
        onFocus={(e) => e.currentTarget.select()}
        data-testid={testid}
        aria-describedby={`${id}-hint`}
      />
      <p
        class={`${monoData} text-muted [overflow-wrap:anywhere]`}
        aria-hidden="true"
      >
        {url}
      </p>
      <p id={`${id}-hint`} class={credit}>
        {children}
      </p>
    </div>
  )
}
