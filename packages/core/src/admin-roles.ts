/**
 * Internal admin-kit operator roles, stored in their own `adminRole` entity so
 * ops permissions never collide with application or workspace roles on the
 * host's `user` table (for example, a workspace `owner` or `admin` is not an
 * ops admin). Works with any `StorePort` (Convex component, SQL/Drizzle, etc.)
 * without modifying the host's auth schema.
 *
 * @experimental
 */

import { KitError, type HostUser } from './host'
import type { IdentityPort, ModelDefinition, StorePort } from './ports'

/** Logical model key for the internal operator roles table. @experimental */
export const ADMIN_ROLE_MODEL = 'adminRole'

const ROLE_TOKEN_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,63}$/
const MAX_ROLES_PER_USER = 16
const MAX_USER_ID_LENGTH = 256
const DEFAULT_LIST_LIMIT = 100
const MAX_LIST_LIMIT = 500

/** One person's internal ops role assignment in Admin Kit. @experimental */
export type AdminRoleRow = {
  id: string
  userId: string
  /** Comma-separated internal ops roles, e.g. `'admin'` or `'support,billing'`. */
  role: string
  grantedBy: string | null
  createdAt: Date
  updatedAt: Date
}

/** Input for granting or updating a person's internal ops role. @experimental */
export type SetAdminRoleInput = {
  userId: string
  /** One role, a comma-separated string, or a list of role names. */
  role: string | readonly string[]
  /** Stable id of the operator who made the change, or `null` for bootstrap/seed. */
  grantedBy?: string | null
}

/** @experimental */
export type ListAdminRolesOptions = {
  limit?: number
  offset?: number
}

/** @experimental */
export type WithAdminRolesOptions = {
  /**
   * What to do when a person has no `adminRole` row:
   * - `'none'` (default): set `user.role` to `null`, ignoring any app/workspace
   *   role on the host user so product roles never grant ops access.
   * - `'keep'`: fall back to `user.role` from the wrapped identity (useful for
   *   bootstrapping with `ADMIN_EMAILS` before migrating operators into the table).
   */
  fallback?: 'none' | 'keep'
}

/** Read and write internal ops roles against any `StorePort`. @experimental */
export type AdminRolesService<Ctx> = {
  getRole(ctx: Ctx, userId: string): Promise<string | null>
  getRecord(ctx: Ctx, userId: string): Promise<AdminRoleRow | null>
  setRole(ctx: Ctx, input: SetAdminRoleInput): Promise<AdminRoleRow>
  revokeRole(ctx: Ctx, userId: string): Promise<boolean>
  listRoles(ctx: Ctx, options?: ListAdminRolesOptions): Promise<AdminRoleRow[]>
}

/**
 * The `adminRole` model as a host-neutral definition, for any schema port
 * (Convex component, Convex host tables, Drizzle, etc.).
 *
 * @experimental
 */
export function buildAdminRoleModels(): ModelDefinition[] {
  return [
    {
      key: ADMIN_ROLE_MODEL,
      defaultName: ADMIN_ROLE_MODEL,
      fields: {
        userId: { type: 'string', required: true, unique: true, input: false },
        role: { type: 'string', required: true, input: false },
        grantedBy: { type: 'string', required: false, input: false },
        createdAt: {
          type: 'date',
          required: true,
          input: false,
          defaultValue: () => new Date(),
        },
        updatedAt: {
          type: 'date',
          required: true,
          input: false,
          defaultValue: () => new Date(),
        },
      },
    },
  ]
}

/**
 * Normalizes and validates one or more internal role names into a canonical
 * comma-separated string (trimmed, deduplicated, order preserved).
 *
 * @experimental
 */
export function normalizeAdminRole(role: string | readonly string[]): string {
  const raw = typeof role === 'string' ? role.split(',') : role
  if (!Array.isArray(raw)) {
    throw new KitError('BAD_REQUEST', 'INVALID_ADMIN_ROLE', 'Admin role must be a string or list')
  }
  const seen = new Set<string>()
  const normalized: string[] = []
  for (const part of raw) {
    if (typeof part !== 'string') {
      throw new KitError('BAD_REQUEST', 'INVALID_ADMIN_ROLE', 'Admin role entries must be strings')
    }
    const token = part.trim()
    if (!token) continue
    if (!ROLE_TOKEN_PATTERN.test(token)) {
      throw new KitError(
        'BAD_REQUEST',
        'INVALID_ADMIN_ROLE',
        `Invalid admin role "${token}": use letters, digits, ".", "_", ":" or "-"`,
      )
    }
    if (!seen.has(token)) {
      seen.add(token)
      normalized.push(token)
    }
  }
  if (normalized.length === 0) {
    throw new KitError('BAD_REQUEST', 'INVALID_ADMIN_ROLE', 'At least one admin role is required')
  }
  if (normalized.length > MAX_ROLES_PER_USER) {
    throw new KitError(
      'BAD_REQUEST',
      'INVALID_ADMIN_ROLE',
      `At most ${MAX_ROLES_PER_USER} admin roles are allowed per user`,
    )
  }
  return normalized.join(',')
}

function assertUserId(userId: string): string {
  if (typeof userId !== 'string') {
    throw new KitError('BAD_REQUEST', 'INVALID_USER_ID', 'userId must be a non-empty string')
  }
  const trimmed = userId.trim()
  if (!trimmed || trimmed !== userId || trimmed.length > MAX_USER_ID_LENGTH) {
    throw new KitError(
      'BAD_REQUEST',
      'INVALID_USER_ID',
      'userId must be a trimmed non-empty string',
    )
  }
  return trimmed
}

/**
 * Creates a typed service for reading, assigning and revoking internal ops
 * roles in the `adminRole` table.
 *
 * @experimental
 */
export function createAdminRoles<Ctx>(store: StorePort<Ctx>): AdminRolesService<Ctx> {
  const table = (ctx: Ctx) => store.store<AdminRoleRow>(ctx, ADMIN_ROLE_MODEL)

  return {
    async getRole(ctx, userId) {
      if (!userId) return null
      const row = await table(ctx).findOne([{ field: 'userId', value: userId }])
      return row?.role ?? null
    },

    async getRecord(ctx, userId) {
      if (!userId) return null
      return table(ctx).findOne([{ field: 'userId', value: userId }])
    },

    async setRole(ctx, input) {
      const userId = assertUserId(input.userId)
      const role = normalizeAdminRole(input.role)
      const grantedBy = input.grantedBy?.trim() || null
      const now = new Date()
      const roles = table(ctx)
      const updated = await roles.updateWhere([{ field: 'userId', value: userId }], {
        role,
        grantedBy,
        updatedAt: now,
      })
      if (updated > 0) {
        const existing = await roles.findOne([{ field: 'userId', value: userId }])
        if (existing) return existing
      }
      return roles.create({
        userId,
        role,
        grantedBy,
        createdAt: now,
        updatedAt: now,
      })
    },

    async revokeRole(ctx, userId) {
      const id = assertUserId(userId)
      const deleted = await table(ctx).deleteWhere([{ field: 'userId', value: id }])
      return deleted > 0
    },

    async listRoles(ctx, options) {
      const limit = Math.min(
        Math.max(1, Math.trunc(options?.limit ?? DEFAULT_LIST_LIMIT)),
        MAX_LIST_LIMIT,
      )
      const offset = Math.max(0, Math.trunc(options?.offset ?? 0))
      return table(ctx).findMany({
        sortBy: { field: 'createdAt', direction: 'desc' },
        limit,
        offset,
      })
    },
  }
}

/**
 * Wraps an `IdentityPort` so human callers get their `role` from Admin Kit's
 * own `adminRole` table instead of the host's `user.role` column.
 *
 * Machine identities (`user.machine === true`, e.g. `tokenIdentity`) pass
 * through unchanged. By default (`fallback: 'none'`), a user with no
 * `adminRole` row gets `role: null` even if the host user carries an app or
 * workspace role.
 *
 * @experimental
 */
export function withAdminRoles<Ctx>(
  identity: IdentityPort<Ctx>,
  store: StorePort<Ctx>,
  options?: WithAdminRolesOptions,
): IdentityPort<Ctx> {
  const roles = createAdminRoles(store)
  const fallback = options?.fallback ?? 'none'

  return {
    id: `${identity.id}+admin-roles`,
    async getUser(ctx, opts): Promise<HostUser | null> {
      const user = await identity.getUser(ctx, opts)
      if (!user || user.machine) return user
      const assigned = await roles.getRole(ctx, user.id)
      const role = assigned ?? (fallback === 'keep' ? (user.role ?? null) : null)
      return { ...user, role }
    },
    ...(identity.findUserById ? { findUserById: identity.findUserById.bind(identity) } : {}),
    ...(identity.findUserByEmail
      ? { findUserByEmail: identity.findUserByEmail.bind(identity) }
      : {}),
    ...(identity.findUsersByIds ? { findUsersByIds: identity.findUsersByIds.bind(identity) } : {}),
    ...(identity.searchUsers ? { searchUsers: identity.searchUsers.bind(identity) } : {}),
  }
}
