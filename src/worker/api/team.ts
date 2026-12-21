/** The team page (owners only): who is here, inviting to the team, changing roles and removing people. */
import { Hono } from 'hono'
import type {
  TeamDto,
  TeamInviteResultDto,
  TeamPersonDto
} from '../../shared/api'
import {
  changeRoleSchema,
  resendInviteSchema,
  teamInviteSchema
} from '../../shared/schemas'
import type { OwnerEnv } from '../env'
import { ownerOnly } from '../lib/access'
import { ApiError } from '../lib/errors'
import {
  changeRole,
  listTeam,
  removePerson,
  sendTeamInvite,
  withdrawTeamInvite
} from '../lib/team'
import { valid } from '../lib/validate'
import { guestAccount } from './people'

export const teamRoutes = new Hono<OwnerEnv>()
  .use('/admin/team', ownerOnly)
  .use('/admin/team/*', ownerOnly)
  .get('/admin/team', async (c) =>
    c.json<TeamDto>({ people: await listTeam(c) })
  )
  /** They stay a guest until they use the invite. */
  .post('/admin/team', valid('json', teamInviteSchema), async (c) => {
    const { email, name, role, locale } = c.req.valid('json')
    const person = await guestAccount(c.var.db, email, name)

    if (person.role !== 'guest') {
      throw new ApiError(409, 'ALREADY_ON_TEAM', 'Already on the team')
    }

    return c.json<TeamInviteResultDto>(
      await sendTeamInvite(c, person.id, locale, role)
    )
  })
  .post(
    '/admin/team/:userId/invite',
    valid('json', resendInviteSchema),
    async (c) =>
      c.json<TeamInviteResultDto>(
        await sendTeamInvite(
          c,
          c.req.param('userId'),
          c.req.valid('json').locale
        )
      )
  )
  .delete('/admin/team/:userId/invite', async (c) => {
    await withdrawTeamInvite(c.var.db, c.req.param('userId'))

    return c.body(null, 204)
  })
  .patch('/admin/team/:userId', valid('json', changeRoleSchema), async (c) =>
    c.json<TeamPersonDto>(
      await changeRole(c, c.req.param('userId'), c.req.valid('json').role)
    )
  )
  .delete('/admin/team/:userId', async (c) => {
    await removePerson(c, c.req.param('userId'))

    return c.body(null, 204)
  })
