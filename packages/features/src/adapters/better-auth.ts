import {
  type AccessConfig,
  type AddonDefinition,
  type AdminCheck,
  type IdentityPort,
  withIdentity,
  type Permissions,
} from '@admin-kit/core'
import {
  assertEndpointsMatchRoutes,
  betterAuthRouteRunner,
  betterAuthRuntime,
  type BetterAuthCtx,
  betterAuthHost,
  fromAuthContext,
  warnUnsafeRateLimitConfig,
} from '@admin-kit/core/adapters/better-auth'
import { createAuthEndpoint } from 'better-auth/api'
import { mergeSchema } from 'better-auth/db'
import { featuresDefinition } from '../definition'
import { buildSchema, type FeatureRegistry, type FeaturesCoreOptions } from '../model'

type AuthContextArg = Parameters<typeof fromAuthContext>[0]
type ModelSchemaOverride = { modelName?: string; fields?: Record<string, string> }

export type FeaturesOptions<R extends FeatureRegistry = FeatureRegistry> =
  FeaturesCoreOptions<R> & {
    /** Renames the models and their columns, Better Auth's `modelName` / `fields` convention. */
    schema?: {
      featureState?: ModelSchemaOverride
      featureGrant?: ModelSchemaOverride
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
     * `{ admin: ['*'], support: ['features.read'] }`. Without it every admin may do everything.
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

/** The installed plugins that carry a kit definition, by add-on id. */
function siblingDefinitions(context: AuthContextArg) {
  const siblings = new Map<string, AddonDefinition<BetterAuthCtx>>()
  for (const plugin of context.options.plugins ?? []) {
    const definition = (plugin as { definition?: AddonDefinition<BetterAuthCtx> }).definition
    if (definition && typeof definition.id === 'string') siblings.set(definition.id, definition)
  }
  return siblings
}

/**
 * Typed feature flags as a Better Auth server plugin. The host declares the
 * registry in code; the backend stores only state per known key (a mode, grants
 * and opt-ins) and answers each client with a map of key to boolean. It mounts
 * `featuresDefinition` on Better Auth.
 *
 *   const featuresPlugin = features({
 *     registry: { 'new-editor': { default: false, labs: true }, 'bypass-login': { default: true } },
 *   })
 *   // betterAuth({ plugins: [admin(), featuresPlugin] })
 *   await featuresPlugin.isEnabled(userId, 'new-editor')   // 'editor' is a type error
 */
export const features = <const R extends FeatureRegistry>(options: FeaturesOptions<R>) => {
  const host = options.identity ? withIdentity(betterAuthHost, options.identity) : betterAuthHost
  const definition = featuresDefinition<R, BetterAuthCtx>({ ...options, host })
  const { route, schemas, service } = definition

  if (options.access && options.isAdmin) {
    throw new Error('features: pass either access or isAdmin, not both')
  }
  const run = betterAuthRouteRunner(
    betterAuthRuntime({
      ...(options.identity ? { identity: options.identity } : {}),
      ...((options.access ?? options.isAdmin) ? { admin: options.access ?? options.isAdmin } : {}),
      ...(options.adminRoles ? { adminRoles: options.adminRoles } : {}),
      ...(options.permissions !== undefined ? { permissions: options.permissions } : {}),
    }),
  )

  // Filled in `init`, when Better Auth hands over its context.
  let provideContext!: (context: AuthContextArg) => void
  const authContext = new Promise<AuthContextArg>((resolve) => {
    provideContext = resolve
  })

  const rate = options.rateLimit === false ? null : (options.rateLimit ?? {})
  const userPaths = [route.featuresMe.path, route.featuresLabs.path, route.featuresOptIn.path]

  return {
    id: 'features' as const,
    /** The registry as declared, for `FeatureKeyOf`. */
    registry: options.registry,
    /** The host-neutral definition this plugin mounts. @experimental */
    definition,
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
      // Read-through (spec D5): the installed early-access plugin, found by its
      // definition's id, so features never imports early access at runtime.
      definition.wire(siblingDefinitions(context))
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

    // Each path is written out so the Better Auth client can type its method
    // names; `assertEndpointsMatchRoutes` checks they match the definition.
    endpoints: assertEndpointsMatchRoutes('features', definition.routes, {
      featuresMe: createAuthEndpoint('/features/me', { method: 'GET' }, (c) =>
        run(c, route.featuresMe, undefined, (out) => c.json(out)),
      ),
      featuresLabs: createAuthEndpoint('/features/labs', { method: 'GET' }, (c) =>
        run(c, route.featuresLabs, undefined, (out) => c.json(out)),
      ),
      featuresOptIn: createAuthEndpoint(
        '/features/opt-in',
        { method: 'POST', body: schemas.optIn },
        (c) => run(c, route.featuresOptIn, c.body, (out) => c.json(out)),
      ),
      featuresConfig: createAuthEndpoint('/features/config', { method: 'GET' }, (c) =>
        run(c, route.featuresConfig, undefined, (out) => c.json(out)),
      ),
      featuresList: createAuthEndpoint('/features/list', { method: 'GET' }, (c) =>
        run(c, route.featuresList, undefined, (out) => c.json(out)),
      ),
      featuresStats: createAuthEndpoint('/features/stats', { method: 'GET' }, (c) =>
        run(c, route.featuresStats, undefined, (out) => c.json(out)),
      ),
      featuresSetState: createAuthEndpoint(
        '/features/set-state',
        { method: 'POST', body: schemas.setState },
        (c) => run(c, route.featuresSetState, c.body, (out) => c.json(out)),
      ),
      featuresGrant: createAuthEndpoint(
        '/features/grant',
        { method: 'POST', body: schemas.grant },
        (c) => run(c, route.featuresGrant, c.body, (out) => c.json(out)),
      ),
      featuresRevoke: createAuthEndpoint(
        '/features/revoke',
        { method: 'POST', body: schemas.revoke },
        (c) => run(c, route.featuresRevoke, c.body, (out) => c.json(out)),
      ),
      featuresGrants: createAuthEndpoint(
        '/features/grants',
        { method: 'GET', query: schemas.grants },
        (c) => run(c, route.featuresGrants, c.query, (out) => c.json(out)),
      ),
      featuresPeople: createAuthEndpoint(
        '/features/people',
        { method: 'GET', query: schemas.people },
        (c) => run(c, route.featuresPeople, c.query, (out) => c.json(out)),
      ),
    }),
  }
}

export type FeaturesPlugin = ReturnType<typeof features>

/** The flag keys a plugin was configured with, as a union: `FeatureKeyOf<typeof plugin>`. */
export type FeatureKeyOf<P extends { registry: FeatureRegistry }> = Extract<
  keyof P['registry'],
  string
>
