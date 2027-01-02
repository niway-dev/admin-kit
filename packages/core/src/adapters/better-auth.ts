/**
 * The Better Auth adapters for the kit's ports, and `toBetterAuthPlugin`, which
 * mounts a host-neutral add-on definition as a Better Auth plugin.
 *
 * This module and `./better-auth-host` are the only core files that import
 * `better-auth`; the core root does not re-export them, so a host without
 * Better Auth installed can load `@admin-kit/core`.
 *
 * @experimental The port adapters are new. `betterAuthHost` and the other
 * names re-exported from `./better-auth-host` keep their behaviour; they moved
 * here from the core root.
 */

import type { BetterAuthPlugin } from 'better-auth'
import { createAuthEndpoint, createAuthMiddleware } from 'better-auth/api'
import { mergeSchema } from 'better-auth/db'
import {
  betterAuthAdminCheck,
  betterAuthHost,
  fromEndpoint,
  toApiError,
  type BetterAuthCtx,
} from './better-auth-host'
import { KitError, type AdminCheck } from '../host'
import { assertValidPermissions, type PermissionId, type Permissions } from '../permissions'
import { assertValidAccess, isAccessConfig, type AccessConfig } from '../policies'
import type {
  AddonDefinition,
  CaptchaPort,
  EmailPort,
  IdentityPort,
  KitRuntime,
  ModelDefinition,
  RouteDefinition,
  SchemaOverrides,
  SchemaPort,
  StorePort,
} from '../ports'
import { executeRoute, NO_STORE } from '../router'

export * from './better-auth-host'

/**
 * The Better Auth session as an identity port, with directory lookups over
 * Better Auth's `user` table.
 *
 * @experimental
 */
export const betterAuthIdentity: IdentityPort<BetterAuthCtx> = {
  id: 'better-auth',
  getUser: (ctx, options) => betterAuthHost.getUser(ctx, options),
  // The host's queries, so a lookup answers the same with or without an identity.
  findUserById: (ctx, id) => betterAuthHost.findUserById!(ctx, id),
  findUserByEmail: (ctx, email) => betterAuthHost.findUserByEmail!(ctx, email),
  findUsersByIds: (ctx, ids) => betterAuthHost.findUsersByIds!(ctx, ids),
  searchUsers: (ctx, query, limit) => betterAuthHost.searchUsers!(ctx, query, limit),
}

/** Better Auth's database adapter as a store port. @experimental */
export const betterAuthStore: StorePort<BetterAuthCtx> = {
  id: 'better-auth',
  store: (ctx, model) => betterAuthHost.store(ctx, model),
}

type BetterAuthSchema = NonNullable<BetterAuthPlugin['schema']>

/**
 * Emits model definitions as a Better Auth plugin schema, with the host's
 * renames merged the way Better Auth's `mergeSchema` does.
 *
 * @experimental
 */
export const betterAuthSchemaPort: SchemaPort<BetterAuthSchema> = {
  id: 'better-auth',
  emit(models, overrides) {
    const schema = Object.fromEntries(models.map((model) => [model.key, toTable(model)]))
    return mergeSchema(
      schema as BetterAuthSchema,
      overrides as Parameters<typeof mergeSchema>[1],
    ) as BetterAuthSchema
  },
}

function toTable(model: ModelDefinition) {
  return {
    modelName: model.defaultName,
    fields: model.fields,
    ...(model.indexes ? { indexes: model.indexes } : {}),
  }
}

/** @experimental */
export type BetterAuthRuntimeOptions = {
  /** Replaces the Better Auth session, e.g. `composeIdentity([cloudflareAccess, betterAuthIdentity])`. */
  identity?: IdentityPort<BetterAuthCtx>
  /** Who is an admin. Default: the Better Auth `admin` plugin's settings, else the `admin` role. */
  admin?: AdminCheck<BetterAuthCtx> | AccessConfig
  /** Roles that count as admin when `admin` is not set. */
  adminRoles?: readonly string[]
  email?: EmailPort
  /**
   * Verifies captcha on routes that ask for it. With Better Auth's own
   * `captcha()` plugin on those paths, use a passthrough provider so a
   * single-use token is not redeemed twice.
   */
  captcha?: CaptchaPort
  /**
   * What each role may do once the admin check has passed. Without it every
   * admin may do everything; with it, whatever is not listed is denied.
   */
  permissions?: Permissions
}

/** The kit runtime on Better Auth. @experimental */
export function betterAuthRuntime(
  options: BetterAuthRuntimeOptions = {},
): KitRuntime<BetterAuthCtx> {
  // An empty or malformed chain would deny every admin at request time; fail at startup instead.
  if (options.admin && isAccessConfig(options.admin)) assertValidAccess(options.admin)
  if (options.permissions !== undefined) assertValidPermissions(options.permissions)
  return {
    identity: options.identity ?? betterAuthIdentity,
    admin: options.admin ?? betterAuthAdminCheck(options.adminRoles),
    request: (ctx) => ctx.request,
    logger: (ctx) => ctx.logger,
    ...(options.email ? { email: options.email } : {}),
    ...(options.captcha ? { captcha: options.captcha } : {}),
    ...(options.permissions ? { permissions: options.permissions } : {}),
  }
}

/** @experimental */
export type ToBetterAuthPluginOptions = BetterAuthRuntimeOptions & {
  /** The host's renames, Better Auth's `modelName` / `fields` convention. */
  schema?: SchemaOverrides
  /** `false` registers no rate-limit rules. */
  rateLimit?: false
}

/**
 * Mounts an add-on definition as a Better Auth plugin: one endpoint per route
 * (the route id is the endpoint key), the models through
 * `betterAuthSchemaPort`, and each route's limit as a rule for Better Auth's
 * rate limiter.
 *
 * Better Auth validates the input before the handler, so on this transport a
 * malformed request gets its 400 before the auth check, as the existing
 * plugins always did. Every other step runs in `executeRoute`.
 *
 * @experimental
 */
export function toBetterAuthPlugin<const Id extends string>(
  definition: AddonDefinition<BetterAuthCtx> & { id: Id },
  options: ToBetterAuthPluginOptions = {},
) {
  const run = betterAuthRouteRunner(betterAuthRuntime(options))
  const seen = new Set<string>()
  for (const route of definition.routes) {
    if (seen.has(route.id)) {
      throw new Error(`admin-kit: ${definition.id} declares the route id "${route.id}" twice`)
    }
    seen.add(route.id)
  }

  const endpoints = Object.fromEntries(
    definition.routes.map((route) => {
      const source = route.inputSource ?? (route.method === 'GET' ? 'query' : 'body')
      // Better Auth validates the body or query with the route's Standard Schema.
      const endpointOptions: { method: 'GET' | 'POST'; body?: unknown; query?: unknown } = {
        method: route.method,
        ...(route.input ? { [source]: route.input } : {}),
      }
      const endpoint = createAuthEndpoint(route.path, endpointOptions as { method: 'POST' }, (c) =>
        run(c, route, source === 'query' ? c.query : c.body, (output) => c.json(output)),
      )
      return [route.id, endpoint]
    }),
  )

  const rateLimit = options.rateLimit === false ? [] : betterAuthRateLimitRules(definition.routes)

  return {
    id: definition.id,
    schema: betterAuthSchemaPort.emit(definition.models, options.schema),
    rateLimit,
    hooks: betterAuthNoStoreHooks(definition.routes),
    endpoints,
  }
}

type BetterAuthEndpointArg = Parameters<typeof fromEndpoint>[0]

/**
 * For plugins that write their own typed endpoints over a definition (so the
 * Better Auth client keeps its method names and body types): runs one route
 * with input Better Auth already validated and its limiter already applied,
 * and turns a `KitError` into the HTTP error.
 *
 * @experimental
 */
export function betterAuthRouteRunner(runtime: KitRuntime<BetterAuthCtx>) {
  return async <O, R>(
    endpoint: BetterAuthEndpointArg,
    route: RouteDefinition<BetterAuthCtx, any, O>,
    input: unknown,
    reply: (output: O) => R,
  ): Promise<R> => {
    if (route.noStore) endpoint.setHeader('cache-control', NO_STORE)
    try {
      const output = await executeRoute(route, runtime, fromEndpoint(endpoint), input, {
        inputValidated: true,
        rateLimitHandled: true,
      })
      return reply(output)
    } catch (error) {
      return toApiError(error)
    }
  }
}

/** The installed plugins that carry a kit definition, by add-on id. @experimental */
export function betterAuthSiblings(
  plugins: readonly unknown[] | undefined,
): ReadonlyMap<string, AddonDefinition<BetterAuthCtx>> {
  const siblings = new Map<string, AddonDefinition<BetterAuthCtx>>()
  for (const plugin of plugins ?? []) {
    const definition = (plugin as { definition?: AddonDefinition<BetterAuthCtx> }).definition
    if (definition && typeof definition.id === 'string') siblings.set(definition.id, definition)
  }
  return siblings
}

/**
 * Whether the caller passes this runtime's admin check and holds the operation,
 * for one add-on that shows another's data: each plugin has its own rules.
 *
 * @experimental
 */
export function betterAuthAllows(runtime: KitRuntime<BetterAuthCtx>, operation: PermissionId) {
  const probe: RouteDefinition<BetterAuthCtx, unknown, true> = {
    id: 'kitAllows',
    method: 'GET',
    path: '/kit/allows',
    auth: 'admin',
    operation,
    handler: async () => true,
  }
  return async (ctx: BetterAuthCtx): Promise<boolean> => {
    try {
      return await executeRoute(probe, runtime, ctx, undefined)
    } catch (error) {
      if (error instanceof KitError) return false
      throw error
    }
  }
}

/**
 * Better Auth refuses a bad body or query before a route runs, where the runner
 * has not set `Cache-Control` yet. This after hook sets it on every `noStore`
 * route, so a plugin that writes its own endpoints adds it to its `hooks`.
 *
 * @experimental
 */
export function betterAuthNoStoreHooks(
  routes: readonly RouteDefinition<BetterAuthCtx, any, any>[],
) {
  const paths = new Set(routes.filter((route) => route.noStore).map((route) => route.path))
  return {
    after: [
      {
        matcher: (context: { path?: string }) => paths.has(context.path ?? ''),
        handler: createAuthMiddleware(async (c) => {
          c.setHeader('cache-control', NO_STORE)
        }),
      },
    ],
  }
}

/** Each route limit as a rule for Better Auth's rate limiter. @experimental */
export function betterAuthRateLimitRules(
  routes: readonly RouteDefinition<BetterAuthCtx, any, any>[],
) {
  return routes.flatMap((route) =>
    route.rateLimit
      ? [
          {
            pathMatcher: (path: string) => path === route.path,
            window: route.rateLimit.window,
            max: route.rateLimit.max,
          },
        ]
      : [],
  )
}

/**
 * Fails at startup unless the hand-written endpoints and the definition's
 * routes are the same set, each with the same path and method. Which route a
 * handler runs is left to the tests.
 *
 * @experimental
 */
export function assertEndpointsMatchRoutes<
  E extends Record<string, { path: string; options: { method: unknown } }>,
>(addonId: string, routes: readonly RouteDefinition<BetterAuthCtx, any, any>[], endpoints: E): E {
  if (Object.keys(endpoints).length !== routes.length) {
    throw new Error(`admin-kit: the ${addonId} endpoints and routes differ`)
  }
  for (const route of routes) {
    const endpoint = endpoints[route.id]
    if (!endpoint || endpoint.path !== route.path || endpoint.options.method !== route.method) {
      throw new Error(`admin-kit: the ${addonId} endpoint ${route.id} does not match its route`)
    }
  }
  return endpoints
}
