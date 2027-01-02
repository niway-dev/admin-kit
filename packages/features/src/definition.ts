import {
  type AddonDefinition,
  type HostAdapter,
  type HostUser,
  type RouteDefinition,
  type UserHistoryReader,
  describeOperations,
  type UserDataProvider,
  deleteUserRows,
  pickFields,
  readUserRows,
} from '@admin-kit/core'
import * as z from 'zod'
import {
  FEATURE_KEY_PATTERN,
  FEATURE_MODES,
  FEATURE_STATE_MODEL,
  FEATURE_GRANT_MODEL,
  FEATURES_CONTRACT_VERSION,
  MAX_KEY_LENGTH,
  MAX_REGISTRY_SIZE,
  MIN_PEOPLE_QUERY,
  buildModels,
  type FeatureGrantRow,
  type FeatureRegistry,
  type FeaturesCoreOptions,
} from './model'
import { MAX_LIMIT, canSearchPeople, createFeaturesService, type ExternalGrants } from './service'

/** The early-access add-on's id: its approved entries count as grants (read-through, spec D5). */
const EARLY_ACCESS_ADDON_ID = 'early-access'

/**
 * What features reads from an installed early-access add-on. Described here,
 * not imported, so features never depends on early access.
 */
type EarlyAccessReadThrough<Ctx> = {
  features: readonly string[]
  approvedFeatures(ctx: Ctx, userId: string, wanted: readonly string[]): Promise<Set<string>>
}

function isReadThrough<Ctx>(api: unknown): api is EarlyAccessReadThrough<Ctx> {
  const candidate = api as Partial<EarlyAccessReadThrough<Ctx>> | undefined
  return Array.isArray(candidate?.features) && typeof candidate?.approvedFeatures === 'function'
}

/** @experimental */
export type FeaturesDefinitionOptions<R extends FeatureRegistry, Ctx> = FeaturesCoreOptions<R> & {
  /** Where state and grants live, who is calling, and the logger. */
  host: HostAdapter<Ctx>
}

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
 * Feature flags as a host-neutral add-on: its two models, its routes (the same
 * operations the Better Auth plugin serves under `/features/*`), and `wire`,
 * which turns on the early-access read-through when that add-on is installed
 * next to it. `features()` is the Better Auth adapter.
 *
 * @experimental
 */
export function featuresDefinition<const R extends FeatureRegistry, Ctx = unknown>(
  options: FeaturesDefinitionOptions<R, Ctx>,
) {
  const registry = options.registry as FeatureRegistry
  validateRegistry(registry)
  const keys = Object.keys(registry)

  // Set by `wire`, before any request runs.
  let earlyAccessGrants: ExternalGrants<Ctx> | null = null

  const service = createFeaturesService<Ctx>({
    host: options.host,
    email: options.email,
    registry,
    hooks: options.hooks ?? {},
    externalGrants: () => earlyAccessGrants,
  })

  const keySchema = z.string().min(1).max(MAX_KEY_LENGTH)
  const schemas = {
    optIn: z.object({ key: keySchema, enabled: z.boolean() }),
    setState: z.object({ key: keySchema, mode: z.enum(FEATURE_MODES), optInAllowed: z.boolean() }),
    grant: z
      .object({
        key: keySchema,
        userId: z.string().min(1).optional(),
        email: z.string().trim().toLowerCase().pipe(z.email().max(254)).optional(),
      })
      .refine((body) => (body.userId === undefined) !== (body.email === undefined), {
        message: 'Send exactly one of userId or email',
      }),
    revoke: z.object({ key: keySchema, userId: z.string().min(1) }),
    grants: z.object({
      key: keySchema,
      limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
      offset: z.coerce.number().int().min(0).optional(),
    }),
    people: z.object({ q: z.string().trim().min(MIN_PEOPLE_QUERY).max(100) }),
  }

  const rate = options.rateLimit === false ? null : (options.rateLimit ?? {})
  /** The user routes' limit, keyed per route like Better Auth's limiter does per path. */
  const userLimit = (key: string) =>
    rate ? { key, window: rate.window ?? 60, max: rate.max ?? 60 } : null

  const route = <Input, Output>(definition: RouteDefinition<Ctx, Input, Output>) => definition

  const routes = {
    featuresMe: route({
      id: 'featuresMe',
      method: 'GET',
      path: '/features/me',
      auth: 'optional-user',
      rateLimit: userLimit('features-me'),
      handler: async ({ ctx, user }) => ({
        flags: await service.evaluate(ctx, user?.id ?? null),
        version: FEATURES_CONTRACT_VERSION,
      }),
    }),

    featuresLabs: route({
      id: 'featuresLabs',
      method: 'GET',
      path: '/features/labs',
      auth: 'user',
      rateLimit: userLimit('features-labs'),
      handler: async ({ ctx, user }) => ({
        labs: await service.labs(ctx, signedIn(user).id),
        version: FEATURES_CONTRACT_VERSION,
      }),
    }),

    featuresOptIn: route({
      id: 'featuresOptIn',
      method: 'POST',
      path: '/features/opt-in',
      auth: 'user',
      input: schemas.optIn,
      rateLimit: userLimit('features-opt-in'),
      handler: ({ ctx, input, user }) => service.optIn(ctx, signedIn(user), input),
    }),

    featuresConfig: route({
      id: 'featuresConfig',
      method: 'GET',
      path: '/features/config',
      auth: 'admin',
      operation: 'features.read',
      handler: async ({ can }) => ({
        models: { state: FEATURE_STATE_MODEL, grant: FEATURE_GRANT_MODEL },
        features: keys.map((key) => ({
          key,
          default: registry[key]!.default,
          labs: registry[key]!.labs === true,
        })),
        modes: [...FEATURE_MODES],
        /** Whether `GET /features/people` can find people on this host. */
        peopleSearch: canSearchPeople(options.host),
        ...describeOperations('features', can),
      }),
    }),

    featuresList: route({
      id: 'featuresList',
      method: 'GET',
      path: '/features/list',
      auth: 'admin',
      operation: 'features.read',
      handler: ({ ctx }) => service.list(ctx),
    }),

    featuresStats: route({
      id: 'featuresStats',
      method: 'GET',
      path: '/features/stats',
      auth: 'admin',
      operation: 'features.read',
      handler: ({ ctx }) => service.stats(ctx),
    }),

    featuresSetState: route({
      id: 'featuresSetState',
      method: 'POST',
      path: '/features/set-state',
      auth: 'admin',
      operation: 'features.configure',
      input: schemas.setState,
      handler: ({ ctx, input, user }) => service.setState(ctx, input, signedIn(user)),
    }),

    featuresGrant: route({
      id: 'featuresGrant',
      method: 'POST',
      path: '/features/grant',
      auth: 'admin',
      operation: 'features.grant',
      input: schemas.grant,
      handler: ({ ctx, input, user }) => service.grant(ctx, input, signedIn(user)),
    }),

    featuresRevoke: route({
      id: 'featuresRevoke',
      method: 'POST',
      path: '/features/revoke',
      auth: 'admin',
      operation: 'features.revoke',
      input: schemas.revoke,
      handler: ({ ctx, input, user }) => service.revoke(ctx, input, signedIn(user)),
    }),

    featuresGrants: route({
      id: 'featuresGrants',
      method: 'GET',
      path: '/features/grants',
      auth: 'admin',
      operation: 'features.read',
      input: schemas.grants,
      handler: ({ ctx, input }) => service.grantsOf(ctx, input.key, input),
    }),

    featuresPeople: route({
      id: 'featuresPeople',
      method: 'GET',
      path: '/features/people',
      auth: 'admin',
      operation: 'features.grant',
      input: schemas.people,
      handler: ({ ctx, input }) => service.searchPeople(ctx, input.q),
    }),
  }

  /** The grants and opt-ins the person holds now. A revoked one leaves no record. */
  const historyForUser: UserHistoryReader<Ctx> = async (ctx, { userId }) => {
    const rows = await options.host.store<FeatureGrantRow>(ctx, FEATURE_GRANT_MODEL).findMany({
      where: [
        { field: 'userId', value: userId },
        { field: 'key', operator: 'in', value: keys },
      ],
      limit: keys.length,
    })
    return rows.map((row) => {
      const event = row.source === 'opt-in' ? 'opted-in' : 'granted'
      return {
        id: `${row.id}:${event}`,
        event,
        occurredAt: row.createdAt,
        actorId: row.decidedBy,
        subject: row.key,
      }
    })
  }

  const grantsOf = (ctx: Ctx) => options.host.store<FeatureGrantRow>(ctx, FEATURE_GRANT_MODEL)

  const userData: UserDataProvider<Ctx> = {
    async exportUser(ctx, { userId }) {
      const found = await readUserRows(grantsOf(ctx), [{ field: 'userId', value: userId }])
      return {
        records: {
          grants: found.rows.map((row) => pickFields(row, ['key', 'source', 'createdAt'])),
        },
        truncated: found.truncated,
      }
    },
    purgeUser: (ctx, { userId }) =>
      deleteUserRows(grantsOf(ctx), [{ field: 'userId', value: userId }]),
  }

  const definition = {
    id: 'features' as const,
    api: { historyForUser, ...userData },
    models: buildModels(),
    routes: Object.values(routes),
    /**
     * Read-through (spec D5): when the early-access add-on is installed, an
     * approved entry for a key both declare counts as a grant.
     */
    wire(siblings: ReadonlyMap<string, AddonDefinition<Ctx>>) {
      const api = siblings.get(EARLY_ACCESS_ADDON_ID)?.api
      const earlyAccess = isReadThrough<Ctx>(api) ? api : null
      const shared = keys.filter((key) => earlyAccess?.features.includes(key))
      earlyAccessGrants =
        !earlyAccess || shared.length === 0
          ? null
          : async (ctx, userId, wanted) => {
              const overlap = shared.filter((key) => wanted.includes(key))
              if (overlap.length === 0) return new Set()
              return earlyAccess.approvedFeatures(ctx, userId, overlap)
            }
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

/** On `user` and `admin` routes `executeRoute` has already resolved the caller. */
function signedIn(user: HostUser | null): HostUser {
  return user as HostUser
}

export type FeaturesDefinition<
  R extends FeatureRegistry = FeatureRegistry,
  Ctx = unknown,
> = ReturnType<typeof featuresDefinition<R, Ctx>>
