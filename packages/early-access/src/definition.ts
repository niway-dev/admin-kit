import {
  type AdditionalFields,
  type AddonDefinition,
  type HostAdapter,
  type HostUser,
  type RouteDefinition,
  additionalFieldsValidator,
  assertNoReservedFields,
  assertUntrustedInputCanFillRequired,
  assertValidActions,
  describeActions,
  describeFields,
  describeOperations,
  permittedActions,
  KitError,
  type UserHistoryReader,
  resolveMaxBatchSize,
  untrustedFieldsShape,
  untrustedInputFields,
  type UserDataProvider,
  deleteUserRows,
  pickFields,
  readUserRows,
} from '@admin-kit/core'
import * as z from 'zod'
import {
  DEFAULT_RATE_LIMIT,
  EARLY_ACCESS_BASE_FIELDS,
  EARLY_ACCESS_MODEL,
  EARLY_ACCESS_RESERVED_FIELDS,
  EARLY_ACCESS_STATUSES,
  buildModels,
  type EarlyAccessCoreOptions,
  type EarlyAccessEntryBase,
} from './model'
import { MAX_LIMIT, createEarlyAccessService } from './service'

const MAX_NOTE = 2000

/** @experimental */
export type EarlyAccessDefinitionOptions<
  Features extends readonly [string, ...string[]],
  F extends AdditionalFields,
  Ctx,
> = EarlyAccessCoreOptions<Features, F> & {
  /** Where entries live, who is calling, the server secret and the logger. */
  host: HostAdapter<Ctx>
}

/** What a sibling add-on (features) reads through `wire`. @experimental */
export type EarlyAccessApi<Ctx> = {
  /** The configured feature names, in order. */
  features: readonly string[]
  /** Which of `wanted` the user has approved access to. */
  approvedFeatures(ctx: Ctx, userId: string, wanted: readonly string[]): Promise<Set<string>>
  /** The person's entries as history events, for a sibling such as People. */
  historyForUser: UserHistoryReader<Ctx>
}

/**
 * Early access as a host-neutral add-on: its model, its routes (the same
 * operations the Better Auth plugin serves under `/early-access/*`) and an
 * `api` that the features add-on reads through. `earlyAccess()` is the Better
 * Auth adapter.
 *
 * @experimental
 */
export function earlyAccessDefinition<
  const Features extends readonly [string, ...string[]],
  const F extends AdditionalFields = {},
  Ctx = unknown,
>(options: EarlyAccessDefinitionOptions<Features, F, Ctx>) {
  const features = options.features as readonly string[]
  if (features.length === 0 || features.some((name) => name.trim() === '' || name.length > 100)) {
    throw new Error('features must be a non-empty list of names up to 100 characters')
  }
  if (new Set(features).size !== features.length) {
    throw new Error('features must not repeat a name')
  }

  const additionalFields = (options.additionalFields ?? {}) as AdditionalFields
  const actions = options.actions ?? []
  assertNoReservedFields(additionalFields, EARLY_ACCESS_RESERVED_FIELDS)
  assertUntrustedInputCanFillRequired(additionalFields, '/early-access/request')
  assertValidActions(actions as never)

  const { host } = options
  const service = createEarlyAccessService<Ctx>({
    host,
    email: options.email,
    features,
    autoApprove: options.autoApprove as never,
    requireVerifiedEmail: options.requireVerifiedEmail !== false,
    hooks: (options.hooks ?? {}) as never,
    actions: actions as never,
    fields: additionalFields,
  })

  const featureSchema = z.enum(features as [string, ...string[]])
  const fieldsShape = additionalFieldsValidator(additionalFields).shape
  const sortable = [
    ...EARLY_ACCESS_BASE_FIELDS.filter((name) => name !== 'requestKey'),
    ...Object.keys(additionalFields),
  ] as [string, ...string[]]
  const noteSchema = z.string().trim().min(1).max(MAX_NOTE).optional()
  const maxBatchSize = resolveMaxBatchSize(options.maxBatchSize, 'earlyAccess')
  const idsSchema = z.array(z.string().min(1)).min(1).max(maxBatchSize)

  const schemas = {
    // A signed-in user's request may not set a reference field: the kit cannot
    // check that the user may point the entry at that record. `grant` (admin) can.
    request: z.object({
      feature: featureSchema,
      note: noteSchema,
      ...untrustedFieldsShape(additionalFields),
    }),
    status: z.object({ feature: featureSchema }),
    list: z.object({
      status: z.enum(EARLY_ACCESS_STATUSES).optional(),
      feature: featureSchema.optional(),
      userId: z.string().min(1).optional(),
      hookStatus: z.enum(['ok', 'failed']).optional(),
      sortBy: z.enum(sortable).optional(),
      sortDirection: z.enum(['asc', 'desc']).optional(),
      limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
      offset: z.coerce.number().int().min(0).optional(),
    }),
    decision: z.object({ id: z.string().min(1) }),
    bulk: z.object({ ids: idsSchema }),
    grant: z
      .object({
        feature: featureSchema,
        userId: z.string().min(1).optional(),
        email: z.string().trim().toLowerCase().pipe(z.email().max(254)).optional(),
        note: noteSchema,
        ...fieldsShape,
      })
      .refine((body) => (body.userId === undefined) !== (body.email === undefined), {
        message: 'Send exactly one of userId or email',
      }),
    bulkGrant: z.object({
      feature: featureSchema,
      userIds: idsSchema,
      note: noteSchema,
      ...fieldsShape,
    }),
    runAction: z.object({ actionId: z.string().min(1), ids: idsSchema }),
  }
  const userFields = untrustedInputFields(additionalFields)

  /** Splits a request body into its fixed part and the validated `additionalFields` values. */
  const extraFields = (
    body: Record<string, unknown>,
    allowed: AdditionalFields = additionalFields,
  ) =>
    Object.fromEntries(
      Object.keys(allowed)
        .filter((name) => body[name] !== undefined)
        .map((name) => [name, body[name]]),
    )

  const pastTense = { approve: 'approved', reject: 'rejected', revoke: 'revoked' } as const

  /** A single approve/reject/revoke: the entry must exist and be in a status the transition leaves. */
  const decideOne = async (
    ctx: Ctx,
    transition: 'approve' | 'reject' | 'revoke',
    id: string,
    actor: HostUser,
  ) => {
    const result = await service.decide(ctx, transition, [id], actor)
    if (result.notFound.length > 0) {
      throw new KitError('NOT_FOUND', 'ENTRY_NOT_FOUND', 'Entry not found')
    }
    const skipped = result.skipped[0]
    if (skipped) {
      throw new KitError(
        'CONFLICT',
        'ENTRY_WRONG_STATUS',
        `Entry is ${skipped.status}, so it cannot be ${pastTense[transition]}`,
      )
    }
    const failure = result.hookFailures[0]
    return { entry: result.updated[0], ...(failure ? { hookError: failure.error } : {}) }
  }

  const rate = options.rateLimit === false ? null : options.rateLimit
  const limits =
    options.rateLimit === false
      ? null
      : {
          request: { key: 'early-access-request', ...DEFAULT_RATE_LIMIT.request, ...rate?.request },
          status: { key: 'early-access-status', ...DEFAULT_RATE_LIMIT.status, ...rate?.status },
        }

  const route = <Input, Output>(definition: RouteDefinition<Ctx, Input, Output>) => definition
  type Body = Record<string, unknown>

  const routes = {
    earlyAccessRequest: route({
      id: 'earlyAccessRequest',
      method: 'POST',
      path: '/early-access/request',
      auth: 'user',
      input: schemas.request,
      rateLimit: limits?.request ?? null,
      handler: ({ ctx, input, user }) => {
        const { feature, note, ...rest } = input as Body & { feature: string; note?: string }
        return service.request(ctx, signedIn(user), {
          feature,
          note,
          fields: extraFields(rest, userFields),
        })
      },
    }),

    earlyAccessStatus: route({
      id: 'earlyAccessStatus',
      method: 'GET',
      path: '/early-access/status',
      auth: 'user',
      input: schemas.status,
      rateLimit: limits?.status ?? null,
      handler: ({ ctx, input, user }) => service.status(ctx, signedIn(user), input.feature),
    }),

    earlyAccessConfig: route({
      id: 'earlyAccessConfig',
      method: 'GET',
      path: '/early-access/config',
      auth: 'admin',
      operation: 'early-access.read',
      handler: async ({ can }) => ({
        model: EARLY_ACCESS_MODEL,
        features: [...features],
        statuses: [...EARLY_ACCESS_STATUSES],
        fields: describeFields(additionalFields),
        actions: describeActions(permittedActions('early-access', actions, can)),
        maxBatchSize,
        hasBulkGrant: true,
        ...describeOperations('early-access', can),
      }),
    }),

    earlyAccessList: route({
      id: 'earlyAccessList',
      method: 'GET',
      path: '/early-access/list',
      auth: 'admin',
      operation: 'early-access.read',
      input: schemas.list,
      handler: ({ ctx, input }) => service.list(ctx, input),
    }),

    earlyAccessStats: route({
      id: 'earlyAccessStats',
      method: 'GET',
      path: '/early-access/stats',
      auth: 'admin',
      operation: 'early-access.read',
      handler: ({ ctx }) => service.stats(ctx),
    }),

    earlyAccessApprove: route({
      id: 'earlyAccessApprove',
      method: 'POST',
      path: '/early-access/approve',
      auth: 'admin',
      operation: 'early-access.decide',
      input: schemas.decision,
      handler: ({ ctx, input, user }) => decideOne(ctx, 'approve', input.id, signedIn(user)),
    }),

    earlyAccessReject: route({
      id: 'earlyAccessReject',
      method: 'POST',
      path: '/early-access/reject',
      auth: 'admin',
      operation: 'early-access.decide',
      input: schemas.decision,
      handler: ({ ctx, input, user }) => decideOne(ctx, 'reject', input.id, signedIn(user)),
    }),

    earlyAccessRevoke: route({
      id: 'earlyAccessRevoke',
      method: 'POST',
      path: '/early-access/revoke',
      auth: 'admin',
      operation: 'early-access.revoke',
      input: schemas.decision,
      handler: ({ ctx, input, user }) => decideOne(ctx, 'revoke', input.id, signedIn(user)),
    }),

    earlyAccessGrant: route({
      id: 'earlyAccessGrant',
      method: 'POST',
      path: '/early-access/grant',
      auth: 'admin',
      operation: 'early-access.grant',
      input: schemas.grant,
      handler: ({ ctx, input, user }) => {
        const { feature, userId, email, note, ...rest } = input as Body & {
          feature: string
          userId?: string
          email?: string
          note?: string
        }
        return service.grant(
          ctx,
          { feature, userId, email, note, fields: extraFields(rest) },
          signedIn(user),
        )
      },
    }),

    earlyAccessBulkGrant: route({
      id: 'earlyAccessBulkGrant',
      method: 'POST',
      path: '/early-access/bulk-grant',
      auth: 'admin',
      operation: 'early-access.grant',
      input: schemas.bulkGrant,
      handler: ({ ctx, input, user }) => {
        const { feature, userIds, note, ...rest } = input as Body & {
          feature: string
          userIds: string[]
          note?: string
        }
        return service.grantMany(
          ctx,
          { feature, userIds, note, fields: extraFields(rest) },
          signedIn(user),
        )
      },
    }),

    earlyAccessBulkApprove: route({
      id: 'earlyAccessBulkApprove',
      method: 'POST',
      path: '/early-access/bulk-approve',
      auth: 'admin',
      operation: 'early-access.decide',
      input: schemas.bulk,
      handler: ({ ctx, input, user }) => service.decide(ctx, 'approve', input.ids, signedIn(user)),
    }),

    earlyAccessBulkReject: route({
      id: 'earlyAccessBulkReject',
      method: 'POST',
      path: '/early-access/bulk-reject',
      auth: 'admin',
      operation: 'early-access.decide',
      input: schemas.bulk,
      handler: ({ ctx, input, user }) => service.decide(ctx, 'reject', input.ids, signedIn(user)),
    }),

    earlyAccessBulkRevoke: route({
      id: 'earlyAccessBulkRevoke',
      method: 'POST',
      path: '/early-access/bulk-revoke',
      auth: 'admin',
      operation: 'early-access.revoke',
      input: schemas.bulk,
      handler: ({ ctx, input, user }) => service.decide(ctx, 'revoke', input.ids, signedIn(user)),
    }),

    earlyAccessRunAction: route({
      id: 'earlyAccessRunAction',
      method: 'POST',
      path: '/early-access/run-action',
      auth: 'admin',
      operation: ({ actionId }) => `early-access.action.${actionId}`,
      input: schemas.runAction,
      handler: ({ ctx, input }) => service.runAction(ctx, input.actionId, input.ids),
    }),

    // Runs each entry's failed latest hook again; never moves the status.
    earlyAccessRetryHook: route({
      id: 'earlyAccessRetryHook',
      method: 'POST',
      path: '/early-access/retry-hook',
      auth: 'admin',
      operation: 'early-access.retry',
      input: schemas.bulk,
      handler: ({ ctx, input, user }) => service.retryHooks(ctx, input.ids, signedIn(user)),
    }),
  }

  const api: EarlyAccessApi<Ctx> = {
    features,
    async approvedFeatures(ctx, userId, wanted) {
      const overlap = features.filter((name) => wanted.includes(name))
      if (overlap.length === 0) return new Set()
      const rows = await host.store<{ feature: string }>(ctx, EARLY_ACCESS_MODEL).findMany({
        where: [
          { field: 'userId', value: userId },
          { field: 'feature', operator: 'in', value: overlap },
          { field: 'status', value: 'approved' },
        ],
        limit: overlap.length,
      })
      return new Set(rows.map((row) => row.feature))
    },
    async historyForUser(ctx, { userId }) {
      const rows = await host.store<EarlyAccessEntryBase>(ctx, EARLY_ACCESS_MODEL).findMany({
        where: [{ field: 'userId', value: userId }],
        sortBy: { field: 'createdAt', direction: 'desc' },
        limit: MAX_LIMIT,
      })
      return rows.flatMap((row) => {
        const about = (event: string, occurredAt: Date) => ({
          id: `${row.id}:${event}`,
          event,
          occurredAt,
          subject: row.feature,
        })
        // A request and a direct grant both create the entry, so only that is claimed.
        const added = about('added', row.createdAt)
        return row.decidedAt && row.status !== 'pending'
          ? [added, about(row.status, row.decidedAt)]
          : [added]
      })
    },
  }

  // Server-only and reference fields are the host's own records about a request.
  const submitted = Object.keys(userFields)
  const entries = (ctx: Ctx) => host.store<EarlyAccessEntryBase>(ctx, EARLY_ACCESS_MODEL)

  const userData: UserDataProvider<Ctx> = {
    async exportUser(ctx, { userId }) {
      const found = await readUserRows(entries(ctx), [{ field: 'userId', value: userId }])
      return {
        records: {
          requests: found.rows.map((row) =>
            // Never `note`: a grant writes an admin's text there, and the row
            // does not say who wrote it.
            pickFields(row, ['feature', 'status', 'createdAt', 'decidedAt', ...submitted]),
          ),
        },
        truncated: found.truncated,
      }
    },
    purgeUser: (ctx, { userId }) =>
      deleteUserRows(entries(ctx), [{ field: 'userId', value: userId }]),
  }

  const definition = {
    id: 'early-access' as const,
    models: buildModels(additionalFields),
    routes: Object.values(routes),
    api: { ...api, ...userData },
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

/** On `user` and `admin` routes `executeRoute` has already resolved the caller. */
function signedIn(user: HostUser | null): HostUser {
  return user as HostUser
}

export type EarlyAccessDefinition<
  Features extends readonly [string, ...string[]] = [string, ...string[]],
  F extends AdditionalFields = {},
  Ctx = unknown,
> = ReturnType<typeof earlyAccessDefinition<Features, F, Ctx>>
