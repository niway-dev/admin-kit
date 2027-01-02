import {
  type DirectoryUser,
  type Filter,
  type HookContext,
  type HostAdapter,
  type HostUser,
  type RecordStore,
  type UserDirectoryQuery,
  type UserStatus,
  KitError,
  fireHook,
  idempotentEmail,
  normalizeEmail,
} from '@admin-kit/core'
import {
  INVITATION_MODEL,
  type EnrichedUser,
  type InvitationRow,
  type InvitationStatus,
  type PeopleCoreOptions,
  resolveInvitations,
  resolveInviteCodes,
} from './model'
import { type AudienceFilter, createAudienceService } from './audiences'
import { createInviteCodeService } from './invite-codes'
import { createNoteService } from './notes'
import { createSessionService } from './sessions'
import {
  type Activity,
  type ActivityEntry,
  type ActivitySource,
  readActivity,
  withTimeout,
} from './history'

export const DEFAULT_LIMIT = 25
export const MAX_LIMIT = 200
/** Without `findUsersByIds`, an action looks for its people this many pages deep. */
const SCAN_PAGES = 25
/** Ids asked for in one `findUsersByIds` call. */
const LOOKUP_BATCH = 100

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const DAY_MS = 86_400_000

export type PeopleCounts = {
  totalUsers: number | null
  activeUsers: number | null
  inactiveUsers: number | null
  blockedUsers: number | null
  totalInvitations: number | null
  pendingInvitations: number | null
}

export type PeopleListResult<Extra extends Record<string, unknown> = Record<string, unknown>> = {
  /** `tagIds` only with `tags: true`. */
  users: (EnrichedUser<Extra> & { tagIds?: string[] })[]
  total: number | null
  nextCursor: string | null
  /** `enrich` failed: the accounts are listed without their `meta`. */
  enrichError: boolean
  /** A tag filter matched more than it can read: there may be more people. */
  incomplete?: boolean
}

/** Who did something, as far as the host can still tell. */
export type ActivityActor = { id: string; name: string | null; email: string | null }

export type PeopleProfile<Extra extends Record<string, unknown> = Record<string, unknown>> = {
  user: EnrichedUser<Extra>
  /** `enrich` failed: the account comes without its `meta`. */
  enrichError: boolean
  activity: Omit<Activity, 'events'> & {
    /** `actor` is null when nobody recorded who did it. */
    events: (ActivityEntry & { actor: ActivityActor | null })[]
  }
}

export type InviteSkipReason = 'invalid' | 'duplicate' | 'pending' | 'accepted' | 'has-account'

export type InviteResult = {
  created: InvitationRow[]
  skipped: { email: string; reason: InviteSkipReason }[]
  /** The invitation was saved, but `onInvite` failed for it. */
  hookFailures: { email: string; hook: 'onInvite'; error: string }[]
}

export type PeopleActionResult = { results: { id: string; ok: boolean; error?: string }[] }

export type ServiceConfig<
  Ctx,
  Extra extends Record<string, unknown> = Record<string, unknown>,
> = PeopleCoreOptions<Ctx, Extra> & { host: HostAdapter<Ctx> }

export function createPeopleService<Ctx, Extra extends Record<string, unknown>>(
  config: ServiceConfig<Ctx, Extra>,
) {
  const { host, directory, enrich, activity: hostActivity, hooks = {}, actions = [] } = config
  const invitationOptions = resolveInvitations(config.invitations)
  // The column exists only with export or deletion, so nothing else needs a migration.
  const linksAccounts = Boolean(config.accountExport) || config.accountDeletion !== undefined
  const inviteCodeOptions = resolveInviteCodes<Ctx>(config.inviteCodes)
  const invitations = (ctx: Ctx): RecordStore<InvitationRow> =>
    host.store<InvitationRow>(ctx, INVITATION_MODEL)
  const hookCtx = (ctx: Ctx, eventId?: string): HookContext => ({
    request: host.request(ctx),
    logger: host.logger(ctx),
    ...(config.email
      ? { email: eventId ? idempotentEmail(config.email, eventId) : config.email }
      : {}),
  })

  /** One `enrich` call for the whole page; a failure leaves every `meta` null. */
  async function withMeta(ctx: Ctx, users: DirectoryUser[]) {
    let found: ReadonlyMap<string, Extra> | Record<string, Extra> | null = null
    let enrichError = false
    if (enrich && users.length > 0) {
      try {
        found = await enrich(ctx, users)
      } catch (error) {
        host.logger(ctx).error('admin-kit: people enrich failed', error)
        enrichError = true
      }
    }
    const metaOf = (id: string): Extra | null => {
      if (!found) return null
      if (found instanceof Map) return found.get(id) ?? null
      const record = found as Record<string, Extra>
      return Object.hasOwn(record, id) ? record[id]! : null
    }
    return {
      users: users.map((user): EnrichedUser<Extra> => ({ ...user, meta: metaOf(user.id) })),
      enrichError,
    }
  }

  async function list(ctx: Ctx, query: UserDirectoryQuery): Promise<PeopleListResult<Extra>> {
    const page = await directory.listUsers(ctx, query)
    const { users, enrichError } = await withMeta(ctx, page.users)
    return {
      users,
      total: page.total ?? null,
      nextCursor: page.nextCursor ?? null,
      enrichError,
    }
  }

  /** Adds each listed person's tags. */
  async function withTags(
    ctx: Ctx,
    page: PeopleListResult<Extra>,
  ): Promise<PeopleListResult<Extra>> {
    const byUser = await audiences.tagsOf(
      ctx,
      page.users.map((user) => user.id),
    )
    return {
      ...page,
      users: page.users.map((user) => ({ ...user, tagIds: byUser.get(user.id) ?? [] })),
    }
  }

  /** The list when tags are on: a tag filter reads the whole audience, then pages it. */
  async function listWithTags(
    ctx: Ctx,
    query: UserDirectoryQuery & { tagIds: readonly string[] },
  ): Promise<PeopleListResult<Extra>> {
    const { tagIds, ...directoryQuery } = query
    if (tagIds.length === 0) return withTags(ctx, await list(ctx, directoryQuery))
    const filter: AudienceFilter = {
      tagIds,
      ...(query.status ? { status: query.status } : {}),
      ...(query.search ? { search: query.search } : {}),
    }
    const audience = await audiences.resolve(ctx, filter)
    const offset = query.offset ?? 0
    const { users, enrichError } = await withMeta(
      ctx,
      audience.users.slice(offset, offset + query.limit),
    )
    return withTags(ctx, {
      users,
      total: audience.users.length,
      nextCursor: null,
      enrichError,
      incomplete: audience.incomplete,
    })
  }

  /** A pending invitation past its date is stored as `expired`, so filters and counts agree. */
  async function expireDue(ctx: Ctx) {
    await invitations(ctx).updateWhere(
      [
        { field: 'status', value: 'pending' },
        { field: 'expiresAt', operator: 'lt', value: new Date() },
      ],
      { status: 'expired' },
    )
  }

  async function counts(ctx: Ctx): Promise<PeopleCounts> {
    const users = directory.countByStatus
      ? await directory.countByStatus(ctx)
      : { total: (await directory.listUsers(ctx, { limit: 1 })).total }
    let totalInvitations: number | null = null
    let pendingInvitations: number | null = null
    if (invitationOptions.enabled) {
      await expireDue(ctx)
      ;[totalInvitations, pendingInvitations] = await Promise.all([
        invitations(ctx).count(),
        invitations(ctx).count([{ field: 'status', value: 'pending' }]),
      ])
    }
    return {
      totalUsers: users.total ?? null,
      activeUsers: 'active' in users ? (users.active ?? null) : null,
      inactiveUsers: 'inactive' in users ? (users.inactive ?? null) : null,
      blockedUsers: 'blocked' in users ? (users.blocked ?? null) : null,
      totalInvitations,
      pendingInvitations,
    }
  }

  /** The instant a block ends, refused unless the directory can really end it then. */
  function blockExpiry(status: UserStatus, value: string | undefined) {
    if (value === undefined) return null
    if (status !== 'blocked') {
      throw new KitError('BAD_REQUEST', 'EXPIRY_NOT_ALLOWED', 'Only a block can have an end date')
    }
    if (!directory.supportsBlockExpiry) {
      throw new KitError(
        'BAD_REQUEST',
        'TIMED_BLOCK_UNAVAILABLE',
        'This user directory cannot end a block by itself',
      )
    }
    const expiresAt = new Date(value)
    if (!(expiresAt.getTime() > Date.now())) {
      throw new KitError(
        'BAD_REQUEST',
        'EXPIRY_IN_PAST',
        'The end of a block must be in the future',
      )
    }
    return expiresAt
  }

  async function setStatus(
    ctx: Ctx,
    input: { userId: string; status: UserStatus; reason?: string; expiresAt?: string },
    actor: HostUser,
  ) {
    if (!directory.setUserStatus) {
      throw new KitError(
        'BAD_REQUEST',
        'STATUS_CHANGE_UNAVAILABLE',
        'This user directory cannot change a status',
      )
    }
    if (input.userId === actor.id && input.status !== 'active') {
      throw new KitError('BAD_REQUEST', 'CANNOT_BLOCK_SELF', 'You cannot lock your own account out')
    }
    const expiresAt = blockExpiry(input.status, input.expiresAt)
    const { userId, status } = input
    const reason = input.reason?.trim() || null
    await directory.setUserStatus(ctx, {
      userId,
      status,
      ...(reason ? { reason } : {}),
      ...(expiresAt ? { expiresAt } : {}),
    })
    const outcome = await fireHook(
      'onStatusChange',
      hooks.onStatusChange,
      { userId, status, reason, expiresAt, actor },
      hookCtx(ctx),
    )
    return {
      userId,
      status,
      ...(outcome && !outcome.ok ? { hookError: outcome.error } : {}),
    }
  }

  /** `complete` is false when the scan stopped before it saw every account. */
  async function lookupUsers(ctx: Ctx, ids: readonly string[]) {
    const users: DirectoryUser[] = []
    if (directory.findUsersByIds) {
      for (let from = 0; from < ids.length; from += LOOKUP_BATCH) {
        const batch = ids.slice(from, from + LOOKUP_BATCH)
        users.push(...(await directory.findUsersByIds(ctx, batch)))
      }
      return { users, complete: true }
    }
    // One scan for every id: a call per batch would read the directory again each time.
    const wanted = new Set(ids)
    let offset = 0
    let cursor: string | undefined
    let more = true
    for (let page = 0; more && page < SCAN_PAGES && wanted.size > 0; page++) {
      const result = await directory.listUsers(ctx, {
        limit: MAX_LIMIT,
        ...(cursor ? { cursor } : { offset }),
      })
      for (const user of result.users) if (wanted.delete(user.id)) users.push(user)
      offset += result.users.length
      cursor = result.nextCursor ?? undefined
      more =
        result.users.length > 0 &&
        (cursor !== undefined || (result.total !== undefined && offset < result.total))
    }
    return { users, complete: wanted.size === 0 || !more }
  }

  const findUsers = async (ctx: Ctx, ids: readonly string[]) => (await lookupUsers(ctx, ids)).users

  const audiences = createAudienceService<Ctx>({ host, directory, lookupUsers })

  /** The accounts behind the actor ids. A failed lookup leaves the bare ids. */
  async function actorsOf(ctx: Ctx, ids: string[]) {
    const byId = new Map<string, ActivityActor>()
    const lookup =
      directory.findUsersByIds?.bind(directory) ?? host.findUsersByIds?.bind(host) ?? null
    if (!lookup || ids.length === 0) return byId
    try {
      for (const user of await withTimeout(async () => lookup(ctx, ids))) {
        byId.set(user.id, { id: user.id, name: user.name ?? null, email: user.email })
      }
    } catch (error) {
      host.logger(ctx).error('admin-kit: could not name the actors of a history', error)
    }
    return byId
  }

  const notes = createNoteService<Ctx>({ host, lookupUsers, actorsOf })
  const sessions = createSessionService<Ctx>({ host, directory, lookupUsers })
  const inviteCodes = createInviteCodeService<Ctx>({
    host,
    atomic: inviteCodeOptions.atomic,
    holdSeconds: inviteCodeOptions.holdSeconds,
    signUpUrl: inviteCodeOptions.signUpUrl ?? invitationOptions.signUpUrl,
    actorsOf,
  })

  /** One account and what happened to it, by its stable id. */
  async function profile(
    ctx: Ctx,
    userId: string,
    siblings: readonly ActivitySource<Ctx>[] = [],
  ): Promise<PeopleProfile<Extra>> {
    const account = (await findUsers(ctx, [userId])).find((user) => user.id === userId)
    if (!account) throw new KitError('NOT_FOUND', 'USER_NOT_FOUND', 'User not found')
    const { users, enrichError } = await withMeta(ctx, [account])
    const subject = {
      userId: account.id,
      email: account.emailVerified === true ? normalizeEmail(account.email) : null,
      createdAt: account.createdAt,
    }
    const sources: ActivitySource<Ctx>[] = hostActivity
      ? [...siblings, { id: 'host', read: hostActivity }]
      : [...siblings]
    const activity = await readActivity(ctx, subject, sources, host.logger(ctx))
    const actorIds = [...new Set(activity.events.flatMap((entry) => entry.actorId ?? []))]
    const actors = await actorsOf(ctx, actorIds)
    return {
      user: users[0]!,
      enrichError,
      activity: {
        ...activity,
        events: activity.events.map((entry) => ({
          ...entry,
          actor: entry.actorId
            ? (actors.get(entry.actorId) ?? { id: entry.actorId, name: null, email: null })
            : null,
        })),
      },
    }
  }

  async function runAction(
    ctx: Ctx,
    actionId: string,
    userIds: string[],
  ): Promise<PeopleActionResult> {
    const action = actions.find((candidate) => candidate.id === actionId)
    if (!action) throw new KitError('NOT_FOUND', 'UNKNOWN_ACTION', `No action "${actionId}"`)
    const unique = [...new Set(userIds)]
    if (unique.length > 1 && !action.bulk) {
      throw new KitError(
        'BAD_REQUEST',
        'ACTION_NOT_BULK',
        `Action "${actionId}" runs on one person at a time`,
      )
    }
    const { users } = await withMeta(ctx, await findUsers(ctx, unique))
    const byId = new Map(users.map((user) => [user.id, user]))
    const results: PeopleActionResult['results'] = []
    for (const id of unique) {
      const user = byId.get(id)
      if (!user) {
        results.push({ id, ok: false, error: 'User not found' })
        continue
      }
      try {
        await action.handler(user, {
          ...hookCtx(ctx),
          patch: () => Promise.reject(new Error('People actions cannot patch: accounts are yours')),
        })
        results.push({ id, ok: true })
      } catch (error) {
        host.logger(ctx).error(`admin-kit: action ${actionId} failed`, error)
        results.push({
          id,
          ok: false,
          error: error instanceof Error ? error.message : 'Action failed',
        })
      }
    }
    return { results }
  }

  async function listInvitations(
    ctx: Ctx,
    query: { status?: InvitationStatus; search?: string; limit?: number; offset?: number },
  ) {
    await expireDue(ctx)
    const where: Filter[] = []
    if (query.status) where.push({ field: 'status', value: query.status })
    const search = query.search ? normalizeEmail(query.search) : ''
    if (search) where.push({ field: 'email', operator: 'contains', value: search })
    const [rows, total, pending] = await Promise.all([
      invitations(ctx).findMany({
        where,
        sortBy: { field: 'createdAt', direction: 'desc' },
        limit: query.limit ?? DEFAULT_LIMIT,
        offset: query.offset ?? 0,
      }),
      invitations(ctx).count(where),
      invitations(ctx).count([{ field: 'status', value: 'pending' }]),
    ])
    return { invitations: rows, total, pending }
  }

  const expiryFrom = (now: Date) =>
    invitationOptions.expiresInDays === null
      ? null
      : new Date(now.getTime() + invitationOptions.expiresInDays * DAY_MS)

  /** Creates the row, or reopens a revoked or expired one. Null: someone else got there first. */
  async function open(
    ctx: Ctx,
    email: string,
    existing: InvitationRow | null,
    actor: HostUser,
  ): Promise<InvitationRow | null> {
    const now = new Date()
    const values = {
      ...(linksAccounts ? { acceptedUserId: null } : {}),
      status: 'pending' as const,
      invitedBy: actor.id,
      createdAt: now,
      expiresAt: expiryFrom(now),
      acceptedAt: null,
      revokedAt: null,
    }
    const store = invitations(ctx)
    if (existing) {
      const changed = await store.updateWhere(
        [
          { field: 'id', value: existing.id },
          { field: 'status', value: existing.status },
        ],
        values,
      )
      return changed === 1 ? { ...existing, ...values } : null
    }
    try {
      return await store.create({ email, ...values })
    } catch (error) {
      // The unique email: a concurrent request created it first.
      if (await store.findOne([{ field: 'email', value: email }])) return null
      throw error
    }
  }

  /** Whether the directory still holds an account with this email. */
  async function accountExists(ctx: Ctx, email: string): Promise<boolean> {
    if (await host.findUserByEmail?.(ctx, email)) return true
    const { users } = await directory.listUsers(ctx, { search: email, limit: MAX_LIMIT })
    return users.some((user) => normalizeEmail(user.email) === email)
  }

  async function invite(ctx: Ctx, emails: string[], actor: HostUser): Promise<InviteResult> {
    await expireDue(ctx)
    const result: InviteResult = { created: [], skipped: [], hookFailures: [] }
    const seen = new Set<string>()
    for (const raw of emails) {
      const email = normalizeEmail(raw)
      const skip = (reason: InviteSkipReason) => result.skipped.push({ email, reason })
      if (!EMAIL.test(email) || email.length > 254) {
        skip('invalid')
        continue
      }
      if (seen.has(email)) {
        skip('duplicate')
        continue
      }
      seen.add(email)
      const existing = await invitations(ctx).findOne([{ field: 'email', value: email }])
      if (existing?.status === 'pending') {
        skip('pending')
        continue
      }
      // An accepted invitation whose account was deleted is reopened below.
      if (existing?.status === 'accepted' && (await accountExists(ctx, email))) {
        skip('accepted')
        continue
      }
      if (await host.findUserByEmail?.(ctx, email)) {
        skip('has-account')
        continue
      }
      const invitation = await open(ctx, email, existing, actor)
      if (!invitation) {
        skip('pending')
        continue
      }
      result.created.push(invitation)
      const eventId = `people:${invitation.id}:onInvite:${new Date(invitation.createdAt).getTime()}`
      const outcome = await fireHook(
        'onInvite',
        hooks.onInvite,
        { invitation, signUpUrl: invitationOptions.signUpUrl, actor },
        hookCtx(ctx, eventId),
      )
      if (outcome && !outcome.ok) {
        result.hookFailures.push({ email, hook: 'onInvite', error: outcome.error })
      }
    }
    return result
  }

  async function revoke(ctx: Ctx, ids: string[], actor: HostUser) {
    await expireDue(ctx)
    const revoked: InvitationRow[] = []
    for (const id of new Set(ids)) {
      const revokedAt = new Date()
      // The status in `where` makes the transition, and its hook, happen once.
      const changed = await invitations(ctx).updateWhere(
        [
          { field: 'id', value: id },
          { field: 'status', value: 'pending' },
        ],
        { status: 'revoked', revokedAt },
      )
      if (changed !== 1) continue
      const invitation = await invitations(ctx).findOne([{ field: 'id', value: id }])
      if (!invitation) continue
      revoked.push(invitation)
      await fireHook('onRevoke', hooks.onRevoke, { invitation, actor }, hookCtx(ctx))
    }
    return { revoked }
  }

  /** Whether the email holds a pending invitation that has not expired. */
  async function isInvited(ctx: Ctx, email: string): Promise<boolean> {
    if (!invitationOptions.enabled) return false
    const row = await invitations(ctx).findOne([{ field: 'email', value: normalizeEmail(email) }])
    if (row?.status !== 'pending') return false
    return !row.expiresAt || new Date(row.expiresAt).getTime() > Date.now()
  }

  /** An account was created with this email: its pending invitation is accepted. */
  async function userSignedUp(ctx: Ctx, user: { email: string; id?: string }): Promise<void> {
    if (!invitationOptions.enabled) return
    await expireDue(ctx)
    await invitations(ctx).updateWhere(
      [
        { field: 'email', value: normalizeEmail(user.email) },
        { field: 'status', value: 'pending' },
      ],
      {
        status: 'accepted',
        acceptedAt: new Date(),
        ...(linksAccounts && user.id ? { acceptedUserId: user.id } : {}),
      },
    )
  }

  return {
    invitationOptions,
    inviteCodes,
    /** Asked for, with an atomic write: the model and routes exist. */
    inviteCodesEnabled: inviteCodeOptions.atomic !== undefined,
    audiences,
    notes,
    sessions,
    list,
    listWithTags,
    counts,
    profile,
    setStatus,
    runAction,
    listInvitations,
    invite,
    revoke,
    isInvited,
    userSignedUp,
  }
}

export type PeopleService<
  Ctx,
  Extra extends Record<string, unknown> = Record<string, unknown>,
> = ReturnType<typeof createPeopleService<Ctx, Extra>>
