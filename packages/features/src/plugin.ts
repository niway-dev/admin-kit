import {
  type BetterAuthCtx,
  type HostUser,
  betterAuthHost,
  fromAuthContext,
  fromEndpoint,
  KitError,
  requireAdmin,
  betterAuthAdminCheck,
  toApiError,
  warnUnsafeRateLimitConfig,
  assertValidAccess,
} from '@admin-kit/core'
import { createAuthEndpoint } from 'better-auth/api'
import { mergeSchema } from 'better-auth/db'
import * as z from 'zod'
import {
  FEATURE_KEY_PATTERN,
  FEATURE_MODES,
  FEATURE_STATE_MODEL,
  FEATURE_GRANT_MODEL,
  FEATURES_CONTRACT_VERSION,
  MAX_KEY_LENGTH,
  MAX_REGISTRY_SIZE,
  buildSchema,
  type FeatureRegistry,
  type FeaturesOptions,
} from './model'
import { MAX_LIMIT, createFeaturesService, type ExternalGrants } from './service'

type AuthContextArg = Parameters<typeof fromAuthContext>[0]

/** The early-access add-on's Better Auth plugin id and schema key (read-through, spec D5). */
const EARLY_ACCESS_PLUGIN_ID = 'early-access'
const EARLY_ACCESS_MODEL = 'earlyAccess'

/** Runs an endpoint body for a caller who may be signed out. */
const asCaller = async <T>(
  endpoint: Parameters<typeof fromEndpoint>[0],
  work: (ctx: BetterAuthCtx, user: HostUser | null) => Promise<T>,
): Promise<T> => {
  try {
    const ctx = fromEndpoint(endpoint)
    return await work(ctx, await betterAuthHost.getUser(ctx))
  } catch (error) {
    return toApiError(error)
  }
}

/** Runs a signed-in user's endpoint body: 401 without a session, kit errors mapped to HTTP. */
const asUser = <T>(
  endpoint: Parameters<typeof fromEndpoint>[0],
  work: (ctx: BetterAuthCtx, user: HostUser) => Promise<T>,
): Promise<T> =>
  asCaller(endpoint, async (ctx, user) => {
    if (!user) throw new KitError('UNAUTHORIZED', 'UNAUTHORIZED', 'Sign in to continue')
    return work(ctx, user)
  })

function validateRegistry(registry: FeatureRegistry) {
  const keys = Object.keys(registry)
  if (keys.length === 0) throw new Error('registry must declare at least one feature')
  if (keys.length > MAX_REGISTRY_SIZE) {
    throw new Error(`registry must declare at most ${MAX_REGISTRY_SIZE} features`)
  }
  for (const key of keys) {
    if (key.length > MAX_KEY_LENGTH || !FEATURE_KEY_PATTERN.test(key)) {
      throw new Error(
        `feature key "${key}" must match ${FEATURE_KEY_PATTERN} and be at most ${MAX_KEY_LENGTH} characters`,
      )
    }
    if (typeof registry[key]?.default !== 'boolean') {
      throw new Error(`feature "${key}" needs a boolean default`)
    }
  }
}

/**
 * Typed feature flags as a Better Auth server plugin. The host declares the
 * registry in code; the backend stores only state per known key (a mode, grants
 * and opt-ins) and answers each client with a map of key to boolean.
 *
 *   const featuresPlugin = features({
 *     registry: { 'new-editor': { default: false, labs: true }, 'bypass-login': { default: true } },
 *   })
 *   // betterAuth({ plugins: [admin(), featuresPlugin] })
 *   await featuresPlugin.isEnabled(userId, 'new-editor')   // 'editor' is a type error
 */
export const features = <const R extends FeatureRegistry>(options: FeaturesOptions<R>) => {
  const registry = options.registry as FeatureRegistry
  validateRegistry(registry)
  const keys = Object.keys(registry)

  if (options.access && options.isAdmin) {
    throw new Error('features: pass either access or isAdmin, not both')
  }
  if (options.access) assertValidAccess(options.access)
  const isAdmin =
    options.access ?? options.isAdmin ?? (betterAuthAdminCheck(options.adminRoles) as never)

  // Both are filled in `init`, when Better Auth hands over its context.
  let provideContext!: (context: AuthContextArg) => void
  const authContext = new Promise<AuthContextArg>((resolve) => {
    provideContext = resolve
  })
  let earlyAccessGrants: ExternalGrants<BetterAuthCtx> | null = null

  const service = createFeaturesService<BetterAuthCtx>({
    host: betterAuthHost,
    email: options.email,
    registry,
    hooks: options.hooks ?? {},
    externalGrants: () => earlyAccessGrants,
  })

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

  const keySchema = z.string().min(1).max(MAX_KEY_LENGTH)
  const rate = options.rateLimit === false ? null : (options.rateLimit ?? {})
  const userPaths = ['/features/me', '/features/labs', '/features/opt-in']

  const grantBody = z
    .object({
      key: keySchema,
      userId: z.string().min(1).optional(),
      email: z.string().trim().toLowerCase().pipe(z.email().max(254)).optional(),
    })
    .refine((body) => (body.userId === undefined) !== (body.email === undefined), {
      message: 'Send exactly one of userId or email',
    })

  return {
    id: 'features' as const,
    /** The registry as declared, for `FeatureKeyOf`. */
    registry: options.registry,
    schema: mergeSchema(buildSchema(), options.schema as Parameters<typeof mergeSchema>[1]),

    rateLimit: rate
      ? [
          {
            pathMatcher: (path: string) => userPaths.includes(path),
            window: rate.window ?? 60,
            max: rate.max ?? 60,
          },
        ]
      : [],

    init(context: AuthContextArg) {
      provideContext(context)
      warnUnsafeRateLimitConfig(context)
      // Read-through (spec D5): when the early-access add-on is installed, an
      // approved entry for a key both declare counts as a grant. Found here by
      // plugin id, so features never imports early access at runtime.
      const plugin = (context.options.plugins ?? []).find(
        (candidate) => candidate.id === EARLY_ACCESS_PLUGIN_ID,
      ) as { features?: readonly string[] } | undefined
      const shared = keys.filter((key) => plugin?.features?.includes(key))
      earlyAccessGrants =
        shared.length === 0
          ? null
          : async (ctx, userId, wanted) => {
              const overlap = shared.filter((key) => wanted.includes(key))
              if (overlap.length === 0) return new Set()
              const rows = await betterAuthHost
                .store<{ feature: string }>(ctx, EARLY_ACCESS_MODEL)
                .findMany({
                  where: [
                    { field: 'userId', value: userId },
                    { field: 'feature', operator: 'in', value: overlap },
                    { field: 'status', value: 'approved' },
                  ],
                  limit: overlap.length,
                })
              return new Set(rows.map((row) => row.feature))
            }
    },

    /**
     * The server-side flag for one person (`null` for a signed-out caller). It
     * reads the database on every call, so a change shows up immediately.
     * Resolves once Better Auth has initialized; an unknown key rejects.
     */
    async isEnabled(userId: string | null, key: Extract<keyof R, string>): Promise<boolean> {
      return service.isEnabled(fromAuthContext(await authContext, null), userId, key)
    },

    /** Every flag for one person as a map of key to boolean. */
    async evaluate(userId: string | null): Promise<Record<Extract<keyof R, string>, boolean>> {
      return (await service.evaluate(fromAuthContext(await authContext, null), userId)) as Record<
        Extract<keyof R, string>,
        boolean
      >
    },

    endpoints: {
      featuresMe: createAuthEndpoint('/features/me', { method: 'GET' }, (c) =>
        asCaller(c, async (ctx, user) =>
          c.json({
            flags: await service.evaluate(ctx, user?.id ?? null),
            version: FEATURES_CONTRACT_VERSION,
          }),
        ),
      ),

      featuresLabs: createAuthEndpoint('/features/labs', { method: 'GET' }, (c) =>
        asUser(c, async (ctx, user) =>
          c.json({ labs: await service.labs(ctx, user.id), version: FEATURES_CONTRACT_VERSION }),
        ),
      ),

      featuresOptIn: createAuthEndpoint(
        '/features/opt-in',
        { method: 'POST', body: z.object({ key: keySchema, enabled: z.boolean() }) },
        (c) => asUser(c, async (ctx, user) => c.json(await service.optIn(ctx, user, c.body))),
      ),

      featuresConfig: createAuthEndpoint('/features/config', { method: 'GET' }, (c) =>
        asAdmin(c, async () =>
          c.json({
            models: { state: FEATURE_STATE_MODEL, grant: FEATURE_GRANT_MODEL },
            features: keys.map((key) => ({
              key,
              default: registry[key]!.default,
              labs: registry[key]!.labs === true,
            })),
            modes: [...FEATURE_MODES],
          }),
        ),
      ),

      featuresList: createAuthEndpoint('/features/list', { method: 'GET' }, (c) =>
        asAdmin(c, async (ctx) => c.json(await service.list(ctx))),
      ),

      featuresStats: createAuthEndpoint('/features/stats', { method: 'GET' }, (c) =>
        asAdmin(c, async (ctx) => c.json(await service.stats(ctx))),
      ),

      featuresSetState: createAuthEndpoint(
        '/features/set-state',
        {
          method: 'POST',
          body: z.object({
            key: keySchema,
            mode: z.enum(FEATURE_MODES),
            optInAllowed: z.boolean(),
          }),
        },
        (c) => asAdmin(c, async (ctx, actor) => c.json(await service.setState(ctx, c.body, actor))),
      ),

      featuresGrant: createAuthEndpoint(
        '/features/grant',
        { method: 'POST', body: grantBody },
        (c) => asAdmin(c, async (ctx, actor) => c.json(await service.grant(ctx, c.body, actor))),
      ),

      featuresRevoke: createAuthEndpoint(
        '/features/revoke',
        { method: 'POST', body: z.object({ key: keySchema, userId: z.string().min(1) }) },
        (c) => asAdmin(c, async (ctx, actor) => c.json(await service.revoke(ctx, c.body, actor))),
      ),

      featuresGrants: createAuthEndpoint(
        '/features/grants',
        {
          method: 'GET',
          query: z.object({
            key: keySchema,
            limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
            offset: z.coerce.number().int().min(0).optional(),
          }),
        },
        (c) => asAdmin(c, async (ctx) => c.json(await service.grantsOf(ctx, c.query.key, c.query))),
      ),
    },
  }
}

export type FeaturesPlugin = ReturnType<typeof features>

/** The flag keys a plugin was configured with, as a union: `FeatureKeyOf<typeof plugin>`. */
export type FeatureKeyOf<P extends { registry: FeatureRegistry }> = Extract<
  keyof P['registry'],
  string
>
