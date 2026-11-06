import type { AuthContext, GenericEndpointContext } from 'better-auth'
import { APIError, getSessionFromCtx } from 'better-auth/api'
import type { Filter, HostAdapter, HostUser, Logger, RecordQuery, RecordStore } from './host'
import { KitError } from './host'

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
}

export function fromEndpoint(ctx: GenericEndpointContext): BetterAuthCtx {
  return {
    adapter: ctx.context.adapter,
    logger: ctx.context.logger,
    request: ctx.request ?? null,
    endpoint: ctx,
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
  async getUser(ctx): Promise<HostUser | null> {
    if (!ctx.endpoint) return null
    const session = await getSessionFromCtx(ctx.endpoint)
    if (!session) return null
    const { id, email, name } = session.user
    const { emailVerified } = session.user
    const extra = session.user as { role?: string | null; adminSince?: Date | string | null }
    return {
      id,
      email,
      name,
      emailVerified,
      role: extra.role ?? null,
      adminSince: toDate(extra.adminSince),
    }
  },
  request: (ctx) => ctx.request,
  logger: (ctx) => ctx.logger,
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
