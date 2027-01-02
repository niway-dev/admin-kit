import {
  type AccessConfig,
  type AdditionalFields,
  type AdminCheck,
  type IdentityPort,
  withIdentity,
  type Permissions,
} from '@admin-kit/core'
import {
  assertEndpointsMatchRoutes,
  betterAuthRateLimitRules,
  betterAuthRouteRunner,
  betterAuthRuntime,
  betterAuthAllows,
  type BetterAuthCtx,
  betterAuthHost,
  fromAuthContext,
  warnUnsafeRateLimitConfig,
} from '@admin-kit/core/adapters/better-auth'
import { createAuthEndpoint } from 'better-auth/api'
import { mergeSchema } from 'better-auth/db'
import { earlyAccessDefinition } from '../definition'
import { buildSchema, type EarlyAccessBaseFieldName, type EarlyAccessCoreOptions } from '../model'

type AuthContextArg = Parameters<typeof fromAuthContext>[0]

export type EarlyAccessOptions<
  Features extends readonly string[] = readonly string[],
  F extends AdditionalFields = {},
> = EarlyAccessCoreOptions<Features, F> & {
  /**
   * Renames the model and its columns, Better Auth's `modelName` / `fields`
   * convention. The API shape does not change, only the schema and queries.
   */
  schema?: {
    earlyAccess?: {
      modelName?: string
      fields?: Partial<Record<EarlyAccessBaseFieldName | (keyof F & string), string>>
    }
  }
  /** Replaces the default admin check (the `admin` role). Not combinable with `access`. */
  isAdmin?: AdminCheck<BetterAuthCtx>
  /**
   * A policy chain that decides who is an admin, with the reason on a denial.
   * Replaces the default check. Not combinable with `isAdmin`.
   */
  access?: AccessConfig
  /** Roles that count as admin by default. Default: `['admin']`. */
  adminRoles?: string[]
  /**
   * What each role may do once the admin check has passed, e.g.
   * `{ admin: ['*'], support: ['early-access.read'] }`. Without it every admin may do everything.
   */
  permissions?: Permissions
  /**
   * Who is calling, instead of the Better Auth session, e.g.
   * `composeIdentity([cloudflareAccessIdentity(...), betterAuthIdentity])` so
   * operators behind Cloudflare Access need no second login.
   *
   * For machines such as the operator CLI, compose a token in front of the
   * session: `composeIdentity([tokenIdentity({ tokens, request: (ctx) =>
   * ctx.request }), betterAuthIdentity])`. The first provider that answers
   * wins, so the token is checked before the session, also with Better Auth's
   * `bearer()` plugin. A refused token (unknown, or read-only on a POST) falls
   * through to the next provider: a request that also carries an admin session
   * is accepted as that user. @experimental
   */
  identity?: IdentityPort<BetterAuthCtx>
}

/**
 * Early access as a Better Auth server plugin: the `earlyAccess` model and the
 * endpoints under `/early-access/*`. Signed-in users ask for a named feature,
 * an admin decides, and the app checks the flag with `hasEarlyAccess`. It
 * mounts `earlyAccessDefinition` on Better Auth.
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
  const host = options.identity ? withIdentity(betterAuthHost, options.identity) : betterAuthHost
  const definition = earlyAccessDefinition<Features, F, BetterAuthCtx>({ ...options, host })
  const { route, schemas, service } = definition

  if (options.access && options.isAdmin) {
    throw new Error('earlyAccess: pass either access or isAdmin, not both')
  }
  const runtime = betterAuthRuntime({
    ...(options.identity ? { identity: options.identity } : {}),
    ...((options.access ?? options.isAdmin) ? { admin: options.access ?? options.isAdmin } : {}),
    ...(options.adminRoles ? { adminRoles: options.adminRoles } : {}),
    ...(options.permissions !== undefined ? { permissions: options.permissions } : {}),
  })
  const run = betterAuthRouteRunner(runtime)

  // `hasEarlyAccess` needs the auth context (the database adapter), which
  // Better Auth builds when it initializes. The promise settles in `init`.
  let provideContext!: (context: AuthContextArg) => void
  const authContext = new Promise<AuthContextArg>((resolve) => {
    provideContext = resolve
  })

  return {
    id: 'early-access' as const,
    /** The configured feature names, in order. */
    features: options.features,
    /**
     * The host-neutral definition this plugin mounts. `features()` reads
     * approved entries through it. @experimental
     */
    definition,
    /** Whether the caller may read this add-on, for People's history. @experimental */
    canRead: betterAuthAllows(runtime, 'early-access.read'),
    schema: mergeSchema(
      buildSchema((options.additionalFields ?? {}) as AdditionalFields),
      options.schema as Parameters<typeof mergeSchema>[1],
    ),
    rateLimit: betterAuthRateLimitRules([route.earlyAccessRequest, route.earlyAccessStatus]),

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

    // Each path is written out so the Better Auth client can type its method
    // names; `assertEndpointsMatchRoutes` checks they match the definition.
    endpoints: assertEndpointsMatchRoutes('early access', definition.routes, {
      earlyAccessRequest: createAuthEndpoint(
        '/early-access/request',
        { method: 'POST', body: schemas.request },
        (c) => run(c, route.earlyAccessRequest, c.body, (out) => c.json(out)),
      ),
      earlyAccessStatus: createAuthEndpoint(
        '/early-access/status',
        { method: 'GET', query: schemas.status },
        (c) => run(c, route.earlyAccessStatus, c.query, (out) => c.json(out)),
      ),
      earlyAccessConfig: createAuthEndpoint('/early-access/config', { method: 'GET' }, (c) =>
        run(c, route.earlyAccessConfig, undefined, (out) => c.json(out)),
      ),
      earlyAccessList: createAuthEndpoint(
        '/early-access/list',
        { method: 'GET', query: schemas.list },
        (c) => run(c, route.earlyAccessList, c.query, (out) => c.json(out)),
      ),
      earlyAccessStats: createAuthEndpoint('/early-access/stats', { method: 'GET' }, (c) =>
        run(c, route.earlyAccessStats, undefined, (out) => c.json(out)),
      ),
      earlyAccessApprove: createAuthEndpoint(
        '/early-access/approve',
        { method: 'POST', body: schemas.decision },
        (c) => run(c, route.earlyAccessApprove, c.body, (out) => c.json(out)),
      ),
      earlyAccessReject: createAuthEndpoint(
        '/early-access/reject',
        { method: 'POST', body: schemas.decision },
        (c) => run(c, route.earlyAccessReject, c.body, (out) => c.json(out)),
      ),
      earlyAccessRevoke: createAuthEndpoint(
        '/early-access/revoke',
        { method: 'POST', body: schemas.decision },
        (c) => run(c, route.earlyAccessRevoke, c.body, (out) => c.json(out)),
      ),
      earlyAccessGrant: createAuthEndpoint(
        '/early-access/grant',
        { method: 'POST', body: schemas.grant },
        (c) => run(c, route.earlyAccessGrant, c.body, (out) => c.json(out)),
      ),
      earlyAccessBulkGrant: createAuthEndpoint(
        '/early-access/bulk-grant',
        { method: 'POST', body: schemas.bulkGrant },
        (c) => run(c, route.earlyAccessBulkGrant, c.body, (out) => c.json(out)),
      ),
      earlyAccessBulkApprove: createAuthEndpoint(
        '/early-access/bulk-approve',
        { method: 'POST', body: schemas.bulk },
        (c) => run(c, route.earlyAccessBulkApprove, c.body, (out) => c.json(out)),
      ),
      earlyAccessBulkReject: createAuthEndpoint(
        '/early-access/bulk-reject',
        { method: 'POST', body: schemas.bulk },
        (c) => run(c, route.earlyAccessBulkReject, c.body, (out) => c.json(out)),
      ),
      earlyAccessBulkRevoke: createAuthEndpoint(
        '/early-access/bulk-revoke',
        { method: 'POST', body: schemas.bulk },
        (c) => run(c, route.earlyAccessBulkRevoke, c.body, (out) => c.json(out)),
      ),
      earlyAccessRunAction: createAuthEndpoint(
        '/early-access/run-action',
        { method: 'POST', body: schemas.runAction },
        (c) => run(c, route.earlyAccessRunAction, c.body, (out) => c.json(out)),
      ),
      earlyAccessRetryHook: createAuthEndpoint(
        '/early-access/retry-hook',
        { method: 'POST', body: schemas.bulk },
        (c) => run(c, route.earlyAccessRetryHook, c.body, (out) => c.json(out)),
      ),
    }),
  }
}

export type EarlyAccessPlugin = ReturnType<typeof earlyAccess>

/** The feature names a plugin was configured with, as a union: `FeatureOf<typeof plugin>`. */
export type FeatureOf<P extends { features: readonly string[] }> = P['features'][number]
