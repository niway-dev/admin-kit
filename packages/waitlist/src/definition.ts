import {
  type AdditionalFields,
  type AddonDefinition,
  type HostAdapter,
  type HostUser,
  type RouteDefinition,
  assertNoReservedFields,
  assertUntrustedInputCanFillRequired,
  assertValidActions,
  type UserHistoryReader,
  describeActions,
  describeFields,
  describeOperations,
  ENTRY_STATUSES,
  KitError,
  permittedActions,
  resolveMaxBatchSize,
  untrustedFieldsShape,
  untrustedInputFields,
  type UserDataProvider,
  deleteUserRows,
  pickFields,
  readUserRows,
  normalizeEmail,
  type UserDataSubject,
} from '@admin-kit/core'
import * as z from 'zod'
import {
  BASE_FIELDS,
  DEFAULT_RATE_LIMIT,
  REFERRAL_FIELDS,
  WAITLIST_MODEL,
  buildModels,
  type WaitlistCoreOptions,
  type WaitlistEntryBase,
} from './model'
import { MAX_LIMIT, createWaitlistService } from './service'

/** @experimental */
export type WaitlistDefinitionOptions<F extends AdditionalFields, Ctx> = WaitlistCoreOptions<F> & {
  /** Where entries live, who is calling, the server secret and the logger. */
  host: HostAdapter<Ctx>
}

const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254))

/**
 * The waitlist as a host-neutral add-on: its model, its routes (the same
 * operations the Better Auth plugin serves under `/waitlist/*`) and the
 * `userSignedUp` trigger. A transport adapter mounts the routes; `waitlist()`
 * is the Better Auth one.
 *
 * The routes take their input already validated by `schemas` on transports
 * that validate first (Better Auth); `executeRoute` validates on the others.
 *
 * @experimental
 */
export function waitlistDefinition<const F extends AdditionalFields = {}, Ctx = unknown>(
  options: WaitlistDefinitionOptions<F, Ctx>,
) {
  const additionalFields = (options.additionalFields ?? {}) as AdditionalFields
  const actions = options.actions ?? []
  const referrals = options.referrals === true
  // The names the kit owns, and `referral`, the join body key, with referrals on.
  const reserved: readonly string[] = referrals
    ? [...BASE_FIELDS, ...REFERRAL_FIELDS, 'referral']
    : BASE_FIELDS
  assertNoReservedFields(additionalFields, reserved)
  assertUntrustedInputCanFillRequired(additionalFields, 'the public /waitlist/join')
  assertValidActions(actions as never)

  const honeypotField = options.honeypotField ?? 'website'
  if (honeypotField in additionalFields || reserved.includes(honeypotField)) {
    throw new Error(`honeypotField "${honeypotField}" collides with a field of the model`)
  }

  const { host } = options
  const service = createWaitlistService<Ctx>({
    host,
    email: options.email,
    hooks: (options.hooks ?? {}) as never,
    actions: actions as never,
    fields: additionalFields,
    requireVerifiedEmail: options.requireVerifiedEmail !== false,
    statusTokenExpiresIn: options.statusTokenExpiresIn,
    referrals,
  })

  const sortable = [
    ...BASE_FIELDS,
    ...Object.keys(additionalFields),
    // Never the share code. `rank` is the referral ranking of pending entries.
    ...(referrals ? ['referralCount', 'referralCreditedAt', 'rank'] : []),
  ] as [string, ...string[]]
  const maxBatchSize = resolveMaxBatchSize(options.maxBatchSize, 'waitlist')
  const idsSchema = z.array(z.string().min(1)).min(1).max(maxBatchSize)

  // Added to the record, not spread beside it: a second spread would drop the
  // index signature that types additionalFields in the join body.
  const joinFields = untrustedFieldsShape(additionalFields)
  // Any value is accepted: a bad code is ignored, never an error.
  if (referrals) joinFields.referral = z.unknown().optional()

  const schemas = {
    join: z.object({
      email: emailSchema,
      source: z.string().trim().min(1).max(100).optional(),
      locale: z.string().trim().min(1).max(35).optional(),
      [honeypotField]: z.string().max(500).optional(),
      // Reference fields are refused: the kit cannot check that an anonymous
      // caller may point the entry at that organization or team.
      ...joinFields,
    }),
    status: z.object({ token: z.string().min(1).max(2000).optional() }),
    list: z.object({
      status: z.enum(ENTRY_STATUSES).optional(),
      search: z.string().trim().min(1).max(254).optional(),
      source: z.string().min(1).max(100).optional(),
      locale: z.string().min(1).max(35).optional(),
      hookStatus: z.enum(['ok', 'failed']).optional(),
      sortBy: z.enum(sortable).optional(),
      sortDirection: z.enum(['asc', 'desc']).optional(),
      limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
      offset: z.coerce.number().int().min(0).optional(),
    }),
    decision: z.object({ id: z.string().min(1) }),
    bulk: z.object({ ids: idsSchema }),
    runAction: z.object({ actionId: z.string().min(1), ids: idsSchema }),
  }

  /** A single approve/reject: the entry must exist and still be pending. */
  const decideOne = async (
    ctx: Ctx,
    transition: 'approve' | 'reject',
    id: string,
    actor: HostUser,
  ) => {
    const result = await service.decide(ctx, transition, [id], actor)
    if (result.notFound.length > 0) {
      throw new KitError('NOT_FOUND', 'ENTRY_NOT_FOUND', 'Entry not found')
    }
    const skipped = result.skipped[0]
    if (skipped) {
      throw new KitError('CONFLICT', 'ENTRY_NOT_PENDING', `Entry is already ${skipped.status}`)
    }
    const failure = result.hookFailures[0]
    return { entry: result.updated[0], ...(failure ? { hookError: failure.error } : {}) }
  }

  const rate = options.rateLimit === false ? null : options.rateLimit
  const limits =
    options.rateLimit === false
      ? null
      : {
          join: { key: 'waitlist-join', ...DEFAULT_RATE_LIMIT.join, ...rate?.join },
          status: { key: 'waitlist-status', ...DEFAULT_RATE_LIMIT.status, ...rate?.status },
        }

  const route = <Input, Output>(definition: RouteDefinition<Ctx, Input, Output>) => definition
  const routes = {
    waitlistJoin: route({
      id: 'waitlistJoin',
      method: 'POST',
      path: '/waitlist/join',
      auth: 'public',
      input: schemas.join,
      captcha: true,
      rateLimit: limits?.join ?? null,
      handler: ({ ctx, input }) => {
        const { email, source, locale, ...rest } = input as Record<string, unknown> & {
          email: string
          source?: string
          locale?: string
        }
        const honeypot = rest[honeypotField]
        const referral = rest.referral
        const fields = Object.fromEntries(
          Object.keys(untrustedInputFields(additionalFields))
            .filter((name) => rest[name] !== undefined)
            .map((name) => [name, rest[name]]),
        )
        return service.join(ctx, {
          email,
          source,
          locale,
          honeypot: typeof honeypot === 'string' ? honeypot : undefined,
          referral,
          fields,
        })
      },
    }),

    // Public, but it only answers someone who proved they own the email:
    // the holder of the token `onJoin` received, or the signed-in user about
    // their own email. It never takes an email to look up. The user is only
    // read when there is no token, so a token request never touches the session.
    waitlistStatus: route({
      id: 'waitlistStatus',
      method: 'GET',
      path: '/waitlist/status',
      auth: 'public',
      input: schemas.status,
      rateLimit: limits?.status ?? null,
      // The caller's own entry, and with referrals their share code.
      noStore: true,
      handler: async ({ ctx, input }) => {
        if (input.token) return service.status(ctx, { token: input.token })
        const user = await host.getUser(ctx)
        // A machine token is nobody's address to prove.
        if (!user || user.machine) {
          throw new KitError(
            'UNAUTHORIZED',
            'UNAUTHORIZED',
            'Sign in or open the link from your email',
          )
        }
        return service.status(ctx, { user })
      },
    }),

    // Public on purpose: the join form renders its inputs from this. It
    // carries labels and types, never actions, counts or the honeypot name
    // (a bot that read it could skip the trap).
    waitlistFields: route({
      id: 'waitlistFields',
      method: 'GET',
      path: '/waitlist/fields',
      auth: 'public',
      handler: async () => ({ fields: describeFields(untrustedInputFields(additionalFields)) }),
    }),

    waitlistConfig: route({
      id: 'waitlistConfig',
      method: 'GET',
      path: '/waitlist/config',
      auth: 'admin',
      operation: 'waitlist.read',
      handler: async ({ can }) => ({
        model: WAITLIST_MODEL,
        statuses: [...ENTRY_STATUSES],
        fields: describeFields(additionalFields),
        actions: describeActions(permittedActions('waitlist', actions, can)),
        maxBatchSize,
        ...(referrals ? { referrals: true } : {}),
        ...describeOperations('waitlist', can),
      }),
    }),

    waitlistList: route({
      id: 'waitlistList',
      method: 'GET',
      path: '/waitlist/list',
      auth: 'admin',
      operation: 'waitlist.read',
      input: schemas.list,
      handler: ({ ctx, input }) => service.list(ctx, input),
    }),

    waitlistStats: route({
      id: 'waitlistStats',
      method: 'GET',
      path: '/waitlist/stats',
      auth: 'admin',
      operation: 'waitlist.read',
      handler: ({ ctx }) => service.stats(ctx),
    }),

    waitlistApprove: route({
      id: 'waitlistApprove',
      method: 'POST',
      path: '/waitlist/approve',
      auth: 'admin',
      operation: 'waitlist.decide',
      input: schemas.decision,
      handler: ({ ctx, input, user }) => decideOne(ctx, 'approve', input.id, admin(user)),
    }),

    waitlistReject: route({
      id: 'waitlistReject',
      method: 'POST',
      path: '/waitlist/reject',
      auth: 'admin',
      operation: 'waitlist.decide',
      input: schemas.decision,
      handler: ({ ctx, input, user }) => decideOne(ctx, 'reject', input.id, admin(user)),
    }),

    waitlistBulkApprove: route({
      id: 'waitlistBulkApprove',
      method: 'POST',
      path: '/waitlist/bulk-approve',
      auth: 'admin',
      operation: 'waitlist.decide',
      input: schemas.bulk,
      handler: ({ ctx, input, user }) => service.decide(ctx, 'approve', input.ids, admin(user)),
    }),

    waitlistBulkReject: route({
      id: 'waitlistBulkReject',
      method: 'POST',
      path: '/waitlist/bulk-reject',
      auth: 'admin',
      operation: 'waitlist.decide',
      input: schemas.bulk,
      handler: ({ ctx, input, user }) => service.decide(ctx, 'reject', input.ids, admin(user)),
    }),

    waitlistRunAction: route({
      id: 'waitlistRunAction',
      method: 'POST',
      path: '/waitlist/run-action',
      auth: 'admin',
      operation: ({ actionId }) => `waitlist.action.${actionId}`,
      input: schemas.runAction,
      handler: ({ ctx, input }) => service.runAction(ctx, input.actionId, input.ids),
    }),

    // Runs each entry's failed latest hook again; never moves the status.
    waitlistRetryHook: route({
      id: 'waitlistRetryHook',
      method: 'POST',
      path: '/waitlist/retry-hook',
      auth: 'admin',
      operation: 'waitlist.retry',
      input: schemas.bulk,
      handler: ({ ctx, input, user }) => service.retryHooks(ctx, input.ids, admin(user)),
    }),
  }

  /**
   * The person's entry, by the user id the sign-up trigger linked. Who joined or
   * decided is not stored, so no actor is claimed.
   *
   * The link comes from an address match, and deleting an account clears it, so
   * the next account with that address gets the entry. Events older than the
   * account are therefore left out.
   */
  const historyForUser: UserHistoryReader<Ctx> = async (ctx, { userId, email, createdAt }) => {
    const entries = await host.store<WaitlistEntryBase>(ctx, WAITLIST_MODEL).findMany({
      where: [{ field: 'userId', value: userId }],
      sortBy: { field: 'createdAt', direction: 'desc' },
      limit: MAX_LIMIT,
    })
    // Without `requireVerifiedEmail` the link may rest on an unproven address.
    const owned =
      options.requireVerifiedEmail === false
        ? entries.filter((entry) => entry.email === email)
        : entries
    const events = owned.flatMap((entry) => {
      const joined = { id: `${entry.id}:joined`, event: 'joined', occurredAt: entry.createdAt }
      if (!entry.decidedAt || entry.status === 'pending') return [joined]
      // A completed entry keeps the instant of its approval in `decidedAt`.
      const decision = entry.status === 'rejected' ? 'rejected' : 'approved'
      return [
        joined,
        { id: `${entry.id}:${decision}`, event: decision, occurredAt: entry.decidedAt },
      ]
    })
    return events.filter((event) => new Date(event.occurredAt) >= createdAt)
  }

  const rows = (ctx: Ctx) => host.store<WaitlistEntryBase>(ctx, WAITLIST_MODEL)
  // Server-only and reference fields are the host's own records about an entry.
  const submitted = Object.keys(untrustedInputFields(additionalFields))

  /**
   * The link to an account comes from an address match, so it proves nothing by
   * itself: the address may be unverified, or have had an earlier owner. An entry
   * is the account's only when it is linked, the account's verified address is the
   * entry's, and the entry is not older than the account.
   */
  async function recordsOf(ctx: Ctx, subject: UserDataSubject) {
    const email = subject.email ? normalizeEmail(subject.email) : ''
    const linked = await readUserRows(rows(ctx), [{ field: 'userId', value: subject.userId }])
    const matching = email
      ? await readUserRows(rows(ctx), [{ field: 'email', value: email }])
      : { rows: [], truncated: false }
    const since = subject.createdAt ? new Date(subject.createdAt).getTime() : Number.NaN
    const owned = linked.rows.filter(
      (entry) =>
        subject.emailVerified === true &&
        email !== '' &&
        entry.email === email &&
        new Date(entry.createdAt).getTime() >= since,
    )
    const mine = new Set(owned.map((entry) => entry.id))
    const review = new Set(
      [...linked.rows, ...matching.rows].map((entry) => entry.id).filter((id) => !mine.has(id)),
    )
    return { owned, review: [...review], truncated: linked.truncated || matching.truncated }
  }

  const userData: UserDataProvider<Ctx> = {
    async findUserRecords(ctx, subject) {
      const found = await recordsOf(ctx, subject)
      // A partial list would leave records nobody is told about.
      if (found.truncated) throw new Error('admin-kit: too many waitlist entries for one account')
      return { owned: found.owned.map((entry) => entry.id), review: found.review }
    },
    async exportUser(ctx, subject) {
      const found = await recordsOf(ctx, subject)
      return {
        records: {
          entries: found.owned.map((entry) =>
            pickFields(entry, [
              'email',
              'source',
              'locale',
              'status',
              'position',
              'createdAt',
              'decidedAt',
              ...(referrals ? ['referralCode', 'referralCount'] : []),
              ...submitted,
            ]),
          ),
        },
        truncated: found.truncated,
        review: found.review,
      }
    },
    async purgeUser(ctx, subject) {
      const found = await recordsOf(ctx, subject)
      const ids = found.owned.map((entry) => entry.id)
      if (ids.length > 0) {
        if (referrals) {
          // Entries these referred keep their place and stop pointing at them.
          for (const id of ids) {
            await rows(ctx).updateWhere([{ field: 'referrerId', value: id }], { referrerId: null })
          }
        }
        await deleteUserRows(rows(ctx), [{ field: 'id', operator: 'in', value: ids }])
      }
      if (found.truncated) {
        throw new Error('admin-kit: too many waitlist entries for one account')
      }
    },
  }

  const definition = {
    id: 'waitlist' as const,
    api: { historyForUser, ...userData },
    models: buildModels(additionalFields, { referrals }),
    routes: Object.values(routes),
    triggers: {
      /** Links a new or newly verified user to the entry with the same email, and completes an approved one. */
      userSignedUp: (ctx: Ctx, user: HostUser) => service.userSignedUp(ctx, user),
    },
  } satisfies AddonDefinition<Ctx>

  return {
    ...definition,
    /** The routes by id, each with its own input and output types. */
    route: routes,
    /** The input schemas, for transports that validate before the route runs. */
    schemas,
    service,
  }
}

/** On an admin route `executeRoute` has already resolved the admin. */
function admin(user: HostUser | null): HostUser {
  return user as HostUser
}

export type WaitlistDefinition<F extends AdditionalFields = {}, Ctx = unknown> = ReturnType<
  typeof waitlistDefinition<F, Ctx>
>
