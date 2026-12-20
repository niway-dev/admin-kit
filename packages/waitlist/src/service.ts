import {
  type AdminAction,
  type Filter,
  type AdditionalFields,
  type EntryHookContext,
  type HostAdapter,
  type HostUser,
  type RecordStore,
  type Transition,
  ENTRY_STATUSES,
  KitError,
  TRANSITIONS,
  fireHook,
  validatePatch,
  normalizeEmail,
  signToken,
  verifyToken,
} from '@admin-kit/core'
import {
  DEFAULT_STATUS_TOKEN_EXPIRES_IN,
  WAITLIST_MODEL,
  type WaitlistEntry,
  type WaitlistHooks,
} from './model'

type AnyEntry = WaitlistEntry<any>

export type JoinInput = {
  email: string
  source?: string
  locale?: string
  /** The honeypot value: any non-empty value marks the request as a bot. */
  honeypot?: string
  /** The validated `additionalFields` values. */
  fields?: Record<string, unknown>
}

/**
 * What `join` answers, always the same whether the email is new, already on
 * the list or caught by the honeypot, so the endpoint reveals nothing about
 * who is on the list.
 */
export type JoinResult = { ok: true }

/** An entry's state, shown only to someone who proved they own the email. */
export type PublicStatus = { email: string; status: AnyEntry['status']; position: number }

/** How a caller proves they own the email whose status they ask for. */
export type StatusProof = { token: string } | { user: HostUser }

/** The `purpose` the status token is signed for. */
export const STATUS_TOKEN_PURPOSE = 'admin-kit:waitlist-status:v1'

export type ListQuery = {
  status?: AnyEntry['status']
  search?: string
  source?: string
  locale?: string
  sortBy?: string
  sortDirection?: 'asc' | 'desc'
  limit?: number
  offset?: number
}

export type DecisionResult = {
  /** Entries that moved to the new status in this call. */
  updated: AnyEntry[]
  /** Ids that exist but were not in a status the transition leaves (already decided). */
  skipped: { id: string; status: AnyEntry['status'] }[]
  notFound: string[]
}

export type ActionResult = { results: { id: string; ok: boolean; error?: string }[] }

export type ServiceConfig<Ctx> = {
  host: HostAdapter<Ctx>
  hooks: WaitlistHooks<AnyEntry>
  actions: AdminAction<AnyEntry>[]
  /** The declared `additionalFields`: the only columns `ctx.patch()` may write. */
  fields?: AdditionalFields
  /** Only a verified email links or completes an entry. Default: true. */
  requireVerifiedEmail?: boolean
  /** Lifetime of the status token handed to `onJoin`, in seconds. */
  statusTokenExpiresIn?: number
}

const DEFAULT_LIMIT = 50
export const MAX_LIMIT = 200

/**
 * The waitlist rules, written against the host adapter only. Admin checks are
 * the caller's job (the endpoint layer); this layer never reads a session.
 */
export function createWaitlistService<Ctx>({
  host,
  hooks,
  actions,
  requireVerifiedEmail = true,
  statusTokenExpiresIn = DEFAULT_STATUS_TOKEN_EXPIRES_IN,
  fields = {},
}: ServiceConfig<Ctx>) {
  const store = (ctx: Ctx): RecordStore<AnyEntry> => host.store<AnyEntry>(ctx, WAITLIST_MODEL)
  /** The context a hook or action gets for one entry; `patch` writes back to that entry. */
  const hookCtx = (ctx: Ctx, entryId: string): EntryHookContext => ({
    request: host.request(ctx),
    logger: host.logger(ctx),
    patch: async (values) => {
      const update = validatePatch(fields, values)
      if (Object.keys(update).length === 0) return
      await store(ctx).updateWhere([{ field: 'id', value: entryId }], update)
    },
  })

  /** A signed token that proves the holder received mail for this entry. */
  const statusTokenFor = (ctx: Ctx, entry: AnyEntry) =>
    signToken(
      host.secret(ctx),
      STATUS_TOKEN_PURPOSE,
      { entryId: entry.id, email: entry.email },
      statusTokenExpiresIn,
    )

  /**
   * Adds the email to the list. Idempotent per normalized email, and the
   * answer is the same for a new email, a known one and a bot, so join cannot
   * be used to learn who is on the list. `onJoin` fires once per email, ever.
   */
  async function join(ctx: Ctx, input: JoinInput): Promise<JoinResult> {
    const entries = store(ctx)

    // A human leaves the hidden field empty. Answer like a success so the bot
    // learns nothing, but store nothing and fire nothing.
    if (input.honeypot) return { ok: true }

    const email = normalizeEmail(input.email)
    const existing = await entries.findOne([{ field: 'email', value: email }])
    if (existing) return { ok: true }

    const [last] = await entries.findMany({
      sortBy: { field: 'position', direction: 'desc' },
      limit: 1,
    })
    let entry: AnyEntry
    try {
      entry = await entries.create({
        ...input.fields,
        email,
        source: input.source ?? null,
        locale: input.locale ?? null,
        status: 'pending',
        position: (last?.position ?? 0) + 1,
        userId: null,
        createdAt: new Date(),
        decidedAt: null,
      })
    } catch (error) {
      // A concurrent join with the same email won the unique index: join is idempotent.
      const winner = await entries.findOne([{ field: 'email', value: email }])
      if (!winner) throw error
      return { ok: true }
    }

    const statusToken = await statusTokenFor(ctx, entry)
    await fireHook('onJoin', hooks.onJoin, { entry, statusToken }, hookCtx(ctx, entry.id))
    return { ok: true }
  }

  /**
   * The state of one entry, for someone who proved they own its email: the
   * holder of a status token (sent by the host from `onJoin`), or the
   * signed-in user asking about their own email (verified, unless
   * `requireVerifiedEmail` is off). Anyone else learns nothing.
   */
  async function status(ctx: Ctx, proof: StatusProof): Promise<PublicStatus> {
    let entry: AnyEntry | null
    if ('token' in proof) {
      const claims = await verifyToken(host.secret(ctx), STATUS_TOKEN_PURPOSE, proof.token)
      if (!claims?.entryId || !claims.email) {
        throw new KitError(
          'BAD_REQUEST',
          'INVALID_STATUS_TOKEN',
          'This link is invalid or has expired',
        )
      }
      entry = await store(ctx).findOne([{ field: 'id', value: claims.entryId }])
      if (entry && entry.email !== claims.email) entry = null
    } else {
      if (requireVerifiedEmail && proof.user.emailVerified !== true) {
        throw new KitError('FORBIDDEN', 'EMAIL_NOT_VERIFIED', 'Verify your email first')
      }
      entry = await store(ctx).findOne([
        { field: 'email', value: normalizeEmail(proof.user.email) },
      ])
    }
    if (!entry) {
      throw new KitError('NOT_FOUND', 'NOT_ON_WAITLIST', 'This email is not on the waitlist')
    }
    return { email: entry.email, status: entry.status, position: entry.position }
  }

  async function list(ctx: Ctx, query: ListQuery) {
    const where: Filter[] = []
    if (query.status) where.push({ field: 'status', value: query.status })
    if (query.source) where.push({ field: 'source', value: query.source })
    if (query.locale) where.push({ field: 'locale', value: query.locale })
    if (query.search) {
      where.push({ field: 'email', operator: 'contains', value: normalizeEmail(query.search) })
    }
    const limit = Math.min(query.limit ?? DEFAULT_LIMIT, MAX_LIMIT)
    const offset = query.offset ?? 0
    const entries = store(ctx)
    const [items, total] = await Promise.all([
      entries.findMany({
        where,
        sortBy: { field: query.sortBy ?? 'position', direction: query.sortDirection ?? 'asc' },
        limit,
        offset,
      }),
      entries.count(where),
    ])
    return { entries: items, total, limit, offset }
  }

  // One COUNT per status, run in parallel: Better Auth's adapter has no grouped query,
  // and each COUNT is served by the (status, ...) index.
  async function stats(ctx: Ctx) {
    const entries = store(ctx)
    const counts = await Promise.all(
      ENTRY_STATUSES.map((value) => entries.count([{ field: 'status', value }])),
    )
    const byStatus = Object.fromEntries(
      ENTRY_STATUSES.map((value, i) => [value, counts[i]]),
    ) as Record<AnyEntry['status'], number>
    return { total: counts.reduce((sum, n) => sum + n, 0), ...byStatus }
  }

  /**
   * Moves entries `pending → approved | rejected`. The status check is part of
   * the update, so two admins deciding the same entry at once yield exactly one
   * transition and exactly one hook.
   */
  async function decide(
    ctx: Ctx,
    transition: Extract<Transition, 'approve' | 'reject'>,
    ids: string[],
    actor: HostUser | null,
  ): Promise<DecisionResult> {
    const entries = store(ctx)
    const { from, to } = TRANSITIONS[transition]
    const result: DecisionResult = { updated: [], skipped: [], notFound: [] }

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
      result.updated.push(entry)
      const hook = transition === 'approve' ? hooks.onApprove : hooks.onReject
      await fireHook(
        transition === 'approve' ? 'onApprove' : 'onReject',
        hook,
        { entry, actor },
        hookCtx(ctx, entry.id),
      )
    }
    return result
  }

  /**
   * Called when a user account is created or updated. An entry with the same
   * email links to the user; an approved one also completes (and fires
   * `onComplete`). Nothing happens until the email is verified, unless
   * `requireVerifiedEmail` is off: the address is only proof of identity once
   * the person showed they receive mail there.
   */
  async function userSignedUp(ctx: Ctx, user: HostUser): Promise<void> {
    if (requireVerifiedEmail && user.emailVerified !== true) return
    const entries = store(ctx)
    const entry = await entries.findOne([{ field: 'email', value: normalizeEmail(user.email) }])
    if (!entry) return

    const { from, to } = TRANSITIONS.complete
    if ((from as readonly string[]).includes(entry.status)) {
      const changed = await entries.updateWhere(
        [
          { field: 'id', value: entry.id },
          { field: 'status', operator: 'in', value: [...from] },
        ],
        { status: to, userId: user.id },
      )
      if (changed !== 1) return
      const completed = (await entries.findOne([{ field: 'id', value: entry.id }])) ?? {
        ...entry,
        status: to,
        userId: user.id,
      }
      await fireHook(
        'onComplete',
        hooks.onComplete,
        { entry: completed, user },
        hookCtx(ctx, completed.id),
      )
      return
    }

    // Not approved: the relation is still recorded, but the lifecycle does not move.
    if (entry.userId === null) {
      await entries.updateWhere(
        [
          { field: 'id', value: entry.id },
          { field: 'userId', value: null },
        ],
        { userId: user.id },
      )
    }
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

  return { join, status, list, stats, decide, userSignedUp, runAction }
}

export type WaitlistService<Ctx> = ReturnType<typeof createWaitlistService<Ctx>>
