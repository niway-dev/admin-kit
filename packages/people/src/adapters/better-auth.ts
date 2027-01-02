import {
  type AccessConfig,
  type AdminCheck,
  type DirectorySession,
  type DirectoryUser,
  type Filter,
  type IdentityPort,
  type UserDirectoryPort,
  type UserDirectoryQuery,
  type UserStatus,
  KitError,
  pickFields,
  rolesOf,
  withIdentity,
  type Permissions,
} from '@admin-kit/core'
import {
  assertEndpointsMatchRoutes,
  betterAuthNoStoreHooks,
  betterAuthRouteRunner,
  betterAuthRuntime,
  betterAuthSchemaPort,
  betterAuthSiblings,
  type BetterAuthCtx,
  betterAuthAdminCheck,
  betterAuthHost,
  fromAuthContext,
} from '@admin-kit/core/adapters/better-auth'
import {
  createAuthEndpoint,
  getAuthoritativeSessionFromCtx,
  getSessionFromCtx,
} from 'better-auth/api'
import { deviceLabel } from '../device'
import type { InviteClaim } from '../invite-codes'
import { peopleDefinition } from '../definition'
import {
  INVITE_CODE_MODEL,
  buildModels,
  resolveInvitations,
  type InviteCodeAtomic,
  type PeopleCoreOptions,
} from '../model'

type AuthContextArg = Parameters<typeof fromAuthContext>[0]
type ModelSchemaOverride = { modelName?: string; fields?: Record<string, string> }

export type BetterAuthUserDirectoryOptions = {
  /**
   * By default a status can be changed only with the `admin` plugin, which is what
   * makes `banned` stop sign-ins. `true` allows it without the plugin, when your own
   * code enforces the column; `false` makes the directory read-only.
   */
  allowStatusUpdate?: boolean
  /**
   * A boolean column of `user` that marks an account as inactive, e.g. a
   * `deactivated` additional field. Give it the default `false`: a row with no
   * value is not counted as active by the status filter.
   */
  inactive?: { field: string }
  /**
   * Lets `accountDeletion` delete accounts through Better Auth, with its
   * `databaseHooks.user.delete` hooks. Without it no account can be deleted: your
   * own tables must cascade from `user` or be cleaned by such a hook. Default: `false`.
   */
  allowDelete?: boolean
  /**
   * Columns of `user` to add to an account export, e.g. `['locale', 'company']`.
   * Only these are read; never name a secret.
   */
  exportFields?: readonly string[]
}

type UserRow = {
  id: string
  email: string
  name?: string | null
  image?: string | null
  banned?: boolean | number | null
  banReason?: string | null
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

const hasAdminPlugin = (options: BetterAuthCtx['options']) =>
  options.plugins?.some((plugin) => plugin.id === 'admin') === true

/** A filter of Better Auth's, which also has `not_in`. */
type Where = Omit<Filter, 'operator'> & { operator?: Filter['operator'] | 'not_in' }

/** How many banned rows are read at a time. */
const BANNED_PAGE = 500

type SessionRow = {
  id: string
  userId: string
  token: string
  userAgent?: string | null
  createdAt: Date | string | number
  expiresAt: Date | string | number
}

/** Better Auth's default for `session.cookieCache.maxAge`. */
const COOKIE_CACHE_SECONDS = 300

/**
 * Whether the session table is the record of who is signed in. With a secondary
 * storage it is only when rows are written there and deleted when a session ends,
 * which is Better Auth's own rule.
 */
function sessionsInDatabase({ secondaryStorage, session }: BetterAuthCtx['options']) {
  return (
    !secondaryStorage ||
    (session?.storeSessionInDatabase === true && session.preserveSessionInDatabase !== true)
  )
}

/** Better Auth's session store, which knows every place a session is kept. */
function sessionStore(ctx: BetterAuthCtx) {
  if (!ctx.endpoint) throw new Error('admin-kit: sessions need a request')
  return ctx.endpoint.context.internalAdapter
}

const isLive = (row: { expiresAt: Date | string | number }) =>
  new Date(row.expiresAt).getTime() > Date.now()

const liveRowsOf = (userId: string) => [
  { field: 'userId', value: userId },
  { field: 'expiresAt', operator: 'gt' as const, value: new Date() },
]

/** One live session of that account, and of no other. */
async function findSessionRow(ctx: BetterAuthCtx, userId: string, sessionId: string) {
  if (sessionsInDatabase(ctx.options)) {
    return ctx.adapter.findOne<SessionRow>({
      model: 'session',
      where: [{ field: 'id', value: sessionId }, ...liveRowsOf(userId)],
    })
  }
  const rows = (await sessionStore(ctx).listSessions(userId)) as SessionRow[]
  return rows.find((row) => String(row.id) === sessionId && isLive(row)) ?? null
}

async function currentSessionId(ctx: BetterAuthCtx): Promise<string | null> {
  if (!ctx.endpoint) return null
  try {
    const current = await getSessionFromCtx(ctx.endpoint)
    return current ? String(current.session.id) : null
  } catch {
    return null
  }
}

type SecondaryStorage = NonNullable<BetterAuthCtx['options']['secondaryStorage']>

/** Better Auth's `active-sessions-<userId>` list: the tokens of an account's cached sessions. */
async function cachedSessions(storage: SecondaryStorage, userId: string) {
  const stored: unknown = await storage.get(`active-sessions-${userId}`)
  if (!stored) return []
  return (typeof stored === 'string' ? JSON.parse(stored) : stored) as {
    token: string
    expiresAt: number
  }[]
}

/**
 * Drops one token from Better Auth's `active-sessions-<userId>` list. Its own
 * `deleteSession` does this only while the cached copy is still there to name the account.
 */
async function unlistSession(storage: SecondaryStorage, userId: string, token: string) {
  const key = `active-sessions-${userId}`
  const list = await cachedSessions(storage, userId)
  if (list.length === 0) return
  const now = Date.now()
  const left = list.filter((entry) => entry.token !== token && entry.expiresAt > now)
  const ttl = Math.floor((Math.max(0, ...left.map((entry) => entry.expiresAt)) - now) / 1000)
  if (ttl > 0) await storage.set(key, JSON.stringify(left), ttl)
  else await storage.delete(key)
}

/** The shortest lifetime every storage takes: Cloudflare KV refuses less. */
const DEAD_COPY_SECONDS = 60

/** A cached copy that signs nobody in: gone, or overwritten. */
const isDeadCopy = (value: unknown) => value === null || value === undefined || value === 'null'

/** Deletes the cached copies of the sessions that ended and are still there. */
async function dropCachedCopies(
  ctx: BetterAuthCtx,
  storage: SecondaryStorage,
  userId: string,
  tokens: string[],
) {
  if (tokens.length === 0) return
  // A delete hook of the host's can refuse: a session whose row is still live stays.
  const kept = ctx.options.session?.storeSessionInDatabase
    ? await ctx.adapter.findMany<SessionRow>({
        model: 'session',
        where: [...liveRowsOf(userId), { field: 'token', operator: 'in', value: tokens }],
        limit: tokens.length,
      })
    : []
  const live = new Set(kept.map((row) => row.token))
  let failed = false
  for (const token of tokens) {
    if (live.has(token) || isDeadCopy(await storage.get(token))) continue
    try {
      await storage.delete(token)
      // A delete can fail without saying so: read it back.
      if (!isDeadCopy(await storage.get(token))) throw new Error('the copy is still there')
    } catch {
      failed = true
      try {
        // A copy that reads as no session signs nobody in.
        await storage.set(token, 'null', DEAD_COPY_SECONDS)
      } catch {
        // The storage takes no writes either. Ending all again finds the copy.
      }
    }
  }
  // The storage's own error may quote the token.
  if (failed) throw new Error('admin-kit: the secondary storage could not delete a session')
}

/**
 * Ends every session of an account. Where the storage cannot delete, Better Auth 1.7.7
 * only logs it and the cached copies keep signing in; newer versions refuse them.
 */
async function endAllSessions(ctx: BetterAuthCtx, userId: string) {
  const store = sessionStore(ctx)
  const storage = ctx.options.secondaryStorage
  // Read first: a sign-in made meanwhile is a new session.
  const cached = storage ? await cachedSessions(storage, userId) : []
  try {
    await store.deleteUserSessions(userId)
  } finally {
    if (storage) await dropListed(ctx, storage, userId, cached)
  }
}

type CachedSession = { token: string; expiresAt: number }

/**
 * `dropCachedCopies` for sessions read before they were ended. Better Auth may
 * have unlisted one whose copy stayed, so those go back on the account's list:
 * it is the only way a retry finds them.
 */
async function dropListed(
  ctx: BetterAuthCtx,
  storage: SecondaryStorage,
  userId: string,
  sessions: CachedSession[],
) {
  try {
    const tokens = sessions.map((session) => session.token)
    await dropCachedCopies(ctx, storage, userId, tokens)
  } catch (error) {
    try {
      await relist(storage, userId, sessions)
    } catch {
      // The storage takes no writes. The failure is reported either way.
    }
    throw error
  }
}

async function relist(storage: SecondaryStorage, userId: string, sessions: CachedSession[]) {
  const listed = await cachedSessions(storage, userId)
  const all = new Map([...sessions, ...listed].map((session) => [session.token, session]))
  const now = Date.now()
  const left = [...all.values()].filter((session) => session.expiresAt > now)
  const ttl = Math.floor((Math.max(0, ...left.map((session) => session.expiresAt)) - now) / 1000)
  if (ttl > 0) await storage.set(`active-sessions-${userId}`, JSON.stringify(left), ttl)
}

/** Whether the database has a session table at all. */
const hasSessionTable = ({ secondaryStorage, session }: BetterAuthCtx['options']) =>
  !secondaryStorage || session?.storeSessionInDatabase === true

/**
 * Deletes an account and then looks: a delete hook of the host's can refuse
 * without throwing, and Better Auth 1.7.7 only logs a storage that cannot
 * delete. Anything left throws. Safe to run again, also once the user is gone.
 */
async function eraseAccount(ctx: BetterAuthCtx, userId: string) {
  const store = sessionStore(ctx)
  const storage = ctx.options.secondaryStorage
  const where = [{ field: 'userId', value: userId }]
  // Read first: deleting removes what names the cached copies.
  const cached = storage ? await cachedSessions(storage, userId) : []
  if (storage && hasSessionTable(ctx.options)) {
    // Rows of ended sessions too: their copies may have stayed.
    const rows = await ctx.adapter.findMany<SessionRow>({ model: 'session', where })
    for (const row of rows) {
      cached.push({ token: row.token, expiresAt: new Date(row.expiresAt).getTime() })
    }
  }
  try {
    await store.deleteUser(userId)
  } finally {
    if (storage) await dropListed(ctx, storage, userId, cached)
  }
  const left: string[] = []
  if (await ctx.adapter.findOne({ model: 'user', where: [{ field: 'id', value: userId }] })) {
    left.push('the user')
  }
  if ((await ctx.adapter.count({ model: 'account', where })) > 0) left.push('sign-in methods')
  if (hasSessionTable(ctx.options)) {
    if ((await ctx.adapter.count({ model: 'session', where })) > 0) left.push('sessions')
  }
  if (left.length > 0) {
    // With the cached copies listed again, a retry still finds them.
    if (storage) await relist(storage, userId, cached)
    throw new Error(`admin-kit: the account could not be fully deleted: ${left.join(', ')} left`)
  }
}

const sessionsNotEnded = () =>
  new KitError('CONFLICT', 'SESSIONS_NOT_ENDED', 'The session could not be ended. Try again.')

/**
 * The database adapters whose `incrementOne` checks its `where` and writes in one
 * atomic step (read in Better Auth 1.7.32): Kysely and Drizzle use one
 * `UPDATE ... WHERE ... RETURNING`, or on MySQL a locking read in a transaction;
 * MongoDB uses `findOneAndUpdate`; memory has no `await` between check and write.
 * Prisma's depends on the query its engine emits, and an adapter without its own
 * falls back to a read and then `updateMany`: neither is confirmed by its source.
 */
const ATOMIC_ADAPTERS: ReadonlySet<string> = new Set([
  'kysely',
  'drizzle',
  'mongodb-adapter',
  'memory',
])

/** Invite codes' atomic write on Better Auth's own adapter. */
export const betterAuthInviteCodeAtomic: InviteCodeAtomic<BetterAuthCtx> = {
  // An older Better Auth has no `incrementOne` at all.
  supports: (ctx) =>
    ATOMIC_ADAPTERS.has(ctx.adapter.id) && typeof ctx.adapter.incrementOne === 'function',
  async compareAndSet(ctx, { id, version, values }) {
    const row = await ctx.adapter.incrementOne({
      model: INVITE_CODE_MODEL,
      where: [
        { field: 'id', value: id },
        { field: 'version', value: version },
      ],
      increment: { version: 1 },
      set: values,
    })
    return Boolean(row)
  },
}

/** The most sessions, and the most sign-in methods, an export lists. */
const EXPORT_SESSIONS = 100

/** What Better Auth holds about one account, without its passwords and tokens. */
async function accountData(ctx: BetterAuthCtx, userId: string, fields: readonly string[]) {
  const user = await ctx.adapter.findOne<UserRow>({
    model: 'user',
    where: [{ field: 'id', value: userId }],
  })
  if (!user) return null
  const providers = await ctx.adapter.findMany<{ providerId: string; createdAt: Date }>({
    model: 'account',
    where: [{ field: 'userId', value: userId }],
    limit: EXPORT_SESSIONS + 1,
  })
  const rows = (
    sessionsInDatabase(ctx.options)
      ? await ctx.adapter.findMany<SessionRow & { ipAddress?: string | null }>({
          model: 'session',
          where: liveRowsOf(userId),
          limit: EXPORT_SESSIONS + 1,
        })
      : ((await sessionStore(ctx).listSessions(userId)) as SessionRow[]).filter(isLive)
  ) as (SessionRow & { ipAddress?: string | null })[]
  return {
    records: {
      fields: pickFields(user, fields),
      signInMethods: providers
        .slice(0, EXPORT_SESSIONS)
        .map((row) => pickFields(row, ['providerId', 'createdAt'])),
      sessions: rows
        .slice(0, EXPORT_SESSIONS)
        .map((row) => pickFields(row, ['createdAt', 'expiresAt', 'userAgent', 'ipAddress'])),
    },
    truncated: rows.length > EXPORT_SESSIONS || providers.length > EXPORT_SESSIONS,
  }
}

/**
 * `accountDeletion.confirm` on Better Auth: the admin signed in at most
 * `maxAgeSeconds` ago, 600 by default. A caller without a session of that same
 * admin is refused.
 */
export function recentSignIn(maxAgeSeconds = 600) {
  return async (ctx: BetterAuthCtx, { actorId }: { actorId: string }): Promise<boolean> => {
    if (!ctx.endpoint) return false
    const current = await getAuthoritativeSessionFromCtx(ctx.endpoint)
    if (!current || String(current.user.id) !== actorId) return false
    const age = Date.now() - new Date(current.session.createdAt).getTime()
    return age <= maxAgeSeconds * 1000
  }
}

/** Whether each directory built here may change a status under the host's options. */
const statusWritable = new WeakMap<object, (options: BetterAuthCtx['options']) => boolean>()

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
  const writable = (auth: BetterAuthCtx['options']) =>
    options.allowStatusUpdate ?? hasAdminPlugin(auth)
  const isBlocked = (row: UserRow) =>
    Boolean(row.banned) && (!row.banExpires || new Date(row.banExpires).getTime() > Date.now())

  /**
   * The accounts banned right now. Filtering by their ids treats an expired ban and a
   * NULL `banned` alike everywhere, which one `where` with a search cannot express.
   */
  async function blockedIds(ctx: BetterAuthCtx) {
    if (!canBlock(ctx)) return []
    const ids: string[] = []
    for (let offset = 0; ; offset += BANNED_PAGE) {
      const rows = await ctx.adapter.findMany<UserRow>({
        model: 'user',
        where: [{ field: 'banned', value: true }],
        sortBy: { field: 'createdAt', direction: 'asc' },
        limit: BANNED_PAGE,
        offset,
      })
      for (const row of rows) if (isBlocked(row)) ids.push(String(row.id))
      if (rows.length < BANNED_PAGE) return ids
    }
  }

  const toUser = (row: UserRow): DirectoryUser => {
    const blocked = isBlocked(row)
    return {
      id: String(row.id),
      email: row.email,
      name: row.name ?? null,
      avatarUrl: row.image ?? null,
      status: blocked ? 'blocked' : inactive && row[inactive.field] ? 'inactive' : 'active',
      createdAt: new Date(row.createdAt),
      emailVerified: Boolean(row.emailVerified),
      role: typeof row.role === 'string' ? row.role : null,
      // An expired ban stays in the row until the next sign-in; its reason and date are stale.
      ...(blocked
        ? {
            banReason: row.banReason ?? null,
            banExpiresAt: row.banExpires ? new Date(row.banExpires) : null,
          }
        : {}),
    }
  }

  /** The filters of one status, or null when no row can have it. */
  async function statusWhere(ctx: BetterAuthCtx, status: UserStatus): Promise<Where[] | null> {
    if (status === 'inactive' && !inactive) return null
    const blocked = await blockedIds(ctx)
    if (status === 'blocked') {
      return blocked.length > 0 ? [{ field: 'id', operator: 'in', value: blocked }] : null
    }
    // `inactive` and `active` both leave out whoever is blocked.
    const where: Where[] =
      blocked.length > 0 ? [{ field: 'id', operator: 'not_in', value: blocked }] : []
    if (inactive) where.push({ field: inactive.field, value: status === 'inactive' })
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
        const filters = await statusWhere(ctx, query.status)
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

    async listUserSessions(ctx, userId, { limit }) {
      let rows: SessionRow[]
      if (sessionsInDatabase(ctx.options)) {
        rows = await ctx.adapter.findMany<SessionRow>({
          model: 'session',
          where: liveRowsOf(userId),
          sortBy: { field: 'createdAt', direction: 'desc' },
          limit: limit + 1,
        })
      } else {
        const stored = (await sessionStore(ctx).listSessions(userId)) as SessionRow[]
        rows = stored
          .filter(isLive)
          .toSorted((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      }
      const current = await currentSessionId(ctx)
      const cache = ctx.options.session?.cookieCache
      return {
        sessions: rows.slice(0, limit).map((row): DirectorySession => {
          const id = String(row.id)
          return {
            id,
            device: deviceLabel(row.userAgent),
            createdAt: new Date(row.createdAt),
            expiresAt: new Date(row.expiresAt),
            current: id === current,
          }
        }),
        truncated: rows.length > limit,
        ...(cache?.enabled ? { revocationDelaySeconds: cache.maxAge ?? COOKIE_CACHE_SECONDS } : {}),
      }
    },

    async revokeUserSession(ctx, { userId, sessionId }) {
      const row = await findSessionRow(ctx, userId, sessionId)
      if (!row) return false
      const store = sessionStore(ctx)
      const storage = ctx.options.secondaryStorage
      const inDatabase = sessionsInDatabase(ctx.options)
      const cached: unknown = await storage?.get(row.token)
      // First the cached copy, which is what signs requests in. Better Auth unlists a
      // session before it deletes it, so a failure between the two would leave one
      // that still works and no retry finds.
      await storage?.delete(row.token)
      // Where the storage is the record, the session is over: unlist it now.
      if (storage && !inDatabase) await unlistSession(storage, userId, row.token)
      // Then the row, with the host's hooks.
      await store.deleteSession(row.token)
      // A delete hook of the host's can refuse, without throwing.
      const left = await store.findSession(row.token)
      if (left && isLive(left.session)) {
        // The session stays, so its cached copy goes back as it was.
        const ttl = Math.floor((new Date(row.expiresAt).getTime() - Date.now()) / 1000)
        if (storage && cached && ttl > 0) {
          const value = typeof cached === 'string' ? cached : JSON.stringify(cached)
          await storage.set(row.token, value, ttl)
        }
        throw sessionsNotEnded()
      }
      // With a database the list goes last: until the row is gone the session exists.
      if (storage && inDatabase) await unlistSession(storage, userId, row.token)
      return true
    },

    async revokeAllUserSessions(ctx, userId) {
      const startedAt = Date.now()
      await endAllSessions(ctx, userId)
      const store = sessionStore(ctx)
      // Only what was there before: a sign-in made meanwhile is a new session.
      const left = (await store.listSessions(userId, { onlyActiveSessions: true })) as SessionRow[]
      if (left.some((row) => isLive(row) && new Date(row.createdAt).getTime() <= startedAt)) {
        throw sessionsNotEnded()
      }
    },

    async countByStatus(ctx) {
      const blocked = await blockedIds(ctx)
      const [total, marked, markedAndBlocked] = await Promise.all([
        count(ctx),
        inactive ? count(ctx, [{ field: inactive.field, value: true }]) : 0,
        inactive && blocked.length > 0
          ? count(ctx, [
              { field: inactive.field, value: true },
              { field: 'id', operator: 'in', value: blocked },
            ])
          : 0,
      ])
      const idle = marked - markedAndBlocked
      return {
        total,
        active: total - blocked.length - idle,
        ...(inactive ? { inactive: idle } : {}),
        ...(canBlock(ctx) ? { blocked: blocked.length } : {}),
      }
    },
  }

  if (options.allowStatusUpdate !== false) {
    directory.setUserStatus = async (ctx, { userId, status, reason, expiresAt }) => {
      if (!writable(ctx.options)) {
        throw new KitError(
          'BAD_REQUEST',
          'STATUS_CHANGE_UNAVAILABLE',
          'Changing a status needs the admin plugin or allowStatusUpdate: true',
        )
      }
      const blockable = canBlock(ctx)
      if ((status === 'blocked' && !blockable) || (status === 'inactive' && !inactive)) {
        throw new KitError(
          'BAD_REQUEST',
          'STATUS_CHANGE_UNAVAILABLE',
          `The user table cannot mark an account as ${status}`,
        )
      }
      // The admin plugin is what lifts an expired ban; without it the ban would never end.
      if (expiresAt && !hasAdminPlugin(ctx.options)) {
        throw new KitError(
          'BAD_REQUEST',
          'TIMED_BLOCK_UNAVAILABLE',
          'A block with an end date needs the admin plugin',
        )
      }
      const update: Record<string, unknown> = {
        ...(blockable
          ? {
              banned: status === 'blocked',
              banReason: status === 'blocked' ? (reason ?? null) : null,
              banExpires: status === 'blocked' ? (expiresAt ?? null) : null,
            }
          : {}),
        // A timed block keeps the inactive mark, which shows again when the block ends.
        ...(inactive && !expiresAt ? { [inactive.field]: status === 'inactive' } : {}),
      }
      const changed = await ctx.adapter.updateMany({
        model: 'user',
        where: [{ field: 'id', value: userId }],
        update,
      })
      if (changed === 0) throw new KitError('NOT_FOUND', 'USER_NOT_FOUND', 'User not found')
      // Better Auth checks the ban when a session is created, so end the live ones.
      if (status === 'blocked') {
        try {
          if (ctx.endpoint) await endAllSessions(ctx, userId)
        } catch (error) {
          ctx.endpoint?.context.logger.error('admin-kit: could not end the sessions', error)
          // The block stays: it already refuses new sign-ins, and blocking again retries.
          throw new KitError(
            'CONFLICT',
            'SESSIONS_NOT_ENDED',
            'The account is blocked, but its sessions could not be ended. Block it again to retry.',
          )
        }
      }
    }
  }

  directory.exportUserData = (ctx, userId) => accountData(ctx, userId, options.exportFields ?? [])
  if (options.allowDelete) {
    directory.deleteUser = async (ctx, { userId }) => eraseAccount(ctx, userId)
  }
  statusWritable.set(directory, writable)
  return directory
}

export type PeopleOptions<Extra extends Record<string, unknown> = Record<string, unknown>> = Omit<
  PeopleCoreOptions<BetterAuthCtx, Extra>,
  'directory'
> & {
  /** Default: `betterAuthUserDirectory()`, the `user` table. */
  directory?: UserDirectoryPort<BetterAuthCtx>
  /** Renames the models and their columns, Better Auth's `modelName` / `fields`. */
  schema?: {
    peopleInvitation?: ModelSchemaOverride
    peopleTag?: ModelSchemaOverride
    peopleUserTag?: ModelSchemaOverride
    peopleSegment?: ModelSchemaOverride
    peopleNote?: ModelSchemaOverride
    peopleInviteCode?: ModelSchemaOverride
    peopleDeletion?: ModelSchemaOverride
  }
  /** Replaces the default admin check (the `admin` role). Not combinable with `access`. */
  isAdmin?: AdminCheck<BetterAuthCtx>
  /** A policy chain that decides who is an admin. Not combinable with `isAdmin`. */
  access?: AccessConfig
  /** Roles that count as admin by default. Default: `['admin']`. */
  adminRoles?: string[]
  /**
   * What each role may do once the admin check has passed, e.g.
   * `{ admin: ['*'], support: ['people.read'] }`. Without it every admin may do everything.
   */
  permissions?: Permissions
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
  // Their rules read the caller's request, so they cannot tell who else is staff.
  if (options.accountDeletion && (options.access || options.identity)) {
    if (!options.accountDeletion.protect) {
      throw new Error(
        'people: with `access` or `identity`, accountDeletion needs `protect` to name your staff',
      )
    }
  }
  const host = options.identity ? withIdentity(betterAuthHost, options.identity) : betterAuthHost
  const given = options.directory ?? betterAuthUserDirectory()
  // A directory of the kit's may lose its status change in `init`, so take a copy.
  const writable = statusWritable.get(given)
  const directory = writable ? { ...given } : given
  // Filled in `init`: each installed add-on's own answer to "may this caller read you".
  const siblingAccess = new Map<string, (ctx: BetterAuthCtx) => Promise<boolean>>()
  const inviteCodeOptions = typeof options.inviteCodes === 'object' ? options.inviteCodes : {}
  const definition = peopleDefinition<BetterAuthCtx, Extra>({
    ...options,
    ...(options.inviteCodes
      ? {
          inviteCodes: {
            ...inviteCodeOptions,
            atomic: inviteCodeOptions.atomic ?? betterAuthInviteCodeAtomic,
          },
        }
      : {}),
    directory,
    host,
    // A plugin that cannot answer shows nothing.
    historyAccess: async (ctx, module) => (await siblingAccess.get(module)?.(ctx)) ?? false,
    dataAccess: async (ctx, module) => (await siblingAccess.get(module)?.(ctx)) ?? false,
    // Staff: an admin, or anyone holding a role the permissions map gives something.
    isStaff: async (ctx, account) => {
      const user = {
        id: account.id,
        email: account.email,
        name: account.name ?? null,
        role: account.role ?? null,
        emailVerified: account.emailVerified === true,
      }
      return (
        (await betterAuthAdminCheck(options.adminRoles)({ user, ctx })) ||
        (await options.isAdmin?.({ user, ctx })) === true ||
        rolesOf(user).some((role) => (options.permissions?.[role]?.length ?? 0) > 0)
      )
    },
  })
  const { route, schemas, service } = definition
  const invitationsEnabled = resolveInvitations(options.invitations).enabled
  const tagsEnabled = options.tags === true
  const notesEnabled = options.notes === true
  const sessionsEnabled = options.sessions === true
  const inviteCodesEnabled = service.inviteCodesEnabled
  const exportEnabled = Boolean(options.accountExport)
  const deletionEnabled = options.accountDeletion !== undefined

  const run = betterAuthRouteRunner(
    betterAuthRuntime({
      ...(options.identity ? { identity: options.identity } : {}),
      ...((options.access ?? options.isAdmin) ? { admin: options.access ?? options.isAdmin } : {}),
      ...(options.adminRoles ? { adminRoles: options.adminRoles } : {}),
      ...(options.permissions !== undefined ? { permissions: options.permissions } : {}),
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

  const tagEndpoints = {
    peopleTags: createAuthEndpoint('/people/tags', { method: 'GET' }, (c) =>
      run(c, route.peopleTags, undefined, (out) => c.json(out)),
    ),
    peopleCreateTag: createAuthEndpoint(
      '/people/tags/create',
      { method: 'POST', body: schemas.createTag },
      (c) => run(c, route.peopleCreateTag, c.body, (out) => c.json(out)),
    ),
    peopleRenameTag: createAuthEndpoint(
      '/people/tags/rename',
      { method: 'POST', body: schemas.renameTag },
      (c) => run(c, route.peopleRenameTag, c.body, (out) => c.json(out)),
    ),
    peopleDeleteTag: createAuthEndpoint(
      '/people/tags/delete',
      { method: 'POST', body: schemas.byId },
      (c) => run(c, route.peopleDeleteTag, c.body, (out) => c.json(out)),
    ),
    peopleAssignTags: createAuthEndpoint(
      '/people/tags/assign',
      { method: 'POST', body: schemas.assignTags },
      (c) => run(c, route.peopleAssignTags, c.body, (out) => c.json(out)),
    ),
    peopleUnassignTags: createAuthEndpoint(
      '/people/tags/unassign',
      { method: 'POST', body: schemas.assignTags },
      (c) => run(c, route.peopleUnassignTags, c.body, (out) => c.json(out)),
    ),
    peopleSegments: createAuthEndpoint('/people/segments', { method: 'GET' }, (c) =>
      run(c, route.peopleSegments, undefined, (out) => c.json(out)),
    ),
    peopleSegmentTargets: createAuthEndpoint(
      '/people/segments/targets',
      { method: 'GET', query: schemas.targets },
      (c) => run(c, route.peopleSegmentTargets, c.query, (out) => c.json(out)),
    ),
    peopleCreateSegment: createAuthEndpoint(
      '/people/segments/create',
      { method: 'POST', body: schemas.createSegment },
      (c) => run(c, route.peopleCreateSegment, c.body, (out) => c.json(out)),
    ),
    peopleUpdateSegment: createAuthEndpoint(
      '/people/segments/update',
      { method: 'POST', body: schemas.updateSegment },
      (c) => run(c, route.peopleUpdateSegment, c.body, (out) => c.json(out)),
    ),
    peopleDeleteSegment: createAuthEndpoint(
      '/people/segments/delete',
      { method: 'POST', body: schemas.byId },
      (c) => run(c, route.peopleDeleteSegment, c.body, (out) => c.json(out)),
    ),
  }

  const noteEndpoints = {
    peopleNotes: createAuthEndpoint('/people/notes', { method: 'GET', query: schemas.notes }, (c) =>
      run(c, route.peopleNotes, c.query, (out) => c.json(out)),
    ),
    peopleCreateNote: createAuthEndpoint(
      '/people/notes/create',
      { method: 'POST', body: schemas.createNote },
      (c) => run(c, route.peopleCreateNote, c.body, (out) => c.json(out)),
    ),
    peopleUpdateNote: createAuthEndpoint(
      '/people/notes/update',
      { method: 'POST', body: schemas.updateNote },
      (c) => run(c, route.peopleUpdateNote, c.body, (out) => c.json(out)),
    ),
    peopleDeleteNote: createAuthEndpoint(
      '/people/notes/delete',
      { method: 'POST', body: schemas.deleteNote },
      (c) => run(c, route.peopleDeleteNote, c.body, (out) => c.json(out)),
    ),
  }

  const sessionEndpoints = {
    peopleSessions: createAuthEndpoint(
      '/people/sessions',
      { method: 'GET', query: schemas.sessions },
      (c) => run(c, route.peopleSessions, c.query, (out) => c.json(out)),
    ),
    peopleRevokeSession: createAuthEndpoint(
      '/people/sessions/revoke',
      { method: 'POST', body: schemas.revokeSession },
      (c) => run(c, route.peopleRevokeSession, c.body, (out) => c.json(out)),
    ),
    peopleRevokeAllSessions: createAuthEndpoint(
      '/people/sessions/revoke-all',
      { method: 'POST', body: schemas.sessions },
      (c) => run(c, route.peopleRevokeAllSessions, c.body, (out) => c.json(out)),
    ),
  }

  const inviteCodeEndpoints = {
    peopleInviteCodes: createAuthEndpoint(
      '/people/invite-codes',
      { method: 'GET', query: schemas.inviteCodes },
      (c) => run(c, route.peopleInviteCodes, c.query, (out) => c.json(out)),
    ),
    peopleCreateInviteCode: createAuthEndpoint(
      '/people/invite-codes/create',
      { method: 'POST', body: schemas.createInviteCode },
      (c) => run(c, route.peopleCreateInviteCode, c.body, (out) => c.json(out)),
    ),
    peopleRevokeInviteCode: createAuthEndpoint(
      '/people/invite-codes/revoke',
      { method: 'POST', body: schemas.byId },
      (c) => run(c, route.peopleRevokeInviteCode, c.body, (out) => c.json(out)),
    ),
  }

  const accountEndpoints = {
    peopleAccount: createAuthEndpoint(
      '/people/account',
      { method: 'GET', query: schemas.account },
      (c) => run(c, route.peopleAccount, c.query, (out) => c.json(out)),
    ),
  }

  const exportEndpoints = {
    peopleExport: createAuthEndpoint(
      '/people/export',
      { method: 'POST', body: schemas.account },
      (c) => run(c, route.peopleExport, c.body, (out) => c.json(out)),
    ),
    peopleDownloadExport: createAuthEndpoint(
      '/people/export/download',
      { method: 'POST', body: schemas.downloadExport },
      (c) => run(c, route.peopleDownloadExport, c.body, (out) => c.json(out)),
    ),
  }

  const deletionEndpoints = {
    peopleDelete: createAuthEndpoint(
      '/people/delete',
      { method: 'POST', body: schemas.deleteAccount },
      (c) => run(c, route.peopleDelete, c.body, (out) => c.json(out)),
    ),
    peopleDeletions: createAuthEndpoint('/people/deletions', { method: 'GET' }, (c) =>
      run(c, route.peopleDeletions, undefined, (out) => c.json(out)),
    ),
  }

  const serverCtx = async () => fromAuthContext(await authContext, null)

  return {
    id: 'people' as const,
    /** The host-neutral definition this plugin mounts. @experimental */
    definition,
    schema: betterAuthSchemaPort.emit(
      buildModels({
        invitations: invitationsEnabled,
        tags: tagsEnabled,
        notes: notesEnabled,
        inviteCodes: inviteCodesEnabled,
        deletion: deletionEnabled,
        accountLink: exportEnabled || deletionEnabled,
      }),
      options.schema,
    ),

    hooks: betterAuthNoStoreHooks(definition.routes),

    init(context: AuthContextArg) {
      if (writable) {
        if (!writable(context.options)) delete directory.setUserStatus
        else if (hasAdminPlugin(context.options)) directory.supportsBlockExpiry = true
      }
      provideContext(context)
      if (inviteCodesEnabled && !service.inviteCodes.supported(fromAuthContext(context, null))) {
        context.logger.warn(
          `admin-kit: invite codes are off. The "${context.adapter.id}" database adapter has ` +
            'no confirmed atomic write; pass inviteCodes.atomic.compareAndSet to turn them on.',
        )
      }
      definition.wire(betterAuthSiblings(context.options.plugins))
      for (const plugin of context.options.plugins ?? []) {
        const { canRead } = plugin as { canRead?: (ctx: BetterAuthCtx) => Promise<boolean> }
        if (canRead) siblingAccess.set(plugin.id, canRead)
      }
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

    /**
     * The server-only calls of your sign-up flow. Reserve before you create the
     * account, commit before you grant access, release when the sign-up fails.
     * All refuse without `inviteCodes`, or without an atomic write. @experimental
     */
    inviteCodes: {
      async reserve(claim: InviteClaim) {
        return service.inviteCodes.reserve(await serverCtx(), claim)
      },
      async commit(claim: InviteClaim) {
        return service.inviteCodes.commit(await serverCtx(), claim)
      },
      async release(claim: InviteClaim) {
        return service.inviteCodes.release(await serverCtx(), claim)
      },
    },

    /**
     * Whether the account is in a saved segment, for your own banners and gates.
     * False without `tags: true`.
     */
    async isInSegment(userId: string, segmentId: string): Promise<boolean> {
      if (!tagsEnabled) return false
      return service.audiences.isInSegment(
        fromAuthContext(await authContext, null),
        userId,
        segmentId,
      )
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
      peopleProfile: createAuthEndpoint(
        '/people/profile',
        { method: 'GET', query: schemas.profile },
        (c) => run(c, route.peopleProfile, c.query, (out) => c.json(out)),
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
      ...((tagsEnabled ? tagEndpoints : {}) as typeof tagEndpoints),
      ...((notesEnabled ? noteEndpoints : {}) as typeof noteEndpoints),
      ...((sessionsEnabled ? sessionEndpoints : {}) as typeof sessionEndpoints),
      ...((inviteCodesEnabled ? inviteCodeEndpoints : {}) as typeof inviteCodeEndpoints),
      ...((exportEnabled || deletionEnabled ? accountEndpoints : {}) as typeof accountEndpoints),
      ...((exportEnabled ? exportEndpoints : {}) as typeof exportEndpoints),
      ...((deletionEnabled ? deletionEndpoints : {}) as typeof deletionEndpoints),
    }),
  }
}

export type PeoplePlugin = ReturnType<typeof people>
