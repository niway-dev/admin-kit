import {
  type AdminAction,
  type Filter,
  type AdditionalFields,
  type EntryHookContext,
  type EmailPort,
  type HostAdapter,
  type HostUser,
  type RecordStore,
  type Transition,
  ENTRY_STATUSES,
  EMPTY_HOOK_STATE,
  KitError,
  TRANSITIONS,
  claimHookRetry,
  dropUnretryableFailure,
  retryBlocker,
  runEntryHook,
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
  /** A share code, with `referrals`. An unknown or malformed one is ignored. */
  referral?: unknown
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
export type PublicStatus = {
  email: string
  status: AnyEntry['status']
  position: number
  /** Present with `referrals`. */
  referral?: ReferralStatus
}

/** The caller's own referral state. */
export type ReferralStatus = {
  /** The code to share: a join that sends it as `referral` is attributed to this entry. */
  code: string
  verifiedReferrals: number
  /** Place among pending entries, credits first, then position. `null` once decided. */
  rank: number | null
}

/** A list row; `referralRank` is set when sorted by `rank`. */
export type ListedEntry = AnyEntry & { referralRank?: number }

/** What a share code looks like: 12 random bytes, base64url. */
const REFERRAL_CODE = /^[A-Za-z0-9_-]{16}$/

function newReferralCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
}

/** A share code is shown to its owner only, through `status`. */
function withoutReferralCode(entry: AnyEntry): AnyEntry {
  const { referralCode: _secret, ...rest } = entry
  return rest as AnyEntry
}

/** How a caller proves they own the email whose status they ask for. */
export type StatusProof = { token: string } | { user: HostUser }

/** The `purpose` the status token is signed for. */
export const STATUS_TOKEN_PURPOSE = 'admin-kit:waitlist-status:v1'

export type ListQuery = {
  status?: AnyEntry['status']
  /** Only entries whose latest hook run ended this way. */
  hookStatus?: 'ok' | 'failed'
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
  /** Updated entries whose hook failed. The transition stays; the operator can retry. */
  hookFailures: { id: string; hook: string; error: string }[]
}

export type ActionResult = { results: { id: string; ok: boolean; error?: string }[] }

export type RetryResult = { results: { id: string; hook?: string; ok: boolean; error?: string }[] }

/** The add-on name in `event.id`. */
const ADDON = 'waitlist'

/**
 * The statuses in which a failed hook may still be retried: the entry must
 * still be in the state the hook announced, or the retry would announce
 * something that is no longer true.
 */
const RETRYABLE_IN: Record<string, readonly AnyEntry['status'][]> = {
  onJoin: ['pending', 'approved', 'completed'],
  onApprove: ['approved', 'completed'],
  onReject: ['rejected'],
  onComplete: ['completed'],
}

export type ServiceConfig<Ctx> = {
  host: HostAdapter<Ctx>
  /** Handed to hooks and actions as `ctx.email`. @experimental */
  email?: EmailPort
  hooks: WaitlistHooks<AnyEntry>
  actions: AdminAction<AnyEntry>[]
  /** The declared `additionalFields`: the only columns `ctx.patch()` may write. */
  fields?: AdditionalFields
  /** Only a verified email links or completes an entry. Default: true. */
  requireVerifiedEmail?: boolean
  /** Lifetime of the status token handed to `onJoin`, in seconds. */
  statusTokenExpiresIn?: number
  /** Attribute and rank verified referrals; needs the referral columns. */
  referrals?: boolean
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
  email: emailPort,
  referrals = false,
}: ServiceConfig<Ctx>) {
  const store = (ctx: Ctx): RecordStore<AnyEntry> => host.store<AnyEntry>(ctx, WAITLIST_MODEL)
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

  /** A signed token that proves the holder received mail for this entry. */
  const statusTokenFor = (ctx: Ctx, entry: AnyEntry) =>
    signToken(
      host.secret(ctx),
      STATUS_TOKEN_PURPOSE,
      { entryId: entry.id, email: entry.email },
      statusTokenExpiresIn,
    )

  const fireOnJoin = async (ctx: Ctx, entry: AnyEntry, attempt?: number) =>
    runEntryHook({
      addon: ADDON,
      name: 'onJoin',
      hook: hooks.onJoin,
      // A retry mints a fresh token: the first one may have expired.
      payload: { entry, statusToken: await statusTokenFor(ctx, entry) },
      entryId: entry.id,
      occurredAt: entry.createdAt,
      ctx: hookCtx(ctx, entry.id),
      store: store(ctx),
      attempt,
    })

  const fireDecision = (
    ctx: Ctx,
    name: 'onApprove' | 'onReject',
    entry: AnyEntry,
    actor: HostUser | null,
    attempt?: number,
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
      attempt,
    })

  const fireOnComplete = (ctx: Ctx, entry: AnyEntry, user: HostUser, attempt?: number) =>
    runEntryHook({
      addon: ADDON,
      name: 'onComplete',
      hook: hooks.onComplete,
      payload: { entry, user },
      entryId: entry.id,
      // Completing happens once per entry; the approval time keeps the id stable.
      occurredAt: entry.decidedAt ?? entry.createdAt,
      ctx: hookCtx(ctx, entry.id),
      store: store(ctx),
      attempt,
    })

  /** The account linked to an entry, for an `onComplete` retry. */
  const userOf = async (ctx: Ctx, userId: string): Promise<HostUser | null> => {
    if (!host.findUserById) return null
    const row = await host.findUserById(ctx, userId)
    return row
      ? { id: row.id, email: row.email, name: row.name ?? null, emailVerified: row.emailVerified }
      : null
  }

  /** The entry a share code belongs to, or null for anything that is not a known code. */
  const referrerOf = async (ctx: Ctx, code: unknown) =>
    typeof code === 'string' && REFERRAL_CODE.test(code)
      ? store(ctx).findOne([{ field: 'referralCode', value: code }])
      : null

  /**
   * Rows written before `referrals` was turned on may hold no count, which
   * would sort unlike zero. SQL migrations backfill the default, so this
   * normally changes nothing. It is an unindexed update of the whole table, so
   * only the admin ranking runs it, once per service instance.
   */
  let countsBackfilled = false
  async function backfillCounts(ctx: Ctx) {
    if (countsBackfilled) return
    await store(ctx).updateWhere([{ field: 'referralCount', value: null }], { referralCount: 0 })
    countsBackfilled = true
  }

  /**
   * Recounts one entry's credits and stores the number. Credits are only ever
   * added, so writing only a higher number keeps a slower concurrent recount
   * from overwriting a newer one.
   */
  async function reconcileCredits(ctx: Ctx, referrerId: string): Promise<number> {
    const entries = store(ctx)
    await entries.updateWhere(
      [
        { field: 'id', value: referrerId },
        { field: 'referralCount', value: null },
      ],
      { referralCount: 0 },
    )
    const credits = await entries.count([
      { field: 'referrerId', value: referrerId },
      { field: 'referralCreditedAt', operator: 'ne', value: null },
    ])
    await entries.updateWhere(
      [
        { field: 'id', value: referrerId },
        { field: 'referralCount', operator: 'lt', value: credits },
      ],
      { referralCount: credits },
    )
    return credits
  }

  /**
   * One credit to the referrer, once this entry's person proved the email.
   * Safe to repeat: the credit is set once, and the count is recounted.
   */
  async function creditReferrer(ctx: Ctx, entry: AnyEntry, user: HostUser) {
    if (user.emailVerified !== true || !entry.referrerId) return
    const entries = store(ctx)
    const referrer = await entries.findOne([{ field: 'id', value: entry.referrerId }])
    // The same account under another address refers itself: no credit.
    if (!referrer || referrer.email === entry.email || referrer.userId === user.id) return
    await entries.updateWhere(
      [
        { field: 'id', value: entry.id },
        { field: 'referralCreditedAt', value: null },
      ],
      { referralCreditedAt: new Date() },
    )
    await reconcileCredits(ctx, referrer.id)
  }

  const PENDING: Filter = { field: 'status', value: 'pending' }

  /** Pending entries with more credits than this. */
  const countAbove = (ctx: Ctx, credits: number) =>
    store(ctx).count([PENDING, { field: 'referralCount', operator: 'gt', value: credits }])

  /** Pending entries with this stored count who joined before `position`. */
  const countEarlier = (ctx: Ctx, count: number | null, position: number) =>
    store(ctx).count([
      PENDING,
      { field: 'referralCount', value: count },
      { field: 'position', operator: 'lt', value: position },
    ])

  /** Pending entries with more credits, and those with as many who joined earlier, plus one. */
  async function rankOf(ctx: Ctx, credits: number, position: number) {
    const counts = await Promise.all([
      countAbove(ctx, credits),
      countEarlier(ctx, credits, position),
      // A row from before referrals may hold no count yet: it counts as zero.
      ...(credits === 0 ? [countEarlier(ctx, null, position)] : []),
    ])
    return counts.reduce((sum, n) => sum + n, 1)
  }

  /** The code of an entry, giving one to a row that predates referrals. */
  async function referralCodeOf(ctx: Ctx, entry: AnyEntry): Promise<string> {
    if (entry.referralCode) return entry.referralCode
    const entries = store(ctx)
    const byId: Filter = { field: 'id', value: entry.id }
    await entries.updateWhere([byId, { field: 'referralCode', value: null }], {
      referralCode: newReferralCode(),
    })
    // Read back: a concurrent request may have set it first.
    return (await entries.findOne([byId]))!.referralCode!
  }

  async function referralStatus(ctx: Ctx, entry: AnyEntry): Promise<ReferralStatus> {
    const code = await referralCodeOf(ctx, entry)
    const verifiedReferrals = await reconcileCredits(ctx, entry.id)
    const rank =
      entry.status === 'pending' ? await rankOf(ctx, verifiedReferrals, entry.position) : null
    return { code, verifiedReferrals, rank }
  }

  /**
   * `countEarlier` for consecutive rows of one unfiltered level, starting at
   * `offset` in position order: a row's index, or the previous row's number
   * when they tie. Only the first row can tie with one before the page.
   */
  async function earlierFromOffset(ctx: Ctx, level: number, rows: AnyEntry[], offset: number) {
    const earlier: number[] = []
    for (const [i, row] of rows.entries()) {
      if (i > 0) {
        earlier.push(row.position === rows[i - 1]!.position ? earlier[i - 1]! : offset + i)
      } else {
        earlier.push(offset === 0 ? 0 : await countEarlier(ctx, level, row.position))
      }
    }
    return earlier
  }

  /**
   * One page of pending entries, most credits first, then by position. The
   * store sorts by one field, so the page is read one credit level at a time.
   * `filters` narrow the rows shown, never the ranks.
   */
  async function ranking(ctx: Ctx, filters: Filter[], limit: number, offset: number) {
    await backfillCounts(ctx)
    const entries = store(ctx)
    const where: Filter[] = [...filters, PENDING]
    const total = await entries.count(where)
    const page: ListedEntry[] = []
    let skip = offset
    let below: number | null = null
    while (page.length < limit && offset < total) {
      const under: Filter[] =
        below === null ? [] : [{ field: 'referralCount', operator: 'lt', value: below }]
      const [top] = await entries.findMany({
        where: [...where, ...under],
        sortBy: { field: 'referralCount', direction: 'desc' },
        limit: 1,
      })
      if (!top) break
      const level = top.referralCount ?? 0
      const levelWhere: Filter[] = [...where, { field: 'referralCount', value: level }]
      const size = await entries.count(levelWhere)
      if (skip < size) {
        const rows = await entries.findMany({
          where: levelWhere,
          sortBy: { field: 'position', direction: 'asc' },
          offset: skip,
          limit: limit - page.length,
        })
        const more = await countAbove(ctx, level)
        const earlier = filters.length
          ? await Promise.all(rows.map((row) => countEarlier(ctx, level, row.position)))
          : await earlierFromOffset(ctx, level, rows, skip)
        rows.forEach((row, i) => {
          page.push({ ...withoutReferralCode(row), referralRank: more + earlier[i]! + 1 })
        })
        skip = 0
      } else {
        skip -= size
      }
      below = level
    }
    return { entries: page, total, limit, offset }
  }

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
    // Only the join that creates the entry is attributed: a later one with a
    // code must not claim someone already on the list.
    const referrer = referrals ? await referrerOf(ctx, input.referral) : null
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
        ...EMPTY_HOOK_STATE,
        ...(referrals
          ? {
              referralCode: newReferralCode(),
              referrerId: referrer?.id ?? null,
              referralCount: 0,
              referralCreditedAt: null,
            }
          : {}),
      })
    } catch (error) {
      // A concurrent join with the same email won the unique index: join is idempotent.
      const winner = await entries.findOne([{ field: 'email', value: email }])
      if (!winner) throw error
      return { ok: true }
    }

    await fireOnJoin(ctx, entry)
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
    return {
      email: entry.email,
      status: entry.status,
      position: entry.position,
      ...(referrals ? { referral: await referralStatus(ctx, entry) } : {}),
    }
  }

  async function list(ctx: Ctx, query: ListQuery) {
    const where: Filter[] = []
    if (query.status) where.push({ field: 'status', value: query.status })
    if (query.source) where.push({ field: 'source', value: query.source })
    if (query.locale) where.push({ field: 'locale', value: query.locale })
    if (query.hookStatus) where.push({ field: 'lastHookStatus', value: query.hookStatus })
    if (query.search) {
      where.push({ field: 'email', operator: 'contains', value: normalizeEmail(query.search) })
    }
    const limit = Math.min(query.limit ?? DEFAULT_LIMIT, MAX_LIMIT)
    const offset = query.offset ?? 0
    if (referrals && query.sortBy === 'rank') {
      if (query.status && query.status !== 'pending') {
        throw new KitError('BAD_REQUEST', 'RANK_IS_PENDING_ONLY', 'Only pending entries are ranked')
      }
      const narrowing = where.filter((filter) => filter.field !== 'status')
      return ranking(ctx, narrowing, limit, offset)
    }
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
    // Also with referrals off: the column, and its codes, may still be there.
    const rows: ListedEntry[] = items.map(withoutReferralCode)
    return { entries: rows, total, limit, offset }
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
      const name = transition === 'approve' ? 'onApprove' : 'onReject'
      const outcome = await fireDecision(ctx, name, entry, actor)
      if (outcome && !outcome.ok) result.hookFailures.push({ id, hook: name, error: outcome.error })
      const rowChanged =
        outcome !== null || (await dropUnretryableFailure(entries, entry, RETRYABLE_IN))
      // Re-read when the row changed again: the caller sees the hook outcome and any ctx.patch() writes.
      const latest = rowChanged
        ? ((await entries.findOne([{ field: 'id', value: id }])) ?? entry)
        : entry
      result.updated.push(withoutReferralCode(latest))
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

    // Before the transitions, so approval plays no part. A failure here must not
    // stop them; the next account update runs it again.
    if (referrals) {
      try {
        await creditReferrer(ctx, entry, user)
      } catch (error) {
        host.logger(ctx).error('admin-kit: crediting the referral failed', error)
      }
    }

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
      await fireOnComplete(ctx, completed, user)
      return
    }

    // Not approved: the relation is still recorded, but the lifecycle does not move.
    // A completed entry without a user had its account deleted: a later account
    // with the same address does not inherit it.
    if (entry.userId === null && entry.status !== 'completed') {
      await entries.updateWhere(
        [
          { field: 'id', value: entry.id },
          { field: 'userId', value: null },
        ],
        { userId: user.id },
      )
    }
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
      const allowed = name ? RETRYABLE_IN[name] : undefined
      const blocker = retryBlocker(entry)
      if (blocker || !name || !allowed || !hooks[name as keyof typeof hooks]) {
        results.push({ id, ok: false, error: blocker ?? 'No failed hook to retry' })
        continue
      }
      if (!allowed.includes(entry.status)) {
        results.push({ id, hook: name, ok: false, error: `Entry is ${entry.status} now` })
        continue
      }
      let user: HostUser | null = null
      if (name === 'onComplete') {
        if (!entry.userId) {
          results.push({ id, hook: name, ok: false, error: 'The linked user no longer exists' })
          continue
        }
        if (!host.findUserById) {
          results.push({
            id,
            hook: name,
            ok: false,
            error: 'This host cannot look up the linked user',
          })
          continue
        }
        user = await userOf(ctx, entry.userId)
        if (!user) {
          results.push({ id, hook: name, ok: false, error: 'The linked user no longer exists' })
          continue
        }
      }
      const attempt = await claimHookRetry(entries, id, entry)
      if (attempt === null) {
        results.push({ id, hook: name, ok: false, error: 'Another retry is running' })
        continue
      }

      let outcome
      if (name === 'onJoin') outcome = await fireOnJoin(ctx, entry, attempt)
      else if (name === 'onComplete' && user)
        outcome = await fireOnComplete(ctx, entry, user, attempt)
      else {
        outcome = await fireDecision(ctx, name as 'onApprove' | 'onReject', entry, actor, attempt)
      }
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

  return { join, status, list, stats, decide, userSignedUp, retryHooks, runAction }
}

export type WaitlistService<Ctx> = ReturnType<typeof createWaitlistService<Ctx>>
