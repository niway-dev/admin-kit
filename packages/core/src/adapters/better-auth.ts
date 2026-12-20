/**
 * The Better Auth adapters for the kit's ports, and `toBetterAuthPlugin`, which
 * mounts a host-neutral add-on definition as a Better Auth plugin.
 *
 * @experimental The port adapters are new. `betterAuthHost` and the other
 * names re-exported from `../better-auth` are unchanged.
 */

import type { BetterAuthPlugin } from 'better-auth'
import { createAuthEndpoint } from 'better-auth/api'
import { mergeSchema } from 'better-auth/db'
import {
  betterAuthAdminCheck,
  betterAuthHost,
  fromEndpoint,
  toApiError,
  type BetterAuthCtx,
} from '../better-auth'
import type { AdminCheck } from '../host'
import { assertValidAccess, isAccessConfig, type AccessConfig } from '../policies'
import type {
  AddonDefinition,
  CaptchaPort,
  EmailPort,
  IdentityPort,
  IdentityUserRef,
  KitRuntime,
  ModelDefinition,
  SchemaOverrides,
  SchemaPort,
  StorePort,
} from '../ports'
import { executeRoute } from '../router'

export * from '../better-auth'

function toUserRef(row: Record<string, unknown>): IdentityUserRef {
  return {
    id: String(row.id),
    email: String(row.email),
    name: typeof row.name === 'string' ? row.name : null,
  }
}

/**
 * The Better Auth session as an identity port, with directory lookups over
 * Better Auth's `user` table.
 *
 * @experimental
 */
export const betterAuthIdentity: IdentityPort<BetterAuthCtx> = {
  id: 'better-auth',
  getUser: (ctx, options) => betterAuthHost.getUser(ctx, options),
  async findUserById(ctx, id) {
    const row = await ctx.adapter.findOne<Record<string, unknown>>({
      model: 'user',
      where: [{ field: 'id', value: id }],
    })
    return row ? toUserRef(row) : null
  },
  async findUserByEmail(ctx, email) {
    const row = await ctx.adapter.findOne<Record<string, unknown>>({
      model: 'user',
      where: [{ field: 'email', value: email }],
    })
    return row ? toUserRef(row) : null
  },
  async findUsersByIds(ctx, ids) {
    if (ids.length === 0) return []
    const rows = await ctx.adapter.findMany<Record<string, unknown>>({
      model: 'user',
      where: [{ field: 'id', operator: 'in', value: [...ids] }],
    })
    return rows.map(toUserRef)
  },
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
}

/** The kit runtime on Better Auth. @experimental */
export function betterAuthRuntime(
  options: BetterAuthRuntimeOptions = {},
): KitRuntime<BetterAuthCtx> {
  // An empty or malformed chain would deny every admin at request time; fail at startup instead.
  if (options.admin && isAccessConfig(options.admin)) assertValidAccess(options.admin)
  return {
    identity: options.identity ?? betterAuthIdentity,
    admin: options.admin ?? betterAuthAdminCheck(options.adminRoles),
    request: (ctx) => ctx.request,
    logger: (ctx) => ctx.logger,
    ...(options.email ? { email: options.email } : {}),
    ...(options.captcha ? { captcha: options.captcha } : {}),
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
  const runtime = betterAuthRuntime(options)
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
      const endpoint = createAuthEndpoint(
        route.path,
        endpointOptions as { method: 'POST' },
        async (c) => {
          try {
            const raw = source === 'query' ? c.query : c.body
            const output = await executeRoute(route, runtime, fromEndpoint(c), raw, {
              inputValidated: true,
              rateLimitHandled: true,
            })
            return c.json(output)
          } catch (error) {
            return toApiError(error)
          }
        },
      )
      return [route.id, endpoint]
    }),
  )

  const rateLimit =
    options.rateLimit === false
      ? []
      : definition.routes.flatMap((route) =>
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

  return {
    id: definition.id,
    schema: betterAuthSchemaPort.emit(definition.models, options.schema),
    rateLimit,
    endpoints,
  }
}
