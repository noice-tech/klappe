/** Instance roles, shared by Better Auth's admin plugin in the Worker and its client. */
import { createAccessControl } from 'better-auth/plugins/access'
import { defaultStatements } from 'better-auth/plugins/admin/access'

export type Role = 'owner' | 'member' | 'guest'

export const TEAM_ROLES = ['member', 'owner'] as const

export type TeamRole = (typeof TEAM_ROLES)[number]

/** Owners and team members, who can do everything in every folder. */
export const isTeamRole = (role: Role | undefined) =>
  role === 'owner' || role === 'member'

/**
 * What a guest may do in a folder shared with them. `view`: browse and download. `upload`: also upload, and
 * delete what they uploaded.
 */
export const FOLDER_ROLES = ['view', 'upload'] as const

export type FolderRole = (typeof FOLDER_ROLES)[number]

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
