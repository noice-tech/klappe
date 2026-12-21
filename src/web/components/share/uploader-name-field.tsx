/** For people with the link, who have no account: the name they want on their files. Optional, unchecked. */
import { signal } from '@preact/signals'
import type { JSX } from 'preact'
import { useId } from 'preact/hooks'
import { t } from '../../i18n'
import { field } from '../ui'

const NAME_KEY = 'klappe.uploaderName'

function savedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? ''
  } catch {
    return ''
  }
}

const typedName = signal(savedName())

export const uploaderName = (): string | undefined =>
  typedName.value.trim() || undefined

export function UploaderNameField(): JSX.Element {
  const id = useId()

  return (
    <div class={`${field.group} max-w-sm`}>
      <label class={field.label} for={id}>
        {t('uploader.nameLabel')}
      </label>
      <input
        id={id}
        name="uploader-name"
        type="text"
        autocomplete="name"
        maxLength={100}
        class={field.input}
        value={typedName.value}
        onInput={(e) => {
          typedName.value = e.currentTarget.value

          try {
            localStorage.setItem(NAME_KEY, typedName.value)
          } catch {}
        }}
        aria-describedby={`${id}-hint`}
        data-testid="uploader-name"
      />
      <p id={`${id}-hint`} class={field.hint}>
        {t('uploader.nameHint')}
      </p>
    </div>
  )
}
