/** Instance roles, shared by Better Auth's admin plugin in the Worker and its client. */
import { createAccessControl } from 'better-auth/plugins/access'
import { defaultStatements } from 'better-auth/plugins/admin/access'

export type Role = 'owner' | 'member' | 'guest'

export const accessControl = createAccessControl(defaultStatements)

const none = { user: [], session: [] } as const

/** No impersonation, and nobody sets another person's email or password. */
export const roles = {
  owner: accessControl.newRole({
    user: ['create', 'list', 'get', 'update', 'set-role', 'delete'],
    session: ['list', 'revoke', 'delete']
  }),
  member: accessControl.newRole(none),
  guest: accessControl.newRole(none)
}
