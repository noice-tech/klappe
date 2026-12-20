/**
 * Drop zone: one component, three presentations chosen by the page state.
 * - large: the empty state (no files, nothing unfinished, no queue): a bounded block with the
 *   primary "Choose files".
 * - compact: a hairline strip with two secondary buttons.
 * - full: one sentence that names the next step; buttons hidden.
 * Dropping works anywhere on the page (a fixed overlay shows while dragging). Both file inputs
 * always stay in the DOM. collectFromDataTransfer() runs synchronously inside the drop handler,
 * as the engine contract requires.
 */
import type { JSX, RefObject, TargetedEvent } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { t } from '../../i18n'
import {
  collectFromDataTransfer,
  collectFromFileList,
  type UploadSource
} from '../../upload'
import { Icon } from '../icon'
import { body, btn, credit, dropBlock, field } from '../ui'

export type DropPresentation = 'large' | 'compact' | 'full' | 'fullInstance'

export interface DropZoneProps {
  onSources: (sources: UploadSource[]) => void
  filesInput: RefObject<HTMLInputElement | null>
  folderInput: RefObject<HTMLInputElement | null>
  presentation: DropPresentation
  /** Name of the open subfolder the files go into, or null at the top level. */
  dirName: string | null
  /** Owner's display name for the copy ("Send files to Nordlicht Film"). */
  ownerName: string
  disabled?: boolean
  /** Owner view: no visible title; wording addresses the owner. */
  owner?: boolean
}

/** `webkitdirectory` is not in Preact's JSX types; Preact sets it as a DOM property. */
const DIRECTORY_PICKER = { webkitdirectory: true } as Record<string, unknown>

function hasFiles(e: DragEvent): boolean {
  const types = e.dataTransfer?.types

  if (!types) {
    return false
  }

  for (let i = 0; i < types.length; i++) {
    if (types[i] === 'Files') {
      return true
    }
  }

  return false
}

export function DropZone({
  onSources,
  filesInput,
  folderInput,
  presentation,
  dirName,
  ownerName,
  disabled = false,
  owner = false
}: DropZoneProps): JSX.Element {
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [collecting, setCollecting] = useState(false)
  const depth = useRef(0)
  const full = presentation === 'full' || presentation === 'fullInstance'
  const blocked = disabled || full
  const handlers = useRef({ onSources, blocked })
  handlers.current = { onSources, blocked }

  const take = (dt: DataTransfer | null) => {
    if (!dt || handlers.current.blocked) {
      return
    }

    setError(null)
    let pending: Promise<UploadSource[]>

    try {
      // EXTERNAL: DataTransfer is neutered after the drop event returns; read entries synchronously.
      pending = collectFromDataTransfer(dt)
    } catch (e) {
      console.error(e)
      setError(t('drop.readFailed'))

      return
    }

    setCollecting(true)
    pending.then(
      (sources) => {
        setCollecting(false)

        if (sources.length === 0) {
          setError(t('drop.nothingFound'))
        } else {
          handlers.current.onSources(sources)
        }
      },
      (e: unknown) => {
        console.error(e)
        setCollecting(false)
        setError(t('drop.readFailed'))
      }
    )
  }

  // EXTERNAL: an unhandled drop makes the browser open the file and leave the page.
  useEffect(() => {
    const onEnter = (e: DragEvent) => {
      if (!hasFiles(e)) {
        return
      }

      e.preventDefault()
      depth.current++

      if (!handlers.current.blocked) {
        setDragging(true)
      }
    }

    const onOver = (e: DragEvent) => {
      if (!hasFiles(e)) {
        return
      }

      e.preventDefault()

      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = handlers.current.blocked ? 'none' : 'copy'
      }
    }

    const onLeave = (e: DragEvent) => {
      if (!hasFiles(e)) {
        return
      }

      depth.current = Math.max(0, depth.current - 1)

      if (depth.current === 0) {
        setDragging(false)
      }
    }

    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) {
        return
      }

      e.preventDefault()
      depth.current = 0
      setDragging(false)
      take(e.dataTransfer)
    }

    window.addEventListener('dragenter', onEnter)
    window.addEventListener('dragover', onOver)
    window.addEventListener('dragleave', onLeave)
    window.addEventListener('drop', onDrop)

    return () => {
      window.removeEventListener('dragenter', onEnter)
      window.removeEventListener('dragover', onOver)
      window.removeEventListener('dragleave', onLeave)
      window.removeEventListener('drop', onDrop)
    }
  }, [])

  const onInputChange = (e: TargetedEvent<HTMLInputElement>) => {
    const input = e.currentTarget
    const files = input.files

    if (files && files.length > 0) {
      setError(null)

      try {
        const sources = collectFromFileList(files)

        if (sources.length === 0) {
          setError(t('drop.nothingFound'))
        } else {
          onSources(sources)
        }
      } catch (err) {
        console.error(err)
        setError(t('drop.readFailed'))
      }
    }

    // EXTERNAL: "change" does not fire when the same files are chosen again unless the value is reset.
    input.value = ''
  }

  const chooseFiles = () => filesInput.current?.click()
  const chooseFolder = () => folderInput.current?.click()

  const inputs = (
    <>
      <input
        ref={filesInput}
        type="file"
        multiple
        class="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onInputChange}
        data-testid="input-files"
      />
      <input
        ref={folderInput}
        type="file"
        multiple
        {...DIRECTORY_PICKER}
        class="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={onInputChange}
        data-testid="input-folder"
      />
    </>
  )

  const status = collecting ? (
    <p class={credit} role="status">
      {t('drop.collecting')}
    </p>
  ) : error ? (
    <p class={field.error} role="alert">
      <Icon name="exclamation-triangle" class="fill-danger" />
      {error}
    </p>
  ) : disabled ? (
    <p class={field.error} role="alert">
      <Icon name="exclamation-triangle" class="fill-danger" />
      {t('drop.unavailable')}
    </p>
  ) : null

  const overlay = dragging && (
    <div
      class="pointer-events-none fixed inset-0 z-40 grid place-items-center bg-paper/90 p-6 outline-2 -outline-offset-8 outline-accent-ui outline-dashed"
      aria-hidden="true"
    >
      <p class="text-center text-2xl font-semibold text-balance text-ink">
        {dirName !== null
          ? t('drop.releaseDir', { folder: dirName })
          : owner
            ? t('drop.releaseOwner')
            : t('drop.release', { ownerName })}
      </p>
    </div>
  )

  if (full) {
    const key =
      presentation === 'full'
        ? owner
          ? 'drop.fullOwner'
          : 'drop.full'
        : owner
          ? 'drop.fullInstanceOwner'
          : 'drop.fullInstance'

    return (
      <section
        data-testid="drop-zone"
        data-presentation={presentation}
        aria-disabled="true"
        class="flex flex-col gap-3 border-y border-line py-3"
      >
        <p class={`${body} flex items-start gap-2 text-pretty text-ink`}>
          <Icon name="exclamation-triangle" class="fill-warning" />
          <span>{t(key, { ownerName })}</span>
        </p>
        {inputs}
      </section>
    )
  }

  if (presentation === 'large') {
    return (
      <section
        data-testid="drop-zone"
        data-presentation="large"
        data-dragging={dragging || undefined}
        aria-labelledby={owner ? undefined : 'drop-zone-title'}
        aria-label={owner ? t('drop.titleOwner') : undefined}
        aria-disabled={disabled || undefined}
        class={`${dropBlock} flex min-h-52 flex-col items-center justify-center gap-4 p-6 text-center sm:min-h-64`}
      >
        {!owner && (
          <h2
            id="drop-zone-title"
            class="flex items-start gap-2 text-lg font-semibold text-balance text-ink sm:text-base"
          >
            <Icon name="arrow-up-tray" class="fill-muted" />
            <span>{t('drop.title', { ownerName })}</span>
          </h2>
        )}
        <p class={`${credit} max-w-[48ch] text-pretty`}>
          <span class="pointer-coarse:hidden">{t('drop.body')}</span>
          <span class="pointer-fine:hidden">{t('drop.bodyTouch')}</span>
        </p>
        <div class="flex w-full flex-col items-center gap-3 sm:w-auto sm:flex-row">
          <button
            type="button"
            class={`${btn.primary} max-sm:w-full`}
            onClick={chooseFiles}
            disabled={disabled}
          >
            {t('drop.chooseFiles')}
          </button>
          <button
            type="button"
            class={`${btn.secondary} pointer-coarse:hidden`}
            onClick={chooseFolder}
            disabled={disabled}
          >
            {t('drop.chooseFolder')}
          </button>
        </div>
        {status}
        {inputs}
        {overlay}
      </section>
    )
  }

  return (
    <section
      data-testid="drop-zone"
      data-presentation="compact"
      data-dragging={dragging || undefined}
      aria-label={owner ? t('drop.titleOwner') : t('drop.title', { ownerName })}
      aria-disabled={disabled || undefined}
      class="flex flex-col gap-3 border-y border-line py-3"
    >
      <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-6">
        <p
          class={`${body} flex min-w-0 flex-1 items-start gap-2 text-pretty text-ink`}
        >
          <Icon name="arrow-up-tray" class="fill-muted" />
          <span>
            {dirName !== null
              ? t('drop.stripDir', { folder: dirName })
              : owner
                ? t('drop.stripOwner')
                : t('drop.strip', { ownerName })}
            <span class="text-muted pointer-coarse:hidden">
              {' '}
              {t('drop.stripDrop')}
            </span>
          </span>
        </p>
        <div class="grid shrink-0 grid-cols-2 gap-2 sm:flex">
          <button
            type="button"
            class={`${btn.secondary} pointer-coarse:col-span-2`}
            onClick={chooseFiles}
            disabled={disabled}
          >
            {t('drop.chooseFiles')}
          </button>
          <button
            type="button"
            class={`${btn.secondary} pointer-coarse:hidden`}
            onClick={chooseFolder}
            disabled={disabled}
          >
            {t('drop.chooseFolder')}
          </button>
        </div>
      </div>
      {status}
      {inputs}
      {overlay}
    </section>
  )
}
