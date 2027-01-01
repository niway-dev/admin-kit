import {
  type AccessConfig,
  type AdminCheck,
  type DirectoryUser,
  type Filter,
  type IdentityPort,
  type UserDirectoryPort,
  type UserDirectoryQuery,
  type UserStatus,
  KitError,
  withIdentity,
} from '@admin-kit/core'
import {
  assertEndpointsMatchRoutes,
  betterAuthRouteRunner,
  betterAuthRuntime,
  betterAuthSchemaPort,
  type BetterAuthCtx,
  betterAuthHost,
  fromAuthContext,
} from '@admin-kit/core/adapters/better-auth'
import { createAuthEndpoint } from 'better-auth/api'
import { peopleDefinition } from '../definition'
import { buildModels, resolveInvitations, type PeopleCoreOptions } from '../model'

type AuthContextArg = Parameters<typeof fromAuthContext>[0]
type ModelSchemaOverride = { modelName?: string; fields?: Record<string, string> }

export type BetterAuthUserDirectoryOptions = {
  /**
   * `false` makes the directory read-only. By default a status can be changed
   * when the user table has `banned` (the `admin` plugin); `true` skips that check.
   */
  allowStatusUpdate?: boolean
  /**
   * A boolean column of `user` that marks an account as inactive, e.g. a
   * `deactivated` additional field. Give it the default `false`: a row with no
   * value is not counted as active by the status filter.
   */
  inactive?: { field: string }
}

type UserRow = {
  id: string
  email: string
  name?: string | null
  image?: string | null
  banned?: boolean | number | null
  banExpires?: Date | string | number | null
  createdAt: Date | string | number
} & Record<string, unknown>

/** Whether the user table has `banned`: the `admin` plugin, or the host's own field. */
function hasBannedField(options: BetterAuthCtx['options']) {
  return (
    options.plugins?.some((plugin) => plugin.id === 'admin') === true ||
    options.user?.additionalFields?.banned !== undefined
  )
}

/**
 * Better Auth's `user` table as a user directory. `banned` is `blocked` (an
 * expired ban is not), and blocking someone also ends their sessions.
 */
export function betterAuthUserDirectory(
  options: BetterAuthUserDirectoryOptions = {},
): UserDirectoryPort<BetterAuthCtx> {
  const { inactive } = options
  const canBlock = (ctx: BetterAuthCtx) =>
    options.allowStatusUpdate === true || hasBannedField(ctx.options)

  const toUser = (row: UserRow): DirectoryUser => {
    const banned =
      Boolean(row.banned) && (!row.banExpires || new Date(row.banExpires).getTime() > Date.now())
    return {
      id: String(row.id),
      email: row.email,
      name: row.name ?? null,
      avatarUrl: row.image ?? null,
      status: banned ? 'blocked' : inactive && row[inactive.field] ? 'inactive' : 'active',
      createdAt: new Date(row.createdAt),
    }
  }

  const eq = (field: string, value: boolean | null) => ({
    field,
    operator: 'eq' as const,
    value,
  })

  /** The filters of one status, or null when no row can have it. */
  function statusWhere(ctx: BetterAuthCtx, status: UserStatus, searching: boolean) {
    if (status === 'blocked') return canBlock(ctx) ? [eq('banned', true)] : null
    if (status === 'inactive') return inactive ? [eq(inactive.field, true)] : null
    const where: (ReturnType<typeof eq> & { connector?: 'OR' })[] = []
    if (canBlock(ctx)) {
      // A row that predates the column holds NULL. Better Auth has one OR group,
      // which a search needs for email or name.
      if (searching) where.push(eq('banned', false))
      else {
        where.push({ ...eq('banned', false), connector: 'OR' })
        where.push({ ...eq('banned', null), connector: 'OR' })
      }
    }
    if (inactive) where.push(eq(inactive.field, false))
    return where
  }

  const count = (ctx: BetterAuthCtx, where?: Filter[]) =>
    ctx.adapter.count({
      model: 'user',
      ...(where
        ? { where: where.map((f) => ({ field: f.field, operator: f.operator, value: f.value })) }
        : {}),
    })

  const directory: UserDirectoryPort<BetterAuthCtx> = {
    async listUsers(ctx: BetterAuthCtx, query: UserDirectoryQuery) {
      const search = query.search?.trim()
      const where: Record<string, unknown>[] = []
      if (search) {
        const contains = {
          operator: 'contains',
          value: search,
          mode: 'insensitive',
          connector: 'OR',
        }
        where.push({ ...contains, field: 'email' }, { ...contains, field: 'name' })
      }
      if (query.status && query.status !== 'all') {
        const filters = statusWhere(ctx, query.status, Boolean(search))
        if (!filters) return { users: [], total: 0 }
        where.push(...filters)
      }
      const filter = where.length > 0 ? { where: where as never } : {}
      const [rows, total] = await Promise.all([
        ctx.adapter.findMany<UserRow>({
          model: 'user',
          ...filter,
          sortBy: { field: 'createdAt', direction: 'desc' },
          limit: query.limit,
          offset: query.offset ?? 0,
        }),
        ctx.adapter.count({ model: 'user', ...filter }),
      ])
      return { users: rows.map(toUser), total }
    },

    async findUsersByIds(ctx, ids) {
      if (ids.length === 0) return []
      const rows = await ctx.adapter.findMany<UserRow>({
        model: 'user',
        where: [{ field: 'id', operator: 'in', value: [...ids] }],
        limit: ids.length,
      })
      return rows.map(toUser)
    },

    async countByStatus(ctx) {
      const blockable = canBlock(ctx)
      const [total, blocked, marked, markedAndBlocked] = await Promise.all([
        count(ctx),
        blockable ? count(ctx, [{ field: 'banned', value: true }]) : 0,
        inactive ? count(ctx, [{ field: inactive.field, value: true }]) : 0,
        inactive && blockable
          ? count(ctx, [
              { field: inactive.field, value: true },
              { field: 'banned', value: true },
            ])
          : 0,
      ])
      const idle = marked - markedAndBlocked
      return {
        total,
        active: total - blocked - idle,
        ...(inactive ? { inactive: idle } : {}),
        ...(blockable ? { blocked } : {}),
      }
    },
  }

  if (options.allowStatusUpdate !== false) {
    directory.setUserStatus = async (ctx, { userId, status, reason }) => {
      const blockable = canBlock(ctx)
      if ((status === 'blocked' && !blockable) || (status === 'inactive' && !inactive)) {
        throw new KitError(
          'BAD_REQUEST',
          'STATUS_CHANGE_UNAVAILABLE',
          `The user table cannot mark an account as ${status}`,
        )
      }
      const update: Record<string, unknown> = {
        ...(blockable
          ? {
              banned: status === 'blocked',
              banReason: status === 'blocked' ? (reason ?? null) : null,
              banExpires: null,
            }
          : {}),
        ...(inactive ? { [inactive.field]: status === 'inactive' } : {}),
      }
      const changed = await ctx.adapter.updateMany({
        model: 'user',
        where: [{ field: 'id', value: userId }],
        update,
      })
      if (changed === 0) throw new KitError('NOT_FOUND', 'USER_NOT_FOUND', 'User not found')
      // Better Auth checks the ban when a session is created, so end the live ones.
      if (status === 'blocked') {
        await ctx.endpoint?.context.internalAdapter.deleteUserSessions(userId)
      }
    }
  }

  return directory
}

export type PeopleOptions<Extra extends Record<string, unknown> = Record<string, unknown>> = Omit<
  PeopleCoreOptions<BetterAuthCtx, Extra>,
  'directory'
> & {
  /** Default: `betterAuthUserDirectory()`, the `user` table. */
  directory?: UserDirectoryPort<BetterAuthCtx>
  /** Renames the invitations model and its columns, Better Auth's `modelName` / `fields`. */
  schema?: { invitation?: ModelSchemaOverride }
  /** Replaces the default admin check (the `admin` role). Not combinable with `access`. */
  isAdmin?: AdminCheck<BetterAuthCtx>
  /** A policy chain that decides who is an admin. Not combinable with `isAdmin`. */
  access?: AccessConfig
  /** Roles that count as admin by default. Default: `['admin']`. */
  adminRoles?: string[]
  /** Who is calling, instead of the Better Auth session, as in `features()`. @experimental */
  identity?: IdentityPort<BetterAuthCtx>
}

/**
 * People as a Better Auth server plugin: the accounts, optional invitations and
 * your own data on each person, for the admin panel.
 *
 *   betterAuth({
 *     plugins: [admin(), people({ enrich: async (ctx, users) => plansFor(users) })],
 *   })
 */
export const people = <Extra extends Record<string, unknown> = Record<string, unknown>>(
  options: PeopleOptions<Extra> = {},
) => {
  if (options.access && options.isAdmin) {
    throw new Error('people: pass either access or isAdmin, not both')
  }
  const host = options.identity ? withIdentity(betterAuthHost, options.identity) : betterAuthHost
  const directory = options.directory ?? betterAuthUserDirectory()
  // The default directory only offers a status change the user table can hold.
  const isDefaultDirectory = options.directory === undefined
  const definition = peopleDefinition<BetterAuthCtx, Extra>({ ...options, directory, host })
  const { route, schemas, service } = definition
  const invitationsEnabled = resolveInvitations(options.invitations).enabled

  const run = betterAuthRouteRunner(
    betterAuthRuntime({
      ...(options.identity ? { identity: options.identity } : {}),
      ...((options.access ?? options.isAdmin) ? { admin: options.access ?? options.isAdmin } : {}),
      ...(options.adminRoles ? { adminRoles: options.adminRoles } : {}),
    }),
  )

  // Filled in `init`, when Better Auth hands over its context.
  let provideContext!: (context: AuthContextArg) => void
  const authContext = new Promise<AuthContextArg>((resolve) => {
    provideContext = resolve
  })

  const invitationEndpoints = {
    peopleInvitations: createAuthEndpoint(
      '/people/invitations',
      { method: 'GET', query: schemas.invitations },
      (c) => run(c, route.peopleInvitations, c.query, (out) => c.json(out)),
    ),
    peopleInvite: createAuthEndpoint(
      '/people/invitations/create',
      { method: 'POST', body: schemas.invite },
      (c) => run(c, route.peopleInvite, c.body, (out) => c.json(out)),
    ),
    peopleRevoke: createAuthEndpoint(
      '/people/invitations/revoke',
      { method: 'POST', body: schemas.revoke },
      (c) => run(c, route.peopleRevoke, c.body, (out) => c.json(out)),
    ),
  }

  return {
    id: 'people' as const,
    /** The host-neutral definition this plugin mounts. @experimental */
    definition,
    schema: betterAuthSchemaPort.emit(
      buildModels({ invitations: invitationsEnabled }),
      options.schema,
    ),

    init(context: AuthContextArg) {
      // Both plugins would own the `invitation` model, and one would break the other.
      if (invitationsEnabled && context.options.plugins?.some((p) => p.id === 'organization')) {
        throw new Error(
          'people: the organization plugin also has an "invitation" model; pass invitations: false',
        )
      }
      if (isDefaultDirectory && !hasBannedField(context.options)) {
        delete directory.setUserStatus
      }
      provideContext(context)
      if (!invitationsEnabled) return
      return {
        options: {
          databaseHooks: {
            user: {
              create: {
                async after(user: { email: string }, endpoint: unknown) {
                  try {
                    await service.userSignedUp(fromAuthContext(context, endpoint as never), user)
                  } catch (error) {
                    // Never fail a sign-up over an invitation's bookkeeping.
                    context.logger.error('admin-kit: could not accept the invitation', error)
                  }
                },
              },
            },
          },
        },
      }
    },

    /** Whether the email holds a pending invitation, for your own sign-up hook. */
    async isInvited(email: string): Promise<boolean> {
      return service.isInvited(fromAuthContext(await authContext, null), email)
    },

    // Each path is written out so the Better Auth client can type its method
    // names; `assertEndpointsMatchRoutes` checks they match the definition.
    endpoints: assertEndpointsMatchRoutes('people', definition.routes, {
      peopleConfig: createAuthEndpoint('/people/config', { method: 'GET' }, (c) =>
        run(c, route.peopleConfig, undefined, (out) => c.json(out)),
      ),
      peopleList: createAuthEndpoint('/people/list', { method: 'GET', query: schemas.list }, (c) =>
        run(c, route.peopleList, c.query, (out) => c.json(out)),
      ),
      peopleSetStatus: createAuthEndpoint(
        '/people/set-status',
        { method: 'POST', body: schemas.setStatus },
        (c) => run(c, route.peopleSetStatus, c.body, (out) => c.json(out)),
      ),
      peopleRunAction: createAuthEndpoint(
        '/people/run-action',
        { method: 'POST', body: schemas.runAction },
        (c) => run(c, route.peopleRunAction, c.body, (out) => c.json(out)),
      ),
      ...((invitationsEnabled ? invitationEndpoints : {}) as typeof invitationEndpoints),
    }),
  }
}

export type PeoplePlugin = ReturnType<typeof people>
