// What an admin may do once the admin gate (`requireAdmin`) has let them in.
import type { AdminAction } from './actions'
import { type HostUser, rolesOf } from './host'

/**
 * The 403 code of a caller who passed the admin check but may not run one
 * operation. The panel hides a module that answers it, unlike any other 403.
 */
export const OPERATION_DENIED = 'OPERATION_DENIED'

/** The kit's own operations. The ids are stable across releases. */
export const ADMIN_OPERATIONS = [
  'people.read',
  'people.invite',
  'people.revoke',
  'people.status',
  'people.export',
  'people.delete',
  'people.tags',
  'people.notes.read',
  'people.notes.write',
  'people.notes.moderate',
  'people.sessions.read',
  'people.sessions.revoke',
  'people.sessions.revoke-all',
  'people.invite-codes.read',
  'people.invite-codes.create',
  'people.invite-codes.revoke',
  'waitlist.read',
  'waitlist.decide',
  'waitlist.retry',
  'early-access.read',
  'early-access.decide',
  'early-access.grant',
  'early-access.revoke',
  'early-access.retry',
  'features.read',
  'features.configure',
  'features.grant',
  'features.revoke',
  'banners.read',
  'banners.edit',
  'banners.publish',
  'feedback.read',
  'feedback.publish',
  'feedback.status',
] as const

export type AdminOperation = (typeof ADMIN_OPERATIONS)[number]

/** The modules whose config may declare custom actions. */
type ActionModule = 'waitlist' | 'early-access' | 'people'

export type AdminModule = ActionModule | 'features' | 'banners' | 'feedback'

/** A built-in operation, or one of your custom actions as `<module>.action.<id>`. */
export type PermissionId = AdminOperation | `${ActionModule}.action.${string}`

/** `*` is every operation, for people only: a machine caller needs each one listed. */
export type PermissionGrant = PermissionId | '*'

/** Role name to what that role may do. */
export type Permissions = Readonly<Record<string, readonly PermissionGrant[]>>

const CUSTOM_ACTION = /^(waitlist|early-access|people)\.action\.[a-z][a-z0-9-]*$/

function isGrant(value: unknown): value is PermissionGrant {
  if (typeof value !== 'string') return false
  return (
    value === '*' ||
    (ADMIN_OPERATIONS as readonly string[]).includes(value) ||
    CUSTOM_ACTION.test(value)
  )
}

/** Throws on a map that would silently deny, or mean something else than it says. */
export function assertValidPermissions(permissions: unknown): asserts permissions is Permissions {
  const plain =
    typeof permissions === 'object' && permissions !== null && !Array.isArray(permissions)
  const roles = plain ? Object.entries(permissions) : []
  if (roles.length === 0) {
    throw new Error('admin-kit: permissions must map at least one role to its operations')
  }
  for (const [role, grants] of roles) {
    if (!role || role !== role.trim() || role.includes(',')) {
      throw new Error(`admin-kit: permissions has an invalid role name "${role}"`)
    }
    if (!Array.isArray(grants) || grants.length === 0) {
      throw new Error(`admin-kit: permissions.${role} must list at least one operation`)
    }
    // By index: an `undefined` entry or a hole is a bad grant too.
    const unknown = grants.findIndex((grant) => !isGrant(grant))
    if (unknown >= 0) {
      throw new Error(
        `admin-kit: permissions.${role} has an unknown operation "${grants[unknown]}"`,
      )
    }
  }
}

/** Whether any of the caller's roles grants the operation. */
export function isPermitted(permissions: Permissions, user: HostUser, operation: string): boolean {
  return rolesOf(user).some(
    (role) =>
      Object.hasOwn(permissions, role) &&
      permissions[role]!.some(
        (grant) => grant === operation || (grant === '*' && user.machine !== true),
      ),
  )
}

/** Answers for one caller. Route handlers get it only when a map is configured. */
export type Can = (operation: PermissionId) => boolean

/** The `operations` of a config route: what this caller may run. Absent without a map. */
export function describeOperations(
  module: AdminModule,
  can: Can | undefined,
): { operations?: AdminOperation[] } {
  if (!can) return {}
  return {
    operations: ADMIN_OPERATIONS.filter((op) => op.startsWith(`${module}.`) && can(op)),
  }
}

/** The custom actions this caller may run. */
export function permittedActions<Entry>(
  module: ActionModule,
  actions: readonly AdminAction<Entry>[],
  can: Can | undefined,
): readonly AdminAction<Entry>[] {
  return can ? actions.filter((action) => can(`${module}.action.${action.id}`)) : actions
}
