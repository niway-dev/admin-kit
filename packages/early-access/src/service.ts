import {
  type AdminAction,
  type Filter,
  type AdditionalFields,
  type EntryHookContext,
  type EmailPort,
  type HostAdapter,
  type HostUser,
  type RecordStore,
  EMPTY_HOOK_STATE,
  KitError,
  claimHookRetry,
  dropUnretryableFailure,
  retryBlocker,
  runEntryHook,
  validatePatch,
  findGrantTarget,
} from '@admin-kit/core'
import {
  EARLY_ACCESS_MODEL,
  EARLY_ACCESS_STATUSES,
  EARLY_ACCESS_TRANSITIONS,
  requestKeyOf,
  type AutoApprove,
  type EarlyAccessEntry,
  type EarlyAccessHooks,
  type EarlyAccessStatus,
} from './model'

type AnyEntry = EarlyAccessEntry<any>

type UserRow = { id: string; email: string; name?: string | null; emailVerified?: boolean }

/** The account an entry belongs to, as the admin list shows it. */
export type EntryUser = { id: string; email: string; name: string | null }
export type ListedEntry = AnyEntry & { user: EntryUser | null }

/** `none` is the state of a person who never asked; it has no stored entry. */
export type RequestStatus = { status: EarlyAccessStatus | 'none' }

export type RequestInput = {
  feature: string
  note?: string
  /** The validated `additionalFields` values. */
  fields?: Record<string, unknown>
}

export type GrantInput = {
  feature: string
  /** Who gets access: exactly one of the account id or its email. */
  userId?: string
  email?: string
  note?: string
  /** The validated `additionalFields` values, used only when the grant creates the entry. */
  fields?: Record<string, unknown>
}

export type ListQuery = {
  status?: EarlyAccessStatus
  feature?: string
  userId?: string
  /** Only entries whose latest hook run ended this way. */
  hookStatus?: 'ok' | 'failed'
  sortBy?: string
  sortDirection?: 'asc' | 'desc'
  limit?: number
  offset?: number
}

export type DecisionResult = {
  /** Entries that moved to the new status in this call. */
  updated: AnyEntry[]
  /** Ids that exist but were not in a status the transition leaves. */
  skipped: { id: string; status: EarlyAccessStatus }[]
  notFound: string[]
  /** Updated entries whose hook failed. The transition stays; the operator can retry. */
  hookFailures: { id: string; hook: string; error: string }[]
}

export type ActionResult = { results: { id: string; ok: boolean; error?: string }[] }

export type RetryResult = { results: { id: string; hook?: string; ok: boolean; error?: string }[] }

/** The add-on name in `event.id`. */
const ADDON = 'early-access'

type HookName = 'onRequest' | 'onApprove' | 'onReject' | 'onRevoke'

/**
 * The statuses in which a failed hook may still be retried: the entry must
 * still be in the state the hook announced. A request happened whatever
 * followed it, so `onRequest` is retryable in any status.
 */
const RETRYABLE_IN: Record<HookName, readonly EarlyAccessStatus[]> = {
  onRequest: EARLY_ACCESS_STATUSES,
  onApprove: ['approved'],
  onReject: ['rejected'],
  onRevoke: ['revoked'],
}
const isHookName = (name: string): name is HookName => Object.hasOwn(RETRYABLE_IN, name)

export type ServiceConfig<Ctx> = {
  host: HostAdapter<Ctx>
  /** Handed to hooks and actions as `ctx.email`. @experimental */
  email?: EmailPort
  features: readonly string[]
  autoApprove?: AutoApprove
  /** Only a verified email can be auto-approved. Default: true. */
  requireVerifiedEmail?: boolean
  hooks: EarlyAccessHooks<AnyEntry>
  actions: AdminAction<AnyEntry>[]
  /** The declared `additionalFields`: the only columns `ctx.patch()` may write. */
  fields?: AdditionalFields
}

const DEFAULT_LIMIT = 50
export const MAX_LIMIT = 200

const byKey = (userId: string, feature: string): Filter[] => [
  { field: 'requestKey', value: requestKeyOf(userId, feature) },
]

/**
 * The early-access rules, written against the host adapter only. Who is
 * calling is the caller's job (the endpoint layer resolves the user or the
 * admin); this layer never reads a session.
 */
export type BulkGrantResult = {
  results: {
    userId: string
    /** `skipped`: they had access already. */
    status: 'granted' | 'skipped' | 'failed'
    error?: string
    /** The grant was saved, but `onApprove` failed. */
    hookError?: string
  }[]
}

export function createEarlyAccessService<Ctx>({
  host,
  features,
  autoApprove,
  requireVerifiedEmail = true,
  hooks,
  actions,
  fields = {},
  email: emailPort,
}: ServiceConfig<Ctx>) {
  const store = (ctx: Ctx): RecordStore<AnyEntry> => host.store<AnyEntry>(ctx, EARLY_ACCESS_MODEL)
  /** The context a hook or action gets for one entry; `patch` writes back to that entry. */
  const hookCtx = (ctx: Ctx, entryId: string): EntryHookContext => ({
    request: host.request(ctx),
    logger: host.logger(ctx),
    ...(emailPort ? { email: emailPort } : {}),
    patch: async (values) => {
      const update = validatePatch(fields, values)
      if (Object.keys(update).length === 0) return
      await store(ctx).updateWhere([{ field: 'id', value: entryId }], update)
    },
  })

  const toHostUser = (row: UserRow): HostUser => ({
    id: row.id,
    email: row.email,
    name: row.name ?? null,
    emailVerified: row.emailVerified,
  })

  const fireOnRequest = (ctx: Ctx, entry: AnyEntry, user: HostUser, attempt?: number) =>
    runEntryHook({
      addon: ADDON,
      name: 'onRequest',
      hook: hooks.onRequest,
      payload: { entry, user },
      entryId: entry.id,
      occurredAt: entry.createdAt,
      ctx: hookCtx(ctx, entry.id),
      store: store(ctx),
      attempt,
    })

  /** `occurredAt` is `decidedAt`: a re-approval after a revoke is a new event. */
  const fireDecision = (
    ctx: Ctx,
    name: Exclude<HookName, 'onRequest'>,
    entry: AnyEntry,
    actor: HostUser | null,
    options: { attempt?: number; recordSuccess?: boolean } = {},
  ) =>
    runEntryHook({
      addon: ADDON,
      name,
      hook: hooks[name],
      payload: { entry, actor },
      entryId: entry.id,
      occurredAt: entry.decidedAt ?? entry.createdAt,
      ctx: hookCtx(ctx, entry.id),
      store: store(ctx),
      ...options,
    })

  function assertFeature(feature: string) {
    if (!features.includes(feature)) {
      throw new KitError('BAD_REQUEST', 'UNKNOWN_FEATURE', `Unknown feature "${feature}"`)
    }
  }

  async function shouldAutoApprove(ctx: Ctx, user: HostUser, feature: string) {
    if (!autoApprove) return false
    if (requireVerifiedEmail && user.emailVerified !== true) return false
    if (typeof autoApprove !== 'function') return autoApprove === true
    try {
      return (await autoApprove({ user, feature })) === true
    } catch (error) {
      // Failing closed: a broken rule must not hand out access.
      host.logger(ctx).error('admin-kit: autoApprove failed', error)
      return false
    }
  }

  /** The server-side flag: true only while the person's entry for `feature` is approved. */
  async function has(ctx: Ctx, userId: string, feature: string): Promise<boolean> {
    assertFeature(feature)
    const entry = await store(ctx).findOne(byKey(userId, feature))
    return entry?.status === 'approved'
  }

  async function status(ctx: Ctx, user: HostUser, feature: string): Promise<RequestStatus> {
    assertFeature(feature)
    const entry = await store(ctx).findOne(byKey(user.id, feature))
    return { status: entry?.status ?? 'none' }
  }

  /**
   * A signed-in user asks for a feature. Idempotent per user and feature: a
   * second request (also a concurrent one) returns the existing state and fires
   * nothing. A rejected or revoked person cannot ask again; an admin can `grant`.
   */
  async function request(
    ctx: Ctx,
    user: HostUser,
    input: RequestInput,
  ): Promise<{ status: EarlyAccessStatus; alreadyRequested: boolean }> {
    assertFeature(input.feature)
    const entries = store(ctx)
    const key = byKey(user.id, input.feature)

    const existing = await entries.findOne(key)
    if (existing) return { status: existing.status, alreadyRequested: true }

    const approved = await shouldAutoApprove(ctx, user, input.feature)
    const now = new Date()
    let entry: AnyEntry
    try {
      entry = await entries.create({
        ...input.fields,
        userId: user.id,
        feature: input.feature,
        status: approved ? 'approved' : 'pending',
        note: input.note ?? null,
        requestKey: requestKeyOf(user.id, input.feature),
        createdAt: now,
        decidedAt: approved ? now : null,
        ...EMPTY_HOOK_STATE,
      })
    } catch (error) {
      // A concurrent request for the same pair won the unique key: request is idempotent.
      const winner = await entries.findOne(key)
      if (!winner) throw error
      return { status: winner.status, alreadyRequested: true }
    }

    const requested = await fireOnRequest(ctx, entry, user)
    if (approved) {
      // A successful onApprove must not hide a failed onRequest from the panel.
      await fireDecision(ctx, 'onApprove', entry, null, { recordSuccess: requested?.ok !== false })
    }
    return { status: entry.status, alreadyRequested: false }
  }

  async function list(ctx: Ctx, query: ListQuery) {
    const where: Filter[] = []
    if (query.status) where.push({ field: 'status', value: query.status })
    if (query.feature) where.push({ field: 'feature', value: query.feature })
    if (query.userId) where.push({ field: 'userId', value: query.userId })
    if (query.hookStatus) where.push({ field: 'lastHookStatus', value: query.hookStatus })
    const limit = Math.min(query.limit ?? DEFAULT_LIMIT, MAX_LIMIT)
    const offset = query.offset ?? 0
    const entries = store(ctx)
    const [items, total] = await Promise.all([
      entries.findMany({
        where,
        sortBy: { field: query.sortBy ?? 'createdAt', direction: query.sortDirection ?? 'desc' },
        limit,
        offset,
      }),
      entries.count(where),
    ])

    const userIds = [...new Set(items.map((entry) => entry.userId))]
    // A host without a user directory lists the entries without user details.
    const users =
      userIds.length && host.findUsersByIds ? await host.findUsersByIds(ctx, userIds) : []
    const usersById = new Map(users.map((user) => [user.id, user]))
    const listed: ListedEntry[] = items.map((entry) => {
      const user = usersById.get(entry.userId)
      return {
        ...entry,
        user: user ? { id: user.id, email: user.email, name: user.name ?? null } : null,
      }
    })
    return { entries: listed, total, limit, offset }
  }

  // One COUNT per status, run in parallel: Better Auth's adapter has no grouped query,
  // and each COUNT is served by the (status, ...) index.
  async function stats(ctx: Ctx) {
    const entries = store(ctx)
    const counts = await Promise.all(
      EARLY_ACCESS_STATUSES.map((value) => entries.count([{ field: 'status', value }])),
    )
    const byStatus = Object.fromEntries(
      EARLY_ACCESS_STATUSES.map((value, i) => [value, counts[i]]),
    ) as Record<EarlyAccessStatus, number>
    return { total: counts.reduce((sum, n) => sum + n, 0), ...byStatus }
  }

  const HOOK_OF = { approve: 'onApprove', reject: 'onReject', revoke: 'onRevoke' } as const

  /**
   * Moves entries along `approve`, `reject` or `revoke`. The status check is
   * part of the update, so two admins deciding the same entry at once yield
   * exactly one transition and exactly one hook.
   */
  async function decide(
    ctx: Ctx,
    transition: keyof typeof HOOK_OF,
    ids: string[],
    actor: HostUser | null,
  ): Promise<DecisionResult> {
    const entries = store(ctx)
    const { from, to } = EARLY_ACCESS_TRANSITIONS[transition]
    const result: DecisionResult = { updated: [], skipped: [], notFound: [], hookFailures: [] }

    for (const id of new Set(ids)) {
      const current = await entries.findOne([{ field: 'id', value: id }])
      if (!current) {
        result.notFound.push(id)
        continue
      }
      const changed = await entries.updateWhere(
        [
          { field: 'id', value: id },
          { field: 'status', operator: 'in', value: [...from] },
        ],
        { status: to, decidedAt: new Date() },
      )
      if (changed !== 1) {
        const latest = (await entries.findOne([{ field: 'id', value: id }])) ?? current
        result.skipped.push({ id, status: latest.status })
        continue
      }
      const entry = (await entries.findOne([{ field: 'id', value: id }])) ?? current
      const name = HOOK_OF[transition]
      const outcome = await fireDecision(ctx, name, entry, actor)
      if (outcome && !outcome.ok) result.hookFailures.push({ id, hook: name, error: outcome.error })
      const rowChanged =
        outcome !== null || (await dropUnretryableFailure(entries, entry, RETRYABLE_IN))
      // Re-read when the row changed again: the caller sees the hook outcome and any ctx.patch() writes.
      result.updated.push(
        rowChanged ? ((await entries.findOne([{ field: 'id', value: id }])) ?? entry) : entry,
      )
    }
    return result
  }

  /**
   * Gives a person access directly: creates an approved entry, or moves their
   * pending, rejected or revoked one to approved. An already approved entry is
   * left alone (`changed: false`) and fires nothing.
   */
  async function grant(
    ctx: Ctx,
    input: GrantInput,
    actor: HostUser | null,
  ): Promise<{ entry: AnyEntry; changed: boolean; hookError?: string }> {
    assertFeature(input.feature)
    const target = await findGrantTarget(host, ctx, input)

    const entries = store(ctx)
    const key = byKey(target.id, input.feature)
    const { from, to } = EARLY_ACCESS_TRANSITIONS.grant
    const approveExisting = async (): Promise<{ entry: AnyEntry; changed: boolean } | null> => {
      const existing = await entries.findOne(key)
      if (!existing) return null
      const changed = await entries.updateWhere(
        [
          { field: 'id', value: existing.id },
          { field: 'status', operator: 'in', value: [...from] },
        ],
        { status: to, decidedAt: new Date() },
      )
      const entry = (await entries.findOne([{ field: 'id', value: existing.id }])) ?? existing
      return { entry, changed: changed === 1 }
    }

    let outcome = await approveExisting()
    if (!outcome) {
      const now = new Date()
      try {
        const entry = await entries.create({
          ...input.fields,
          userId: target.id,
          feature: input.feature,
          status: to,
          note: input.note ?? null,
          requestKey: requestKeyOf(target.id, input.feature),
          createdAt: now,
          decidedAt: now,
          ...EMPTY_HOOK_STATE,
        })
        outcome = { entry, changed: true }
      } catch (error) {
        // The person asked at the same moment and won the unique key: approve that entry.
        outcome = await approveExisting()
        if (!outcome) throw error
      }
    }

    if (!outcome.changed) return outcome
    const fired = await fireDecision(ctx, 'onApprove', outcome.entry, actor)
    if (!fired && !(await dropUnretryableFailure(entries, outcome.entry, RETRYABLE_IN))) {
      return outcome
    }
    const entry =
      (await entries.findOne([{ field: 'id', value: outcome.entry.id }])) ?? outcome.entry
    return fired?.ok === false
      ? { entry, changed: true, hookError: fired.error }
      : { entry, changed: true }
  }

  /**
   * `grant` for several accounts, one at a time, so each one gets the same
   * checks, transition and `onApprove` as a single grant. One that fails does
   * not stop the rest.
   */
  async function grantMany(
    ctx: Ctx,
    input: Omit<GrantInput, 'userId' | 'email'> & { userIds: string[] },
    actor: HostUser | null,
  ): Promise<BulkGrantResult> {
    assertFeature(input.feature)
    const { userIds, ...shared } = input
    const results: BulkGrantResult['results'] = []
    for (const userId of new Set(userIds)) {
      try {
        const { changed, hookError } = await grant(ctx, { ...shared, userId }, actor)
        results.push({
          userId,
          status: changed ? 'granted' : 'skipped',
          ...(hookError ? { hookError } : {}),
        })
      } catch (error) {
        const expected = error instanceof KitError
        if (!expected) host.logger(ctx).error('admin-kit: could not grant early access', error)
        results.push({ userId, status: 'failed', error: expected ? error.message : 'Grant failed' })
      }
    }
    return { results }
  }

  /**
   * Runs the failed latest hook of each entry again, without moving its
   * status. Only an entry whose latest hook failed, and that is still in the
   * status the hook announced, is retried. Claiming the retry is a
   * compare-and-set on the attempt counter, so two operators clicking Retry at
   * once run the hook once. `event.id` is the one the first run had.
   */
  async function retryHooks(ctx: Ctx, ids: string[], actor: HostUser | null): Promise<RetryResult> {
    const entries = store(ctx)
    const results: RetryResult['results'] = []
    for (const id of new Set(ids)) {
      const entry = await entries.findOne([{ field: 'id', value: id }])
      if (!entry) {
        results.push({ id, ok: false, error: 'Entry not found' })
        continue
      }
      const name = entry.lastHookName
      const blocker = retryBlocker(entry)
      if (blocker || !name || !isHookName(name) || !hooks[name]) {
        results.push({ id, ok: false, error: blocker ?? 'No failed hook to retry' })
        continue
      }
      if (!RETRYABLE_IN[name].includes(entry.status)) {
        results.push({ id, hook: name, ok: false, error: `Entry is ${entry.status} now` })
        continue
      }
      let user: HostUser | null = null
      if (name === 'onRequest') {
        if (!host.findUserById) {
          results.push({
            id,
            hook: name,
            ok: false,
            error: 'This host cannot look up the linked user',
          })
          continue
        }
        const row = await host.findUserById(ctx, entry.userId)
        if (!row) {
          results.push({ id, hook: name, ok: false, error: 'The linked user no longer exists' })
          continue
        }
        user = toHostUser(row)
      }
      const attempt = await claimHookRetry(entries, id, entry)
      if (attempt === null) {
        results.push({ id, hook: name, ok: false, error: 'Another retry is running' })
        continue
      }
      const outcome =
        name === 'onRequest' && user
          ? await fireOnRequest(ctx, entry, user, attempt)
          : await fireDecision(ctx, name as Exclude<HookName, 'onRequest'>, entry, actor, {
              attempt,
            })
      results.push(
        outcome?.ok === false
          ? { id, hook: name, ok: false, error: outcome.error }
          : { id, hook: name, ok: true },
      )
    }
    return { results }
  }

  async function runAction(ctx: Ctx, actionId: string, ids: string[]): Promise<ActionResult> {
    const action = actions.find((candidate) => candidate.id === actionId)
    if (!action) throw new KitError('NOT_FOUND', 'UNKNOWN_ACTION', `No action "${actionId}"`)
    const unique = [...new Set(ids)]
    if (unique.length > 1 && !action.bulk) {
      throw new KitError(
        'BAD_REQUEST',
        'ACTION_NOT_BULK',
        `Action "${actionId}" runs on one entry at a time`,
      )
    }

    const entries = store(ctx)
    const results: ActionResult['results'] = []
    for (const id of unique) {
      const entry = await entries.findOne([{ field: 'id', value: id }])
      if (!entry) {
        results.push({ id, ok: false, error: 'Entry not found' })
        continue
      }
      try {
        await action.handler(entry, hookCtx(ctx, entry.id))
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

  return { has, status, request, list, stats, decide, grant, grantMany, retryHooks, runAction }
}

export type EarlyAccessService<Ctx> = ReturnType<typeof createEarlyAccessService<Ctx>>
