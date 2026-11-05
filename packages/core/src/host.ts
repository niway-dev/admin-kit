/**
 * The host adapter: everything the kit needs from the application it is
 * installed in. Better Auth is the first host (`./better-auth`); the product
 * logic only ever talks to this interface.
 */

export type Logger = {
  error(message: string, ...details: unknown[]): void
  warn(message: string, ...details: unknown[]): void
}

export type HostUser = {
  id: string
  email: string
  name?: string | null
  /** Comma-separated roles, the Better Auth `admin` plugin's convention. */
  role?: string | null
  /**
   * Whether the host verified that the person controls `email`. An unverified
   * email is only a claim: anyone can sign up with someone else's address.
   */
  emailVerified?: boolean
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

export interface HostAdapter<Ctx> {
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

export type AdminCheck<Ctx> = (input: { user: HostUser; ctx: Ctx }) => boolean | Promise<boolean>

/** The default admin check: the user's role list contains one of `adminRoles`. */
export function roleAdminCheck(adminRoles: readonly string[] = ['admin']): AdminCheck<unknown> {
  return ({ user }) => {
    const roles = (user.role ?? '').split(',').map((role) => role.trim())
    return roles.some((role) => adminRoles.includes(role))
  }
}

export type KitErrorStatus = 'BAD_REQUEST' | 'UNAUTHORIZED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT'

/** A failure the host adapter turns into an HTTP error response. */
export class KitError extends Error {
  constructor(
    readonly status: KitErrorStatus,
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'KitError'
  }
}

/** Resolves the admin making the request, or throws 401 / 403. */
export async function requireAdmin<Ctx>(
  host: HostAdapter<Ctx>,
  ctx: Ctx,
  check: AdminCheck<Ctx>,
): Promise<HostUser> {
  const user = await host.getUser(ctx, { authoritative: true })
  if (!user) throw new KitError('UNAUTHORIZED', 'UNAUTHORIZED', 'Sign in to continue')
  if (!(await check({ user, ctx }))) {
    throw new KitError('FORBIDDEN', 'NOT_AN_ADMIN', 'Admin access is required')
  }
  return user
}
