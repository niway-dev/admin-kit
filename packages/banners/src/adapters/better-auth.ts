import {
  type AccessConfig,
  type AdminCheck,
  type IdentityPort,
  type Permissions,
  withIdentity,
} from '@admin-kit/core'
import {
  assertEndpointsMatchRoutes,
  betterAuthNoStoreHooks,
  betterAuthRateLimitRules,
  betterAuthRouteRunner,
  betterAuthAllows,
  betterAuthRuntime,
  betterAuthSchemaPort,
  betterAuthSiblings,
  type BetterAuthCtx,
  betterAuthHost,
} from '@admin-kit/core/adapters/better-auth'
import { createAuthEndpoint } from 'better-auth/api'
import { bannersDefinition, type BannersCoreOptions } from '../definition'
import { buildModels } from '../model'

type ModelSchemaOverride = { modelName?: string; fields?: Record<string, string> }

export type BannersOptions = BannersCoreOptions & {
  /** Renames the models and their columns, Better Auth's `modelName` / `fields`. */
  schema?: { banner?: ModelSchemaOverride; bannerDismissal?: ModelSchemaOverride }
  /** Replaces the default admin check (the `admin` role). Not combinable with `access`. */
  isAdmin?: AdminCheck<BetterAuthCtx>
  /** A policy chain that decides who is an admin. Not combinable with `isAdmin`. */
  access?: AccessConfig
  /** Roles that count as admin by default. Default: `['admin']`. */
  adminRoles?: string[]
  /** What each role may do once the admin check has passed. */
  permissions?: Permissions
  /** Who is calling, instead of the Better Auth session. @experimental */
  identity?: IdentityPort<BetterAuthCtx>
}

/**
 * Banners as a Better Auth server plugin: in-app announcements your admins
 * draft, schedule and withdraw from the panel.
 *
 *   betterAuth({ plugins: [admin(), banners()] })
 */
export const banners = (options: BannersOptions = {}) => {
  if (options.access && options.isAdmin) {
    throw new Error('banners: pass either access or isAdmin, not both')
  }
  const host = options.identity ? withIdentity(betterAuthHost, options.identity) : betterAuthHost
  const definition = bannersDefinition<BetterAuthCtx>({
    host,
    ...(options.rateLimit !== undefined ? { rateLimit: options.rateLimit } : {}),
  })
  const { route, schemas } = definition

  const runtime = betterAuthRuntime({
    ...(options.identity ? { identity: options.identity } : {}),
    ...((options.access ?? options.isAdmin) ? { admin: options.access ?? options.isAdmin } : {}),
    ...(options.adminRoles ? { adminRoles: options.adminRoles } : {}),
    ...(options.permissions !== undefined ? { permissions: options.permissions } : {}),
  })
  const run = betterAuthRouteRunner(runtime)

  return {
    id: 'banners' as const,
    /** What `people` asks before it shows this add-on's data. @experimental */
    canRead: betterAuthAllows(runtime, 'banners.read'),
    /** The host-neutral definition this plugin mounts. @experimental */
    definition,
    schema: betterAuthSchemaPort.emit(buildModels(), options.schema),
    rateLimit: betterAuthRateLimitRules(definition.routes),
    hooks: betterAuthNoStoreHooks(definition.routes),

    init(context: { options: { plugins?: readonly unknown[] } }) {
      definition.wire(betterAuthSiblings(context.options.plugins))
    },

    // Each path is written out so the Better Auth client can type its method
    // names; `assertEndpointsMatchRoutes` checks they match the definition.
    endpoints: assertEndpointsMatchRoutes('banners', definition.routes, {
      bannersActive: createAuthEndpoint(
        '/banners/active',
        { method: 'GET', query: schemas.active },
        (c) => run(c, route.bannersActive, c.query, (out) => c.json(out)),
      ),
      bannersDismiss: createAuthEndpoint(
        '/banners/dismiss',
        { method: 'POST', body: schemas.dismiss },
        (c) => run(c, route.bannersDismiss, c.body, (out) => c.json(out)),
      ),
      bannersConfig: createAuthEndpoint('/banners/config', { method: 'GET' }, (c) =>
        run(c, route.bannersConfig, undefined, (out) => c.json(out)),
      ),
      bannersList: createAuthEndpoint('/banners/list', { method: 'GET' }, (c) =>
        run(c, route.bannersList, undefined, (out) => c.json(out)),
      ),
      bannersCreate: createAuthEndpoint(
        '/banners/create',
        { method: 'POST', body: schemas.create },
        (c) => run(c, route.bannersCreate, c.body, (out) => c.json(out)),
      ),
      bannersUpdate: createAuthEndpoint(
        '/banners/update',
        { method: 'POST', body: schemas.update },
        (c) => run(c, route.bannersUpdate, c.body, (out) => c.json(out)),
      ),
      bannersPublish: createAuthEndpoint(
        '/banners/publish',
        { method: 'POST', body: schemas.target },
        (c) => run(c, route.bannersPublish, c.body, (out) => c.json(out)),
      ),
      bannersWithdraw: createAuthEndpoint(
        '/banners/withdraw',
        { method: 'POST', body: schemas.target },
        (c) => run(c, route.bannersWithdraw, c.body, (out) => c.json(out)),
      ),
      bannersArchive: createAuthEndpoint(
        '/banners/archive',
        { method: 'POST', body: schemas.target },
        (c) => run(c, route.bannersArchive, c.body, (out) => c.json(out)),
      ),
    }),
  }
}

export type BannersPlugin = ReturnType<typeof banners>
