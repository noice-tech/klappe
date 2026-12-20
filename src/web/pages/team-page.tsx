/**
 * "/admin/settings/team" — for owners: invite somebody to the team, change roles, remove people. Guests are
 * listed too; they join the team through an invite.
 */
import { useQuery } from '@tanstack/preact-query'
import type { JSX } from 'preact'
import { useEffect, useId, useRef, useState } from 'preact/hooks'
import type { TeamInviteResultDto, TeamPersonDto } from '../../shared/api'
import { TEAM_ROLES, type Role, type TeamRole } from '../../shared/roles'
import { lang, t } from '../i18n'
import { api } from '../lib/api-client'
import { errorCodeOf, errorText } from '../lib/errors'
import { formatDate } from '../lib/format'
import {
  EMPTY_INVITE,
  InviteFields,
  InviteResult
} from '../components/admin/invite-form'
import { FieldError } from '../components/admin/new-folder-dialog'
import { Badge } from '../components/badge'
import { ConfirmDialog } from '../components/confirm-dialog'
import { Delayed } from '../components/delayed'
import { Link } from '../components/link'
import { Section } from '../components/section'
import { Select } from '../components/select'
import {
  btnSm,
  container,
  credit,
  divided,
  link,
  page,
  titlePage,
  touchTarget
} from '../components/ui'
import { teamChanged, teamQuery } from '../queries/team'
import { pageTitle } from '../state/branding'
import { handleOwnerError, useOwnerPage } from '../state/session'

/** A change that is asked about first. `guest` stands for leaving the team but keeping the account. */
type Change =
  | { kind: 'role'; person: TeamPersonDto; role: Role }
  | { kind: 'remove' | 'withdraw'; person: TeamPersonDto }

function confirmTexts(change: Change) {
  const { name, role: before, ownerPassword } = change.person
  const passwordEnds = ownerPassword ? ` ${t('team.ownerPasswordEnds')}` : ''

  switch (change.kind) {
    case 'withdraw':
      return {
        title: t('sharing.cancelTitle', { name }),
        body: t('sharing.cancelBody'),
        confirm: t('sharing.cancel')
      }
    case 'remove':
      return {
        title: t('sharing.removeTitle', { name }),
        body:
          t(before === 'guest' ? 'team.removeGuestBody' : 'team.removeBody') +
          passwordEnds,
        confirm: t('sharing.remove')
      }
    case 'role':
      return {
        title: t('team.roleTitle', {
          name,
          role: t(`team.role.${change.role}`)
        }),
        body:
          t(`team.roleBody.${change.role}`) +
          (change.role === 'owner' ? '' : passwordEnds),
        confirm: t('team.roleConfirm')
      }
  }
}

function PersonRow({
  person,
  busy,
  onChange,
  onSendLink,
  onInvite
}: {
  person: TeamPersonDto
  busy: boolean
  onChange: (change: Change) => void
  onSendLink: () => void
  onInvite: () => void
}): JSX.Element {
  const { name, email, role, you, pending, invite, canSendLink } = person
  const guest = role === 'guest'

  return (
    <li
      class="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-4 sm:py-2.5"
      data-testid="team-person"
      data-email={email ?? ''}
    >
      <div class="flex min-w-0 flex-1 flex-col">
        <p class="flex flex-wrap items-center gap-x-2 text-base/6 font-medium text-ink sm:text-sm/6">
          <span class="min-w-0 [overflow-wrap:anywhere]">{name}</span>
          {you && <Badge>{t('uploader.you')}</Badge>}
          {invite ? (
            <Badge tone={invite.expired ? 'warning' : 'neutral'}>
              {t(invite.expired ? 'sharing.inviteExpired' : 'sharing.pending')}
            </Badge>
          ) : (
            pending && <Badge>{t('team.neverSignedIn')}</Badge>
          )}
        </p>
        <p class={`${credit} [overflow-wrap:anywhere]`}>
          {email ?? t('account.emailNone')}
          {(you || invite) && ` · ${t(`team.role.${invite?.role ?? role}`)}`}
          {invite &&
            !invite.expired &&
            ` · ${t('sharing.inviteUntil', { date: formatDate(invite.expiresAt) })}`}
        </p>
      </div>
      {!you && (
        <div class="flex shrink-0 flex-wrap items-center gap-2">
          {(invite || canSendLink) && (
            <button
              type="button"
              class={btnSm.secondary}
              onClick={onSendLink}
              disabled={busy}
              aria-label={t(
                canSendLink ? 'team.newLinkFor' : 'sharing.resendFor',
                { name }
              )}
              data-testid="team-resend"
            >
              <span class={touchTarget} aria-hidden="true" />
              {t(canSendLink ? 'team.newLink' : 'sharing.resend')}
            </button>
          )}
          {guest && !invite && (
            <button
              type="button"
              class={btnSm.secondary}
              onClick={onInvite}
              aria-label={t('team.inviteGuestFor', { name })}
              data-testid="team-invite-guest"
            >
              <span class={touchTarget} aria-hidden="true" />
              {t('team.inviteGuest')}
            </button>
          )}
          {!guest && (
            <Select
              class="w-40"
              value={role}
              disabled={busy}
              aria-label={t('team.roleFor', { name })}
              onChange={(e) => {
                const chosen = e.currentTarget.value as Role
                e.currentTarget.value = role
                onChange({ kind: 'role', person, role: chosen })
              }}
              testid="team-role"
            >
              {([...TEAM_ROLES, 'guest'] as const).map((r) => (
                <option key={r} value={r}>
                  {t(`team.role.${r}`)}
                </option>
              ))}
            </Select>
          )}
          <button
            type="button"
            class={btnSm.dangerGhost}
            disabled={busy}
            onClick={() =>
              onChange({
                kind: guest && invite ? 'withdraw' : 'remove',
                person
              })
            }
            aria-label={t(
              guest && invite ? 'sharing.cancelFor' : 'team.removeFor',
              { name }
            )}
            data-testid="team-remove"
          >
            <span class={touchTarget} aria-hidden="true" />
            {t(guest && invite ? 'sharing.cancel' : 'sharing.remove')}
          </button>
        </div>
      )}
    </li>
  )
}

export function TeamPage(): JSX.Element {
  const enabled = useOwnerPage()
  const id = useId()
  const inviteSection = useRef<HTMLDivElement>(null)

  const { data: people, error: loadError } = useQuery({
    ...teamQuery(),
    enabled
  })

  const [values, setValues] = useState(EMPTY_INVITE)
  const [role, setRole] = useState<TeamRole>('member')
  const [result, setResult] = useState<TeamInviteResultDto | null>(null)
  const [change, setChange] = useState<Change | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    pageTitle.value = t('team.title')

    return () => {
      pageTitle.value = ''
    }
  }, [])

  if (!enabled) {
    return <div class="py-24" aria-busy="true" />
  }

  const showInvite = () =>
    inviteSection.current?.scrollIntoView({ block: 'center' })

  const sendLink = async (person: TeamPersonDto) => {
    setBusy(true)
    setError(null)

    try {
      setResult(await api.resendTeamInvite(person.userId, lang.value))
      await teamChanged()
      showInvite()
    } catch (e) {
      if (!handleOwnerError(e)) {
        setError(errorText(errorCodeOf(e)))
      }
    } finally {
      setBusy(false)
    }
  }

  const apply = async (c: Change) => {
    const { userId } = c.person

    try {
      await (c.kind === 'role'
        ? api.changeRole(userId, c.role)
        : c.kind === 'withdraw'
          ? api.withdrawTeamInvite(userId)
          : api.removeAccount(userId))
    } catch (e) {
      if (handleOwnerError(e)) {
        return
      }

      throw e
    }

    if (result?.person.userId === userId) {
      setResult(null)
    }

    await teamChanged()
    setChange(null)
  }

  const onTeam = (p: TeamPersonDto) => p.role !== 'guest' || p.invite !== null

  const list = (rows: TeamPersonDto[], testid: string) => (
    <ul role="list" class={`${divided} border-b`} data-testid={testid}>
      {rows.map((p) => (
        <PersonRow
          key={p.userId}
          person={p}
          busy={busy}
          onChange={setChange}
          onSendLink={() => void sendLink(p)}
          onInvite={() => {
            setValues({ email: p.email ?? '', name: p.name })
            setResult(null)
            showInvite()
            inviteSection.current
              ?.querySelector('select')
              ?.focus({ preventScroll: true })
          }}
        />
      ))}
    </ul>
  )

  const texts = change && confirmTexts(change)
  const guests = people?.filter((p) => !onTeam(p)) ?? []

  return (
    <div class={container}>
      <div class={page}>
        <div class="flex flex-col gap-1">
          <Link href="/admin/settings" class={`${link} self-start ${credit}`}>
            {t('settings.title')}
          </Link>
          <h1 class={titlePage}>{t('team.title')}</h1>
        </div>

        <div class="flex flex-col gap-10">
          <Section
            id={`${id}-invite`}
            title={t('team.invite')}
            desc={t('team.inviteDesc')}
          >
            <div
              ref={inviteSection}
              class="flex max-w-xl flex-col gap-4"
              data-testid="team-invite"
            >
              <InviteFields
                values={values}
                onValues={setValues}
                role={{
                  label: t('team.role'),
                  value: role,
                  onValue: (v) => setRole(v as TeamRole),
                  options: TEAM_ROLES.map((r) => ({
                    value: r,
                    label: t(`team.roleOption.${r}`)
                  }))
                }}
                onInvite={async (person) => {
                  setResult(null)
                  setResult(
                    await api.inviteToTeam({
                      ...person,
                      role,
                      locale: lang.value
                    })
                  )
                  setRole('member')
                  await teamChanged()
                }}
              />
              {result && <InviteResult result={result} />}
            </div>
          </Section>

          {people ? (
            <>
              <Section
                id={`${id}-team`}
                title={t('team.members')}
                desc={t('team.membersDesc')}
              >
                {error && <FieldError>{error}</FieldError>}
                {list(people.filter(onTeam), 'team-members')}
              </Section>
              <Section
                id={`${id}-guests`}
                title={t('team.guests')}
                desc={t('team.guestsDesc')}
              >
                {guests.length > 0 ? (
                  list(guests, 'team-guests')
                ) : (
                  <p class={credit}>{t('sharing.nobody')}</p>
                )}
              </Section>
            </>
          ) : loadError ? (
            <FieldError>{errorText(errorCodeOf(loadError))}</FieldError>
          ) : (
            <Delayed>
              <p class={credit} data-testid="loading">
                {t('common.loading')}
              </p>
            </Delayed>
          )}
        </div>
      </div>

      {change && texts && (
        <ConfirmDialog
          title={texts.title}
          body={texts.body}
          confirmLabel={texts.confirm}
          danger={change.kind !== 'role'}
          onCancel={() => setChange(null)}
          onConfirm={() => apply(change)}
          fallbackFocus={() => document.querySelector<HTMLElement>('h1')}
        />
      )}
    </div>
  )
}
