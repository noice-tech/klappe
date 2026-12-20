/**
 * Sharing one folder: invite a person, see who has access (send the link again, remove, cancel an
 * invite), and open the folder for anyone with the link. Every change applies at once.
 */
import { useQuery } from '@tanstack/preact-query'
import type { JSX } from 'preact'
import { useId, useRef, useState } from 'preact/hooks'
import type { FolderPersonDto, InviteResultDto } from '../../../shared/api'
import { FOLDER_ROLES, type FolderRole } from '../../../shared/roles'
import { lang, t } from '../../i18n'
import { api } from '../../lib/api-client'
import { errorCodeOf, errorText } from '../../lib/errors'
import { formatDate, shareUrl } from '../../lib/format'
import { folderSaved } from '../../queries/folders'
import { peopleQuery, personRemoved, personSaved } from '../../queries/people'
import { settingsQuery } from '../../queries/settings'
import { handleOwnerError, session } from '../../state/session'
import { Badge } from '../badge'
import { ConfirmDialog } from '../confirm-dialog'
import { CopyButton } from '../copy-button'
import { Delayed } from '../delayed'
import { Dialog } from '../dialog'
import { Icon } from '../icon'
import { LinkField } from '../link-field'
import { Select } from '../select'
import {
  btn,
  btnSm,
  credit,
  divided,
  field,
  h2,
  touchTarget,
  well
} from '../ui'
import { FieldError } from './new-folder-dialog'
import { OpenLinkField, openLinksOn } from './open-link-field'

/** What became of an invite: sent, or a link for whoever invites to pass on. */
function InviteResult({ result }: { result: InviteResultDto }): JSX.Element {
  const { person, delivery, path, emailFailed } = result

  if (path === null) {
    return (
      <p
        class={`${credit} flex items-start gap-1.5 text-ink`}
        role="status"
        data-testid="invite-sent"
      >
        <Icon name="check-circle" class="fill-success" />
        <span class="min-w-0 [overflow-wrap:anywhere]">
          {t('sharing.sent', { email: person.email })}
        </span>
      </p>
    )
  }

  const url = shareUrl(path)

  return (
    <div class={`${well} flex flex-col gap-3`} data-testid="invite-link">
      <p class={`${credit} text-ink [overflow-wrap:anywhere]`} role="status">
        {emailFailed && `${t('sharing.emailFailed', { email: person.email })} `}
        {t(
          delivery === 'folder' ? 'sharing.sendFolderLink' : 'sharing.sendLink',
          { name: person.name }
        )}
      </p>
      <LinkField
        label={t('sharing.linkFor', { name: person.name })}
        url={url}
        testid="invite-link-input"
      >
        {t(
          delivery === 'folder' ? 'sharing.folderLinkHint' : 'sharing.linkHint'
        )}
      </LinkField>
      <CopyButton
        text={() => url}
        class="self-start"
        testid="invite-link-copy"
      />
    </div>
  )
}

const EMPTY = { email: '', name: '' }

function InviteForm({
  folderId,
  onInvited
}: {
  folderId: string
  onInvited: (result: InviteResultDto) => void
}): JSX.Element {
  const id = useId()
  const [values, setValues] = useState(EMPTY)
  const [role, setRole] = useState<FolderRole>('upload')
  const [busy, setBusy] = useState(false)

  const [error, setError] = useState<{
    field?: keyof typeof EMPTY
    text: string
  } | null>(null)

  const fail = (key: keyof typeof EMPTY, text: string) => {
    setError({ field: key, text })
    document.getElementById(`${id}-${key}`)?.focus()
  }

  const submit = async (e: Event) => {
    e.preventDefault()
    const email = values.email.trim()
    const name = values.name.trim()

    if (busy) {
      return
    }

    if (!/^\S+@\S+\.\S+$/.test(email)) {
      return fail('email', t('sharing.emailRequired'))
    }

    if (!name) {
      return fail('name', t('newFolder.nameRequired'))
    }

    setBusy(true)
    setError(null)

    try {
      const result = await api.invite(folderId, {
        email,
        name,
        role,
        locale: lang.value
      })

      await personSaved(folderId, result.person)
      setValues(EMPTY)
      onInvited(result)
    } catch (err) {
      if (!handleOwnerError(err)) {
        const key = (err as { details?: Record<string, unknown> })?.details
          ?.field

        if (key === 'email') {
          fail('email', t('sharing.emailRequired'))
        } else {
          setError({ text: errorText(errorCodeOf(err)) })
        }
      }
    } finally {
      setBusy(false)
    }
  }

  const input = (key: keyof typeof EMPTY, label: string, maxLength: number) => {
    const invalid = error?.field === key

    return (
      <div class={`${field.group} min-w-0`}>
        <label class={field.label} for={`${id}-${key}`}>
          {label}
        </label>
        <input
          id={`${id}-${key}`}
          name={key}
          type="text"
          inputMode={key === 'email' ? 'email' : undefined}
          maxLength={maxLength}
          autocomplete="off"
          class={field.input}
          value={values[key]}
          onInput={(e) => {
            setValues({ ...values, [key]: e.currentTarget.value })
            setError(null)
          }}
          aria-invalid={invalid ? 'true' : undefined}
          aria-describedby={invalid ? `${id}-err` : undefined}
          data-autofocus={key === 'email' ? '' : undefined}
          data-testid={`invite-${key}`}
        />
      </div>
    )
  }

  return (
    <form class="flex flex-col gap-4" onSubmit={submit} noValidate>
      <div class="grid gap-4 sm:grid-cols-2">
        {input('email', t('sharing.email'), 254)}
        {input('name', t('sharing.name'), 100)}
      </div>
      <div class="flex flex-col gap-4 sm:flex-row sm:items-end">
        <div class={`${field.group} flex-1`}>
          <label class={field.label} for={`${id}-role`}>
            {t('sharing.role')}
          </label>
          <Select
            id={`${id}-role`}
            name="role"
            value={role}
            onValue={(v) => setRole(v as FolderRole)}
            testid="invite-role"
          >
            {FOLDER_ROLES.toReversed().map((r) => (
              <option key={r} value={r}>
                {t(`sharing.roleOption.${r}`)}
              </option>
            ))}
          </Select>
        </div>
        <button
          type="submit"
          class={btn.primary}
          disabled={busy}
          aria-busy={busy}
          data-testid="invite-submit"
        >
          {busy ? t('sharing.inviting') : t('sharing.invite')}
        </button>
      </div>
      {error && <FieldError id={`${id}-err`}>{error.text}</FieldError>}
      {session.value?.user?.email === null && (
        <p class={credit}>{t('sharing.ownAddressHint')}</p>
      )}
    </form>
  )
}

function PersonRow({
  person,
  busy,
  onResend,
  onRemove
}: {
  person: FolderPersonDto
  busy: boolean
  onResend: () => void
  onRemove: () => void
}): JSX.Element {
  const { name, email, role, pending, invite } = person

  return (
    <li
      class="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-4 sm:py-2.5"
      data-testid="person-row"
      data-email={email}
    >
      <div class="flex min-w-0 flex-1 flex-col">
        <p class="flex flex-wrap items-center gap-x-2 text-base/6 font-medium text-ink sm:text-sm/6">
          <span class="min-w-0 [overflow-wrap:anywhere]">{name}</span>
          {(pending || invite) && (
            <Badge tone={invite ? 'neutral' : 'warning'}>
              {t(invite ? 'sharing.pending' : 'sharing.inviteExpired')}
            </Badge>
          )}
        </p>
        <p class={`${credit} [overflow-wrap:anywhere]`}>
          {email}
          {' · '}
          {t(`sharing.roleLabel.${role}`)}
          {invite &&
            ` · ${t('sharing.inviteUntil', { date: formatDate(invite.expiresAt) })}`}
        </p>
      </div>
      <div class="flex shrink-0 flex-wrap gap-2">
        <button
          type="button"
          class={btnSm.secondary}
          onClick={onResend}
          disabled={busy}
          aria-label={t('sharing.resendFor', { name })}
          data-testid="person-resend"
        >
          <span class={touchTarget} aria-hidden="true" />
          {t('sharing.resend')}
        </button>
        <button
          type="button"
          class={btnSm.dangerGhost}
          onClick={onRemove}
          aria-label={t(pending ? 'sharing.cancelFor' : 'sharing.removeFor', {
            name
          })}
          data-testid="person-remove"
        >
          <span class={touchTarget} aria-hidden="true" />
          {t(pending ? 'sharing.cancel' : 'sharing.remove')}
        </button>
      </div>
    </li>
  )
}

export interface ShareDialogProps {
  folder: { id: string; name: string; anyoneWithLink: boolean }
  onClose: () => void
}

export function ShareDialog({
  folder,
  onClose
}: ShareDialogProps): JSX.Element {
  const id = useId()
  const { data: people, error: loadError } = useQuery(peopleQuery(folder.id))
  const { data: settings } = useQuery(settingsQuery())
  const [result, setResult] = useState<InviteResultDto | null>(null)
  const [removing, setRemoving] = useState<FolderPersonDto | null>(null)
  const [open, setOpen] = useState(folder.anyoneWithLink)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const listTitle = useRef<HTMLHeadingElement>(null)

  const run = async (change: () => Promise<void>) => {
    setBusy(true)
    setError(null)

    try {
      await change()
    } catch (e) {
      if (!handleOwnerError(e)) {
        setError(errorText(errorCodeOf(e)))
      }
    } finally {
      setBusy(false)
    }
  }

  const resend = (person: FolderPersonDto) =>
    run(async () => {
      const sent = await api.resendInvite(folder.id, person.userId, lang.value)
      await personSaved(folder.id, sent.person)
      setResult(sent)
    })

  const switchLink = (anyoneWithLink: boolean) => {
    setOpen(anyoneWithLink)

    void run(async () => {
      try {
        folderSaved(await api.updateFolder(folder.id, { anyoneWithLink }))
      } catch (e) {
        setOpen(!anyoneWithLink)
        throw e
      }
    })
  }

  return (
    <>
      <Dialog
        title={t('sharing.title', { name: folder.name })}
        onClose={onClose}
        size="lg"
        testid="share-dialog"
        actions={
          <button
            type="button"
            class={btn.secondary}
            onClick={onClose}
            data-testid="share-done"
          >
            {t('common.done')}
          </button>
        }
      >
        <div class="flex flex-col gap-8">
          <div class="flex flex-col gap-4">
            <InviteForm folderId={folder.id} onInvited={setResult} />
            {result && <InviteResult result={result} />}
          </div>

          <section class="flex flex-col gap-3" aria-labelledby={`${id}-people`}>
            <h3 id={`${id}-people`} ref={listTitle} class={h2}>
              {t('sharing.sharedWith')}
            </h3>
            {people ? (
              people.length === 0 ? (
                <p class={credit}>{t('sharing.nobody')}</p>
              ) : (
                <ul role="list" class={`${divided} border-b`}>
                  {people.map((p) => (
                    <PersonRow
                      key={p.userId}
                      person={p}
                      busy={busy}
                      onResend={() => void resend(p)}
                      onRemove={() => setRemoving(p)}
                    />
                  ))}
                </ul>
              )
            ) : loadError ? (
              <FieldError>{errorText(errorCodeOf(loadError))}</FieldError>
            ) : (
              <Delayed>
                <p class={credit}>{t('common.loading')}</p>
              </Delayed>
            )}
            <p class={credit}>{t('sharing.teamHint')}</p>
          </section>

          <OpenLinkField
            checked={open}
            onChecked={switchLink}
            disabled={busy}
          />
          {error && <FieldError>{error}</FieldError>}
        </div>
      </Dialog>
      {removing && (
        <ConfirmDialog
          title={t(
            removing.pending ? 'sharing.cancelTitle' : 'sharing.removeTitle',
            { name: removing.name }
          )}
          body={t(
            removing.pending
              ? 'sharing.cancelBody'
              : open && openLinksOn(settings)
                ? 'sharing.removeOpenBody'
                : 'sharing.removeBody'
          )}
          confirmLabel={t(
            removing.pending ? 'sharing.cancel' : 'sharing.remove'
          )}
          onCancel={() => setRemoving(null)}
          fallbackFocus={() => listTitle.current}
          onConfirm={async () => {
            try {
              await api.removePerson(folder.id, removing.userId)
            } catch (e) {
              if (handleOwnerError(e)) {
                return
              }

              throw e
            }

            await personRemoved(folder.id, removing.userId)

            if (result?.person.userId === removing.userId) {
              setResult(null)
            }

            setRemoving(null)
          }}
        />
      )}
    </>
  )
}
