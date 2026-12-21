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
import { formatDate } from '../../lib/format'
import { folderSaved } from '../../queries/folders'
import { peopleQuery, personRemoved, personSaved } from '../../queries/people'
import { folderDefaultsQuery } from '../../queries/settings'
import { handleOwnerError } from '../../state/session'
import { Badge } from '../badge'
import { ConfirmDialog } from '../confirm-dialog'
import { Delayed } from '../delayed'
import { Dialog } from '../dialog'
import { btn, btnSm, credit, divided, h2, touchTarget } from '../ui'
import { FieldError } from './new-folder-dialog'
import { EMPTY_INVITE, InviteFields, InviteResult } from './invite-form'
import { OpenLinkField, openLinksOn } from './open-link-field'

function InviteForm({
  folderId,
  onInvited
}: {
  folderId: string
  onInvited: (result: InviteResultDto) => void
}): JSX.Element {
  const [values, setValues] = useState(EMPTY_INVITE)
  const [role, setRole] = useState<FolderRole>('upload')

  return (
    <InviteFields
      values={values}
      onValues={setValues}
      role={{
        label: t('sharing.role'),
        value: role,
        onValue: (v) => setRole(v as FolderRole),
        options: FOLDER_ROLES.toReversed().map((r) => ({
          value: r,
          label: t(`sharing.roleOption.${r}`)
        }))
      }}
      onInvite={async (person) => {
        const result = await api.invite(folderId, {
          ...person,
          role,
          locale: lang.value
        })

        await personSaved(folderId, result.person)
        onInvited(result)
      }}
    />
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
  const { data: defaults } = useQuery(folderDefaultsQuery())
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
              : open && openLinksOn(defaults)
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
