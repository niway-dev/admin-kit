import {
  type AdditionalFields,
  type BetterAuthCtx,
  type HostUser,
  additionalFieldsValidator,
  assertUntrustedInputCanFillRequired,
  assertNoReservedFields,
  assertValidActions,
  betterAuthHost,
  describeActions,
  describeFields,
  fromAuthContext,
  fromEndpoint,
  KitError,
  requireAdmin,
  betterAuthAdminCheck,
  toApiError,
  untrustedFieldsShape,
  untrustedInputFields,
  resolveMaxBatchSize,
  warnUnsafeRateLimitConfig,
  assertValidAccess,
} from '@admin-kit/core'
import { createAuthEndpoint } from 'better-auth/api'
import { mergeSchema } from 'better-auth/db'
import * as z from 'zod'
import {
  EARLY_ACCESS_BASE_FIELDS,
  EARLY_ACCESS_MODEL,
  EARLY_ACCESS_RESERVED_FIELDS,
  DEFAULT_RATE_LIMIT,
  EARLY_ACCESS_STATUSES,
  buildSchema,
  type EarlyAccessOptions,
} from './model'
import { MAX_LIMIT, createEarlyAccessService } from './service'

const MAX_NOTE = 2000

type AuthContextArg = Parameters<typeof fromAuthContext>[0]

/** Runs a signed-in user's endpoint body: 401 without a session, kit errors mapped to HTTP. */
const asUser = async <T>(
  endpoint: Parameters<typeof fromEndpoint>[0],
  work: (ctx: BetterAuthCtx, user: HostUser) => Promise<T>,
): Promise<T> => {
  try {
    const ctx = fromEndpoint(endpoint)
    const user = await betterAuthHost.getUser(ctx)
    if (!user) throw new KitError('UNAUTHORIZED', 'UNAUTHORIZED', 'Sign in to continue')
    return await work(ctx, user)
  } catch (error) {
    return toApiError(error)
  }
}

/**
 * Early access as a Better Auth server plugin: the `earlyAccess` model and the
 * endpoints under `/early-access/*`. Signed-in users ask for a named feature,
 * an admin decides, and the app checks the flag with `hasEarlyAccess`.
 *
 *   const earlyAccessPlugin = earlyAccess({ features: ['cloud-beta', 'alpha'] })
 *   // betterAuth({ plugins: [admin(), earlyAccessPlugin] })
 *   await earlyAccessPlugin.hasEarlyAccess(userId, 'alpha')   // 'beta' is a type error
 */
export const earlyAccess = <
  const Features extends readonly [string, ...string[]],
  const F extends AdditionalFields = {},
>(
  options: EarlyAccessOptions<Features, F>,
) => {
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

  if (options.access && options.isAdmin) {
    throw new Error('earlyAccess: pass either access or isAdmin, not both')
  }
  if (options.access) assertValidAccess(options.access)
  const isAdmin =
    options.access ?? options.isAdmin ?? (betterAuthAdminCheck(options.adminRoles) as never)
  const service = createEarlyAccessService<BetterAuthCtx>({
    host: betterAuthHost,
    email: options.email,
    features,
    autoApprove: options.autoApprove as never,
    requireVerifiedEmail: options.requireVerifiedEmail !== false,
    hooks: (options.hooks ?? {}) as never,
    actions: actions as never,
    fields: additionalFields,
  })

  // `hasEarlyAccess` needs the auth context (the database adapter), which
  // Better Auth builds when it initializes. The promise settles in `init`.
  let provideContext!: (context: AuthContextArg) => void
  const authContext = new Promise<AuthContextArg>((resolve) => {
    provideContext = resolve
  })

  const featureSchema = z.enum(features as [string, ...string[]])
  const fieldsShape = additionalFieldsValidator(additionalFields).shape
  const sortable = [
    ...EARLY_ACCESS_BASE_FIELDS.filter((name) => name !== 'requestKey'),
    ...Object.keys(additionalFields),
  ] as [string, ...string[]]
  const noteSchema = z.string().trim().min(1).max(MAX_NOTE).optional()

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

  /** Runs an admin endpoint body: 401/403 first, then the work, with kit errors mapped to HTTP. */
  const asAdmin = async <T>(
    endpoint: Parameters<typeof fromEndpoint>[0],
    work: (ctx: BetterAuthCtx, actor: HostUser) => Promise<T>,
  ): Promise<T> => {
    try {
      const ctx = fromEndpoint(endpoint)
      const actor = await requireAdmin(betterAuthHost, ctx, isAdmin)
      return await work(ctx, actor)
    } catch (error) {
      return toApiError(error)
    }
  }

  const decisionBody = z.object({ id: z.string().min(1) })
  const maxBatchSize = resolveMaxBatchSize(options.maxBatchSize, 'earlyAccess')
  const idsSchema = z.array(z.string().min(1)).min(1).max(maxBatchSize)
  const bulkBody = z.object({ ids: idsSchema })

  /** A single approve/reject/revoke: the entry must exist and be in a status the transition leaves. */
  const decideOne = async (
    ctx: BetterAuthCtx,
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
        `Entry is ${skipped.status}, so it cannot be ${transition}d`,
      )
    }
    const failure = result.hookFailures[0]
    return { entry: result.updated[0], ...(failure ? { hookError: failure.error } : {}) }
  }

  // A signed-in user's request may not set a reference field: the kit cannot
  // check that the user may point the entry at that record. `grant` (admin) can.
  const requestBody = z.object({
    feature: featureSchema,
    note: noteSchema,
    ...untrustedFieldsShape(additionalFields),
  })
  const userFields = untrustedInputFields(additionalFields)

  const grantBody = z
    .object({
      feature: featureSchema,
      userId: z.string().min(1).optional(),
      email: z.string().trim().toLowerCase().pipe(z.email().max(254)).optional(),
      note: noteSchema,
      ...fieldsShape,
    })
    .refine((body) => (body.userId === undefined) !== (body.email === undefined), {
      message: 'Send exactly one of userId or email',
    })

  const rate = options.rateLimit === false ? null : options.rateLimit
  const requestLimit = { ...DEFAULT_RATE_LIMIT.request, ...rate?.request }
  const statusLimit = { ...DEFAULT_RATE_LIMIT.status, ...rate?.status }

  return {
    id: 'early-access' as const,
    /** The configured feature names, in order. */
    features: options.features,
    schema: mergeSchema(
      buildSchema(additionalFields),
      options.schema as Parameters<typeof mergeSchema>[1],
    ),

    rateLimit:
      options.rateLimit === false
        ? []
        : [
            { pathMatcher: (path: string) => path === '/early-access/request', ...requestLimit },
            { pathMatcher: (path: string) => path === '/early-access/status', ...statusLimit },
          ],

    init(context: AuthContextArg) {
      provideContext(context)
      warnUnsafeRateLimitConfig(context)
    },

    /**
     * The server-side flag: does `userId` have approved access to `feature`?
     * It reads the database on every call, so approve, revoke and grant show
     * up immediately. Resolves once Better Auth has initialized; an unknown
     * feature name rejects.
     */
    async hasEarlyAccess(userId: string, feature: Features[number]): Promise<boolean> {
      return service.has(fromAuthContext(await authContext, null), userId, feature)
    },

    endpoints: {
      earlyAccessRequest: createAuthEndpoint(
        '/early-access/request',
        { method: 'POST', body: requestBody },
        (c) =>
          asUser(c, async (ctx, user) => {
            const { feature, note, ...rest } = c.body as Record<string, unknown> & {
              feature: string
              note?: string
            }
            return c.json(
              await service.request(ctx, user, {
                feature,
                note,
                fields: extraFields(rest, userFields),
              }),
            )
          }),
      ),

      earlyAccessStatus: createAuthEndpoint(
        '/early-access/status',
        { method: 'GET', query: z.object({ feature: featureSchema }) },
        (c) =>
          asUser(c, async (ctx, user) => c.json(await service.status(ctx, user, c.query.feature))),
      ),

      earlyAccessConfig: createAuthEndpoint('/early-access/config', { method: 'GET' }, (c) =>
        asAdmin(c, async () =>
          c.json({
            model: EARLY_ACCESS_MODEL,
            features: [...features],
            statuses: [...EARLY_ACCESS_STATUSES],
            fields: describeFields(additionalFields),
            actions: describeActions(actions as never),
            maxBatchSize,
          }),
        ),
      ),

      earlyAccessList: createAuthEndpoint(
        '/early-access/list',
        {
          method: 'GET',
          query: z.object({
            status: z.enum(EARLY_ACCESS_STATUSES).optional(),
            feature: featureSchema.optional(),
            userId: z.string().min(1).optional(),
            hookStatus: z.enum(['ok', 'failed']).optional(),
            sortBy: z.enum(sortable).optional(),
            sortDirection: z.enum(['asc', 'desc']).optional(),
            limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
            offset: z.coerce.number().int().min(0).optional(),
          }),
        },
        (c) => asAdmin(c, async (ctx) => c.json(await service.list(ctx, c.query))),
      ),

      earlyAccessStats: createAuthEndpoint('/early-access/stats', { method: 'GET' }, (c) =>
        asAdmin(c, async (ctx) => c.json(await service.stats(ctx))),
      ),

      earlyAccessApprove: createAuthEndpoint(
        '/early-access/approve',
        { method: 'POST', body: decisionBody },
        (c) =>
          asAdmin(c, async (ctx, actor) =>
            c.json(await decideOne(ctx, 'approve', c.body.id, actor)),
          ),
      ),

      earlyAccessReject: createAuthEndpoint(
        '/early-access/reject',
        { method: 'POST', body: decisionBody },
        (c) =>
          asAdmin(c, async (ctx, actor) =>
            c.json(await decideOne(ctx, 'reject', c.body.id, actor)),
          ),
      ),

      earlyAccessRevoke: createAuthEndpoint(
        '/early-access/revoke',
        { method: 'POST', body: decisionBody },
        (c) =>
          asAdmin(c, async (ctx, actor) =>
            c.json(await decideOne(ctx, 'revoke', c.body.id, actor)),
          ),
      ),

      earlyAccessGrant: createAuthEndpoint(
        '/early-access/grant',
        { method: 'POST', body: grantBody },
        (c) =>
          asAdmin(c, async (ctx, actor) => {
            const { feature, userId, email, note, ...rest } = c.body as Record<string, unknown> & {
              feature: string
              userId?: string
              email?: string
              note?: string
            }
            return c.json(
              await service.grant(
                ctx,
                { feature, userId, email, note, fields: extraFields(rest) },
                actor,
              ),
            )
          }),
      ),

      earlyAccessBulkApprove: createAuthEndpoint(
        '/early-access/bulk-approve',
        { method: 'POST', body: bulkBody },
        (c) =>
          asAdmin(c, async (ctx, actor) =>
            c.json(await service.decide(ctx, 'approve', c.body.ids, actor)),
          ),
      ),

      earlyAccessBulkReject: createAuthEndpoint(
        '/early-access/bulk-reject',
        { method: 'POST', body: bulkBody },
        (c) =>
          asAdmin(c, async (ctx, actor) =>
            c.json(await service.decide(ctx, 'reject', c.body.ids, actor)),
          ),
      ),

      earlyAccessBulkRevoke: createAuthEndpoint(
        '/early-access/bulk-revoke',
        { method: 'POST', body: bulkBody },
        (c) =>
          asAdmin(c, async (ctx, actor) =>
            c.json(await service.decide(ctx, 'revoke', c.body.ids, actor)),
          ),
      ),

      earlyAccessRunAction: createAuthEndpoint(
        '/early-access/run-action',
        {
          method: 'POST',
          body: z.object({ actionId: z.string().min(1), ids: idsSchema }),
        },
        (c) =>
          asAdmin(c, async (ctx) =>
            c.json(await service.runAction(ctx, c.body.actionId, c.body.ids)),
          ),
      ),

      // Runs each entry's failed latest hook again; never moves the status.
      earlyAccessRetryHook: createAuthEndpoint(
        '/early-access/retry-hook',
        { method: 'POST', body: bulkBody },
        (c) =>
          asAdmin(c, async (ctx, actor) =>
            c.json(await service.retryHooks(ctx, c.body.ids, actor)),
          ),
      ),
    },
  }
}

export type EarlyAccessPlugin = ReturnType<typeof earlyAccess>

/** The feature names a plugin was configured with, as a union: `FeatureOf<typeof plugin>`. */
export type FeatureOf<P extends { features: readonly string[] }> = P['features'][number]
