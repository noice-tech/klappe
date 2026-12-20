/**
 * Creating, renaming and moving the folders inside the shared folder, and moving files: the dialogs, and
 * dragging rows onto a folder. Both ways of moving go through `move`.
 */
import type { JSX, TargetedDragEvent } from 'preact'
import { useId, useMemo, useRef, useState } from 'preact/hooks'
import { MAX_FILES_PER_MOVE } from '../../../shared/constants'
import {
  baseName,
  dirName,
  foldPath,
  isInDir,
  joinPath,
  validateDirPath,
  withoutPrefix
} from '../../../shared/paths'
import { t, tn } from '../../i18n'
import { api, ApiClientError } from '../../lib/api-client'
import { errorCodeOf, errorText } from '../../lib/errors'
import { formatNumber } from '../../lib/format'
import { allDirPaths, dirAt, filesIn, type DirNode } from '../../lib/tree'
import { handleOwnerError, ownerSessionEnded } from '../../state/session'
import type { ShareStore } from '../../state/share'
import { showToast } from '../../state/toast'
import type { UploadStore } from '../../upload'
import { Dialog } from '../dialog'
import { Icon } from '../icon'
import { Select } from '../select'
import { body, btn, field } from '../ui'

export type Movable = { fileIds: readonly string[] } | { dir: string }

type Open =
  | { kind: 'new' }
  | { kind: 'rename'; path: string }
  | { kind: 'move'; item: Movable }

const DRAG_TYPE = 'application/x-klappe-move'

/** What is being dragged, and where it may be dropped. */
export interface MoveDrag {
  start: (e: TargetedDragEvent<HTMLElement>, item: Movable) => void
  end: () => void
  accepts: (dir: string) => boolean
  drop: (dir: string) => void
}

/** Makes an element a drop target for dragged rows. `over` is true while something hovers that it takes. */
export function useDropTarget(drag: MoveDrag | undefined, dir: string) {
  const [over, setOver] = useState(false)

  if (!drag) {
    return { over: false, handlers: {} }
  }

  return {
    over,
    handlers: {
      onDragOver: (e: TargetedDragEvent<HTMLElement>) => {
        if (drag.accepts(dir)) {
          e.preventDefault()
          e.dataTransfer!.dropEffect = 'move'
          setOver(true)
        }
      },
      onDragLeave: (e: TargetedDragEvent<HTMLElement>) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setOver(false)
        }
      },
      onDrop: (e: TargetedDragEvent<HTMLElement>) => {
        setOver(false)

        if (drag.accepts(dir)) {
          e.preventDefault()
          drag.drop(dir)
        }
      }
    }
  }
}

/** The server only knows the files of this page it was asked about, not the ones still waiting. */
export function refuseBusy(uploads: UploadStore, dir: string): void {
  if (uploads.busyIn(dir)) {
    throw new ApiClientError(409, 'DIR_BUSY', 'This page uploads into it')
  }
}

export interface DirActionsOptions {
  code: string
  store: ShareStore
  uploads: UploadStore
  /** Signed in as the team, as far as the page knows. */
  canManage: boolean
  root: DirNode
  /** The open folder ("" = top level). */
  dir: string
  openDir: (path: string) => void
  /** Called after files were moved. */
  onMoved: () => void
}

export function useDirActions({
  code,
  store,
  uploads,
  canManage,
  root,
  dir,
  openDir,
  onMoved
}: DirActionsOptions) {
  const [open, setOpen] = useState<Open | null>(null)

  const dragged = useRef<{
    item: Movable
    accepts: (to: string) => boolean
  } | null>(null)

  /** The folded path of the folder the item is in, or null for files from several. */
  const parentOf = (item: Movable): string | null => {
    if ('dir' in item) {
      return foldPath(dirName(item.dir))
    }

    const ids = new Set(item.fileIds)
    const parents = new Set<string>()

    for (const f of filesIn(root)) {
      if (ids.has(f.id)) {
        parents.add(foldPath(dirName(f.path)))
      }
    }

    return parents.size === 1 ? [...parents][0]! : null
  }

  /** Whether the item can go to a folder: not where it is already, and not into itself. */
  const targetsOf = (item: Movable) => {
    const parent = parentOf(item)

    return (to: string): boolean =>
      parent !== foldPath(to) && !('dir' in item && isInDir(to, item.dir))
  }

  /** Reloads, also after an error: the folder looked different on the server. */
  const change = async (run: () => Promise<unknown>) => {
    try {
      await run()
    } catch (e) {
      if (handleOwnerError(e)) {
        return
      }

      if (canManage && errorCodeOf(e) === 'FORBIDDEN') {
        ownerSessionEnded()

        return
      }

      void store.refresh()
      throw e
    }
  }

  const moveDir = (from: string, to: string) =>
    change(async () => {
      refuseBusy(uploads, from)
      const moved = new Set(filesIn(dirAt(root, from)).map((f) => f.id))
      await api.moveDir(code, from, to)
      uploads.forget(moved)
      uploads.dirMoved(from, to)
      await store.refresh()

      if (isInDir(dir, from)) {
        openDir(joinPath(to, withoutPrefix(dir, from)))
      }

      showToast(
        t(dirName(from) === dirName(to) ? 'dirs.renamed' : 'dirs.moved')
      )
    })

  const moveFiles = (ids: readonly string[], to: string) =>
    change(async () => {
      for (let i = 0; i < ids.length; i += MAX_FILES_PER_MOVE) {
        const chunk = ids.slice(i, i + MAX_FILES_PER_MOVE)
        await api.moveFiles(code, chunk, to)
        uploads.forget(new Set(chunk))
      }

      onMoved()
      await store.refresh()
      showToast(
        tn('dirs.filesMoved', ids.length, { count: formatNumber(ids.length) })
      )
    })

  const move = (item: Movable, to: string) =>
    'dir' in item
      ? moveDir(item.dir, joinPath(to, baseName(item.dir)))
      : moveFiles(item.fileIds, to)

  /** Says which name is in the way: with many files "a name" would not help. */
  const moveError = (e: unknown, item: Movable, to: string): string => {
    if (errorCodeOf(e) !== 'NAME_TAKEN') {
      return errorText(errorCodeOf(e))
    }

    const target = dirAt(root, to)

    const there = new Set(
      [...(target?.files ?? []), ...(target?.dirs ?? [])].map((x) =>
        foldPath(baseName(x.path))
      )
    )

    const names =
      'dir' in item
        ? [baseName(item.dir)]
        : filesIn(root)
            .filter((f) => item.fileIds.includes(f.id))
            .map((f) => baseName(f.path))

    const name = names.find((n) => {
      const fold = foldPath(n)

      return there.has(fold) || !there.add(fold)
    })

    return name
      ? t('dirs.moveTaken', {
          name,
          folder: to === '' ? t('dirs.topLevel') : baseName(to)
        })
      : errorText('NAME_TAKEN')
  }

  const drag: MoveDrag = {
    start: (e, item) => {
      dragged.current = { item, accepts: targetsOf(item) }
      e.dataTransfer!.effectAllowed = 'move'
      e.dataTransfer!.setData(DRAG_TYPE, '')
    },
    end: () => {
      dragged.current = null
    },
    accepts: (to) => dragged.current?.accepts(to) ?? false,
    drop: (to) => {
      const item = dragged.current?.item
      dragged.current = null

      if (item) {
        move(item, to).catch((e: unknown) =>
          showToast(moveError(e, item, to), {
            tone: 'danger',
            durationMs: 8000
          })
        )
      }
    }
  }

  const close = () => setOpen(null)

  const dialog = open && (
    <>
      {open.kind === 'new' && (
        <NameDialog
          title={t('dirs.new')}
          submitLabel={t('dirs.create')}
          parent={dir}
          onClose={close}
          onSubmit={async (path) => {
            await change(async () => {
              await api.createDir(code, path)
              await store.refresh()
              showToast(t('dirs.created'))
            })
            close()
          }}
        />
      )}
      {open.kind === 'rename' && (
        <NameDialog
          title={t('dirs.renameTitle', { name: baseName(open.path) })}
          submitLabel={t('dirs.rename')}
          parent={dirName(open.path)}
          name={baseName(open.path)}
          onClose={close}
          onSubmit={async (path) => {
            if (path !== open.path) {
              await moveDir(open.path, path)
            }

            close()
          }}
        />
      )}
      {open.kind === 'move' && (
        <MoveDialog
          title={
            'dir' in open.item
              ? t('dirs.moveTitle', { name: baseName(open.item.dir) })
              : tn('dirs.moveFilesTitle', open.item.fileIds.length, {
                  count: formatNumber(open.item.fileIds.length)
                })
          }
          targets={() =>
            ['', ...allDirPaths(root)].filter(targetsOf(open.item))
          }
          errorFor={(e, to) => moveError(e, open.item, to)}
          onClose={close}
          onMove={async (to) => {
            await move(open.item, to)
            close()
          }}
        />
      )}
    </>
  )

  return {
    dialog,
    drag,
    newDir: () => setOpen({ kind: 'new' }),
    renameDir: (path: string) => setOpen({ kind: 'rename', path }),
    moveItem: (item: Movable) => setOpen({ kind: 'move', item })
  }
}

function ErrorLine({ id, text }: { id?: string; text: string }): JSX.Element {
  return (
    <p id={id} class={field.error} role="alert">
      <Icon name="exclamation-triangle" class="fill-danger" />
      {text}
    </p>
  )
}

function FormDialog({
  title,
  submitLabel,
  busy,
  disabled = false,
  onClose,
  onSubmit,
  children
}: {
  title: string
  submitLabel: string
  busy: boolean
  disabled?: boolean
  onClose: () => void
  onSubmit: () => void
  children: JSX.Element
}): JSX.Element {
  const formId = `${useId()}-form`

  return (
    <Dialog
      title={title}
      onClose={onClose}
      dismissible={!busy}
      size="sm"
      testid="dir-dialog"
      fallbackFocus={() => document.getElementById('file-tree-title')}
      actions={
        <>
          <button
            type="button"
            class={btn.ghost}
            onClick={onClose}
            disabled={busy}
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            form={formId}
            class={btn.primary}
            disabled={busy || disabled}
            aria-busy={busy}
            data-testid="dir-submit"
          >
            {busy ? t('common.working') : submitLabel}
          </button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          onSubmit()
        }}
      >
        {children}
      </form>
    </Dialog>
  )
}

/** Runs the request of a form dialog, which closes it when it worked. */
function useSubmit(errorFor: (e: unknown) => string) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (run: () => Promise<void>) => {
    setBusy(true)
    setError(null)

    try {
      await run()
    } catch (e) {
      setError(errorFor(e))
      setBusy(false)
    }
  }

  return { busy, error, setError, submit }
}

function NameDialog({
  title,
  submitLabel,
  parent,
  name: initial = '',
  onClose,
  onSubmit
}: {
  title: string
  submitLabel: string
  /** The folder it is in ("" = top level). */
  parent: string
  name?: string
  onClose: () => void
  onSubmit: (path: string) => Promise<void>
}): JSX.Element {
  const [name, setName] = useState(initial)
  const id = useId()

  const { busy, error, setError, submit } = useSubmit((e) =>
    e instanceof ApiClientError && e.code === 'INVALID_PATH'
      ? t('dirs.nameInvalid')
      : errorText(errorCodeOf(e))
  )

  const onFormSubmit = () => {
    const clean = name.normalize('NFC').trim()
    const path = joinPath(parent, clean)

    if (clean === '') {
      return setError(t('newFolder.nameRequired'))
    }

    if (clean.includes('/') || validateDirPath(path)) {
      return setError(t('dirs.nameInvalid'))
    }

    void submit(() => onSubmit(path))
  }

  return (
    <FormDialog
      title={title}
      submitLabel={submitLabel}
      busy={busy}
      onClose={onClose}
      onSubmit={onFormSubmit}
    >
      <div class={field.group}>
        <label for={id} class={field.label}>
          {t('newFolder.name')}
        </label>
        <input
          id={id}
          type="text"
          autoComplete="off"
          class={field.input}
          value={name}
          disabled={busy}
          data-autofocus
          data-testid="dir-name"
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? `${id}-error` : undefined}
          onFocus={(e) => e.currentTarget.select()}
          onInput={(e) => {
            setName(e.currentTarget.value)
            setError(null)
          }}
        />
        {error && <ErrorLine id={`${id}-error`} text={error} />}
      </div>
    </FormDialog>
  )
}

function MoveDialog({
  title,
  targets,
  errorFor,
  onClose,
  onMove
}: {
  title: string
  targets: () => readonly string[]
  errorFor: (e: unknown, to: string) => string
  onClose: () => void
  onMove: (to: string) => Promise<void>
}): JSX.Element {
  const options = useMemo(targets, [])
  const [to, setTo] = useState(options[0] ?? '')
  const id = useId()
  const { busy, error, setError, submit } = useSubmit((e) => errorFor(e, to))

  return (
    <FormDialog
      title={title}
      submitLabel={t('dirs.move')}
      busy={busy}
      disabled={options.length === 0}
      onClose={onClose}
      onSubmit={() => void submit(() => onMove(to))}
    >
      {options.length === 0 ? (
        <p class={`${body} text-muted`}>{t('dirs.noTarget')}</p>
      ) : (
        <div class={field.group}>
          <label for={id} class={field.label}>
            {t('dirs.moveTo')}
          </label>
          <Select
            id={id}
            value={to}
            disabled={busy}
            data-autofocus
            testid="dir-target"
            onValue={(v) => {
              setTo(v)
              setError(null)
            }}
          >
            {options.map((path) => (
              <option key={path} value={path}>
                {path === '' ? t('dirs.topLevel') : path.split('/').join(' / ')}
              </option>
            ))}
          </Select>
          {error && <ErrorLine text={error} />}
        </div>
      )}
    </FormDialog>
  )
}
