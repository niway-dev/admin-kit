/**
 * The host adapter: everything the kit needs from the application it is
 * installed in. Better Auth is the first host (`./better-auth`); the product
 * logic only ever talks to this interface.
 */

export type Logger = {
  error(message: string, ...details: unknown[]): void
  warn(message: string, ...details: unknown[]): void
}

import { evaluateAccess, isAccessConfig, type AccessConfig } from './policies'
import type { IdentityPort, StorePort } from './ports'

export type HostUser = {
  id: string
  email: string
  name?: string | null
  /** Whether the identity provider verified the email. Missing means unverified. */
  emailVerified?: boolean
  /** Comma-separated roles, the Better Auth `admin` plugin's convention. */
  role?: string | null
  /** When the user became an admin; `null` or missing means not an admin. */
  adminSince?: Date | null
  /** Identity claims (for example SSO groups), when the identity adapter has them. */
  claims?: Record<string, unknown>
  /**
   * A program, not a person (`tokenIdentity` sets it). It can pass the admin
   * check, and never acts as the signed-in user: `user` routes refuse it and
   * `optional-user` routes treat it as anonymous.
   */
  machine?: boolean
}

export type Filter = {
  field: string
  operator?: 'eq' | 'ne' | 'in' | 'contains' | 'lt' | 'lte' | 'gt' | 'gte'
  value: string | number | boolean | Date | null | string[]
}

export type RecordQuery = {
  where?: Filter[]
  sortBy?: { field: string; direction: 'asc' | 'desc' }
  limit?: number
  offset?: number
}

/**
 * Typed access to one model in the host's own database. Field names are the
 * kit's logical names; the host maps them to the configured column names, so
 * renaming a model or a field never reaches the code that uses the store.
 */
export interface RecordStore<Row> {
  create(data: Record<string, unknown>): Promise<Row>
  findOne(where: Filter[]): Promise<Row | null>
  findMany(query: RecordQuery): Promise<Row[]>
  count(where?: Filter[]): Promise<number>
  /**
   * Updates every row matching `where` and returns how many changed. With the
   * current status in `where` this is the compare-and-set that makes a
   * transition (and its hook) happen exactly once under concurrent requests.
   */
  updateWhere(where: Filter[], patch: Record<string, unknown>): Promise<number>
  /** Deletes every row matching `where` and returns how many were removed. */
  deleteWhere(where: Filter[]): Promise<number>
}

/**
 * The host as one object: an identity port, a store port, and the request
 * plumbing. The add-on services take this; `withIdentity` swaps its identity.
 */
export interface HostAdapter<Ctx> extends IdentityPort<Ctx>, StorePort<Ctx> {
  readonly id: string
  /** The model's store. `model` is the kit's logical model key. */
  store<Row>(ctx: Ctx, model: string): RecordStore<Row>
  /**
   * The signed-in user of this request, or null. The user record is read
   * fresh, never from a session cache. `authoritative` also re-validates the
   * session itself against the server-side store (admin checks need it).
   */
  getUser(ctx: Ctx, options?: { authoritative?: boolean }): Promise<HostUser | null>
  /** The host's server secret, used to sign the kit's tokens. */
  secret(ctx: Ctx): string
  request(ctx: Ctx): Request | null
  logger(ctx: Ctx): Logger
}

/** What resolving an admin needs: the caller, and the request for access policies. */
export type AdminResolver<Ctx> = Pick<HostAdapter<Ctx>, 'getUser' | 'request' | 'logger'>

export type AdminCheck<Ctx> = (input: { user: HostUser; ctx: Ctx }) => boolean | Promise<boolean>

/** The roles of a comma-separated `role`, trimmed. */
export function rolesOf(user: Pick<HostUser, 'role'>): string[] {
  return (user.role ?? '')
    .split(',')
    .map((role) => role.trim())
    .filter(Boolean)
}

/** The default admin check: the user's role list contains one of `adminRoles`. */
export function roleAdminCheck(adminRoles: readonly string[] = ['admin']): AdminCheck<unknown> {
  return ({ user }) => rolesOf(user).some((role) => adminRoles.includes(role))
}

export type KitErrorStatus =
  | 'BAD_REQUEST'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'TOO_MANY_REQUESTS'

/** A failure the host adapter turns into an HTTP error response. */
export class KitError extends Error {
  constructor(
    readonly status: KitErrorStatus,
    readonly code: string,
    message: string,
    /** Extra fields for the HTTP error body, for example `{ policy }`. */
    readonly details?: Record<string, string>,
  ) {
    super(message)
    this.name = 'KitError'
  }
}

/** Resolves the admin making the request, or throws 401 / 403. */
export async function requireAdmin<Ctx>(
  host: AdminResolver<Ctx>,
  ctx: Ctx,
  check: AdminCheck<Ctx> | AccessConfig,
): Promise<HostUser> {
  const user = await host.getUser(ctx, { authoritative: true })
  if (!user) throw new KitError('UNAUTHORIZED', 'UNAUTHORIZED', 'Sign in to continue')
  if (isAccessConfig(check)) {
    const result = await evaluateAccess(
      check,
      { user, ctx, request: host.request(ctx) },
      host.logger(ctx),
    )
    if (!result.granted) {
      throw new KitError('FORBIDDEN', 'POLICY_DENIED', 'Access policy denied', {
        policy: result.policy,
      })
    }
    return user
  }
  if (!(await check({ user, ctx }))) {
    throw new KitError('FORBIDDEN', 'NOT_AN_ADMIN', 'Admin access is required')
  }
  return user
}
