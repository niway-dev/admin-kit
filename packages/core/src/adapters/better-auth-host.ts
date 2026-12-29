import type { AuthContext, GenericEndpointContext } from 'better-auth'
import { APIError, getAuthoritativeSessionFromCtx, getSessionFromCtx } from 'better-auth/api'
import type {
  AdminCheck,
  Filter,
  HostAdapter,
  HostUser,
  Logger,
  RecordQuery,
  RecordStore,
} from '../host'
import { KitError, roleAdminCheck } from '../host'
import type { IdentityUserRef } from '../ports'

/**
 * What the Better Auth host needs to serve one operation. It is built from an
 * endpoint context, or from the auth context inside a database hook, where no
 * endpoint (and possibly no request) exists.
 */
export type BetterAuthCtx = {
  adapter: AuthContext['adapter']
  logger: Logger
  request: Request | null
  /** Present when the operation runs inside an endpoint; needed to read the session. */
  endpoint: GenericEndpointContext | null
  /** Better Auth's server secret, used to sign the kit's tokens. */
  secret: string
  /** The host's Better Auth options, e.g. to find the `admin` plugin's settings. */
  options: AuthContext['options']
}

export function fromEndpoint(ctx: GenericEndpointContext): BetterAuthCtx {
  return {
    adapter: ctx.context.adapter,
    logger: ctx.context.logger,
    request: ctx.request ?? null,
    endpoint: ctx,
    secret: ctx.context.secret,
    options: ctx.context.options,
  }
}

export function fromAuthContext(
  context: AuthContext,
  endpoint: GenericEndpointContext | null,
): BetterAuthCtx {
  return {
    adapter: context.adapter,
    logger: context.logger,
    request: endpoint?.request ?? null,
    endpoint,
    secret: context.secret,
    options: context.options,
  }
}

const toWhere = (filters: Filter[]) =>
  filters.map((filter) => ({
    field: filter.field,
    operator: filter.operator ?? 'eq',
    value: filter.value,
  }))

/** A Better Auth adapter call on `model` (the schema key, never the renamed table). */
function storeFor<Row>(ctx: BetterAuthCtx, model: string): RecordStore<Row> {
  const { adapter } = ctx
  return {
    create: (data) => adapter.create<Record<string, unknown>, Row>({ model, data }),
    findOne: (where) => adapter.findOne<Row>({ model, where: toWhere(where) }),
    findMany: (query: RecordQuery) =>
      adapter.findMany<Row>({
        model,
        where: query.where ? toWhere(query.where) : undefined,
        sortBy: query.sortBy,
        limit: query.limit,
        offset: query.offset,
      }),
    count: (where) => adapter.count({ model, where: where ? toWhere(where) : undefined }),
    updateWhere: (where, patch) =>
      adapter.updateMany({ model, where: toWhere(where), update: patch }),
    deleteWhere: (where) => adapter.deleteMany({ model, where: toWhere(where) }),
  }
}

/** A date column comes back as a `Date` or, from some adapters, an ISO string. */
function toDate(value: Date | string | number | null | undefined): Date | null {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

export const betterAuthHost: HostAdapter<BetterAuthCtx> = {
  id: 'better-auth',
  store: storeFor,
  async getUser(ctx, options): Promise<HostUser | null> {
    if (!ctx.endpoint) return null
    const session = options?.authoritative
      ? await getAuthoritativeSessionFromCtx(ctx.endpoint)
      : await getSessionFromCtx(ctx.endpoint)
    if (!session) return null
    // The session's copy of the user may come from the cookie cache, so a
    // demoted admin or a changed email would linger until it expires. Role and
    // verification are read from the user row on every call.
    const user = await ctx.adapter.findOne<Record<string, unknown>>({
      model: 'user',
      where: [{ field: 'id', value: session.user.id }],
    })
    if (!user) return null
    return {
      id: String(user.id),
      email: String(user.email),
      name: typeof user.name === 'string' ? user.name : null,
      role: typeof user.role === 'string' ? user.role : null,
      emailVerified: user.emailVerified === true,
      adminSince: toDate(user.adminSince as Date | string | null | undefined),
    }
  },
  // Directory lookups over Better Auth's `user` table, the queries the add-ons
  // ran themselves before they went through the identity port.
  async findUserById(ctx, id) {
    const row = await storeFor<UserRow>(ctx, 'user').findOne([{ field: 'id', value: id }])
    return row ? toUserRef(row) : null
  },
  async findUserByEmail(ctx, email) {
    const row = await storeFor<UserRow>(ctx, 'user').findOne([{ field: 'email', value: email }])
    return row ? toUserRef(row) : null
  },
  async findUsersByIds(ctx, ids) {
    if (ids.length === 0) return []
    const rows = await storeFor<UserRow>(ctx, 'user').findMany({
      where: [{ field: 'id', operator: 'in', value: [...ids] }],
      limit: ids.length,
    })
    return rows.map(toUserRef)
  },
  async searchUsers(ctx, query, limit) {
    const contains = { operator: 'contains', value: query, mode: 'insensitive' } as const
    const rows = await ctx.adapter.findMany<UserRow>({
      model: 'user',
      where: [
        { ...contains, field: 'email', connector: 'OR' },
        { ...contains, field: 'name', connector: 'OR' },
      ],
      sortBy: { field: 'email', direction: 'asc' },
      limit,
    })
    return rows.map(toUserRef)
  },
  secret: (ctx) => ctx.secret,
  request: (ctx) => ctx.request,
  logger: (ctx) => ctx.logger,
}

type UserRow = { id: string; email: string; name?: string | null; emailVerified?: boolean }

function toUserRef(row: UserRow): IdentityUserRef {
  return { id: row.id, email: row.email, name: row.name ?? null, emailVerified: row.emailVerified }
}

type AdminPluginOptions = { adminUserIds?: string[]; adminRoles?: string | string[] }

/** The options of the Better Auth `admin` plugin, when the host registered it. */
function adminPluginOptions(ctx: BetterAuthCtx): AdminPluginOptions | undefined {
  const plugin = ctx.options.plugins?.find((candidate) => candidate.id === 'admin') as
    | { options?: AdminPluginOptions }
    | undefined
  return plugin?.options
}

/**
 * The default admin check on Better Auth. A user is an admin when their id is
 * in the `admin` plugin's `adminUserIds`, or their role list contains one of
 * `adminRoles` (the kit option, else the `admin` plugin's `adminRoles`, else
 * `['admin']`). Anything else, including a missing role, is not an admin.
 */
export function betterAuthAdminCheck(adminRoles?: readonly string[]): AdminCheck<BetterAuthCtx> {
  return (input) => {
    const plugin = adminPluginOptions(input.ctx)
    if (plugin?.adminUserIds?.includes(input.user.id)) return true
    const pluginRoles =
      typeof plugin?.adminRoles === 'string' ? plugin.adminRoles.split(',') : plugin?.adminRoles
    const roles = (adminRoles ?? pluginRoles ?? ['admin']).map((role) => role.trim())
    return roleAdminCheck(roles)(input)
  }
}

/** Turns a `KitError` into the HTTP error Better Auth sends; rethrows anything else. */
export function toApiError(error: unknown): never {
  if (error instanceof KitError) {
    throw APIError.fromStatus(error.status, {
      ...error.details,
      code: error.code,
      message: error.message,
    })
  }
  throw error
}

const warnedRateLimit = new WeakSet<object>()

export const UNSAFE_RATE_LIMIT_WARNING =
  "admin-kit: Better Auth's rate limiter is on but reads the client IP from its default " +
  'x-forwarded-for header. Unless your proxy overwrites that header, a client can set it and ' +
  'skip the per-IP limits; behind a proxy that appends to it, every request shares one bucket. ' +
  "Set advanced.ipAddress.ipAddressHeaders to a header only your edge sets (['cf-connecting-ip'] " +
  'on Cloudflare) or advanced.ipAddress.trustedProxies. See the production checklist.'

/**
 * Warns once per Better Auth instance when its limiter is on but nothing tells
 * it which IP header to trust. The kit's per-IP rules then key on a header the
 * client may control (see `docs/features/rate-limiting.md`). The kit never
 * reads the header itself; it only points at the host's configuration.
 */
export function warnUnsafeRateLimitConfig(
  context: Pick<AuthContext, 'options' | 'logger'> & { rateLimit?: { enabled?: boolean } },
): void {
  if (warnedRateLimit.has(context.options)) return
  warnedRateLimit.add(context.options)
  if (context.rateLimit?.enabled !== true) return
  const ip = context.options.advanced?.ipAddress
  if (ip?.disableIpTracking) return
  if (ip?.ipAddressHeaders?.length || ip?.trustedProxies?.length) return
  context.logger.warn(UNSAFE_RATE_LIMIT_WARNING)
}
