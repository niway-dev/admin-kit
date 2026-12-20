import {
  type AccessConfig,
  type AdditionalFields,
  type AdminCheck,
  type BetterAuthCtx,
  type CaptchaPort,
  type IdentityPort,
  type RouteDefinition,
  betterAuthHost,
  executeRoute,
  fromAuthContext,
  fromEndpoint,
  toApiError,
  warnUnsafeRateLimitConfig,
  withIdentity,
} from '@admin-kit/core'
import { betterAuthRuntime } from '@admin-kit/core/adapters/better-auth'
import { createAuthEndpoint } from 'better-auth/api'
import { mergeSchema } from 'better-auth/db'
import { waitlistDefinition } from '../definition'
import { buildSchema, type BaseFieldName, type WaitlistCoreOptions } from '../model'

export type WaitlistOptions<F extends AdditionalFields = {}> = WaitlistCoreOptions<F> & {
  /**
   * Renames the model and its columns, Better Auth's `modelName` / `fields`
   * convention. The API shape does not change, only the schema and queries.
   */
  schema?: {
    waitlistEntry?: {
      modelName?: string
      fields?: Partial<Record<BaseFieldName | (keyof F & string), string>>
    }
  }
  /** Replaces the default admin check (the `admin` role). Not combinable with `access`. */
  isAdmin?: AdminCheck<BetterAuthCtx>
  /**
   * A policy chain that decides who is an admin, with the reason on a denial.
   * Replaces the default check. Not combinable with `isAdmin`. It moves into
   * `adminKit()` once that plugin exists.
   */
  access?: AccessConfig
  /** Roles that count as admin by default. Default: `['admin']`. */
  adminRoles?: string[]
  /**
   * Who is calling, instead of the Better Auth session, e.g.
   * `composeIdentity([cloudflareAccessIdentity(...), betterAuthIdentity])` so
   * operators behind Cloudflare Access need no second login. @experimental
   */
  identity?: IdentityPort<BetterAuthCtx>
  /**
   * Verifies the captcha token of `/waitlist/join`, e.g. `turnstileCaptcha(...)`.
   * On Better Auth the token must come in the `x-captcha-response` header: the
   * join schema drops unknown body keys, so a body `captchaToken` never arrives. With Better Auth's own `captcha()`
   * plugin on that path, leave it out or use `betterAuthCaptchaPassthrough()`.
   * @experimental
   */
  captcha?: CaptchaPort
}

/** The user row as Better Auth's database hooks pass it. */
type HostUserRow = { id: string; email: string; name?: string | null; emailVerified?: boolean }

type Endpoint = Parameters<typeof fromEndpoint>[0]

/**
 * The waitlist as a Better Auth server plugin: the `waitlistEntry` model, the
 * public and admin endpoints under `/waitlist/*`, and the sign-up trigger that
 * completes an approved entry. It mounts `waitlistDefinition` on Better Auth.
 */
export const waitlist = <const F extends AdditionalFields = {}>(
  options: WaitlistOptions<F> = {},
) => {
  const host = options.identity ? withIdentity(betterAuthHost, options.identity) : betterAuthHost
  const definition = waitlistDefinition<F, BetterAuthCtx>({ ...options, host })
  const { route, schemas } = definition

  if (options.access && options.isAdmin) {
    throw new Error('waitlist: pass either access or isAdmin, not both')
  }
  const runtime = betterAuthRuntime({
    ...(options.identity ? { identity: options.identity } : {}),
    ...((options.access ?? options.isAdmin) ? { admin: options.access ?? options.isAdmin } : {}),
    ...(options.adminRoles ? { adminRoles: options.adminRoles } : {}),
    ...(options.captcha ? { captcha: options.captcha } : {}),
  })

  /** Runs a route; Better Auth already validated the input, and its limiter ran. */
  const run = async <O, R>(
    endpoint: Endpoint,
    definitionRoute: RouteDefinition<BetterAuthCtx, any, O>,
    input: unknown,
    reply: (output: O) => R,
  ): Promise<R> => {
    try {
      const output = await executeRoute(definitionRoute, runtime, fromEndpoint(endpoint), input, {
        inputValidated: true,
        rateLimitHandled: true,
      })
      return reply(output)
    } catch (error) {
      return toApiError(error)
    }
  }

  const rateLimitRules = [route.waitlistJoin, route.waitlistStatus].flatMap((r) =>
    r.rateLimit
      ? [
          {
            pathMatcher: (path: string) => path === r.path,
            window: r.rateLimit.window,
            max: r.rateLimit.max,
          },
        ]
      : [],
  )

  return {
    id: 'waitlist' as const,
    schema: mergeSchema(
      buildSchema((options.additionalFields ?? {}) as AdditionalFields),
      options.schema as Parameters<typeof mergeSchema>[1],
    ),
    rateLimit: rateLimitRules,

    // Sign-up is the trigger: an entry with the new user's email links to the
    // user, and an approved one completes. With `requireVerifiedEmail` (the
    // default) that waits for a verified email, so the user update that marks
    // the email verified is a trigger too.
    init(authContext: Parameters<typeof fromAuthContext>[0]) {
      warnUnsafeRateLimitConfig(authContext)
      const linkUser = async (
        user: HostUserRow,
        context: Parameters<typeof fromAuthContext>[1],
      ) => {
        try {
          await definition.triggers.userSignedUp(fromAuthContext(authContext, context), {
            id: user.id,
            email: user.email,
            name: user.name,
            emailVerified: user.emailVerified === true,
          })
        } catch (error) {
          authContext.logger.error('admin-kit: completing the waitlist entry failed', error)
        }
      }
      return {
        options: {
          databaseHooks: {
            user: {
              create: { after: linkUser },
              update: { after: linkUser },
            },
          },
        },
      }
    },

    // Each path is written out so the Better Auth client can type its method
    // names; `assertSamePaths` checks they match the definition.
    endpoints: assertSamePaths(definition.routes, {
      waitlistJoin: createAuthEndpoint(
        '/waitlist/join',
        { method: 'POST', body: schemas.join },
        (c) => run(c, route.waitlistJoin, c.body, (out) => c.json(out)),
      ),
      waitlistStatus: createAuthEndpoint(
        '/waitlist/status',
        { method: 'GET', query: schemas.status },
        (c) => run(c, route.waitlistStatus, c.query ?? {}, (out) => c.json(out)),
      ),
      waitlistFields: createAuthEndpoint('/waitlist/fields', { method: 'GET' }, (c) =>
        run(c, route.waitlistFields, undefined, (out) => c.json(out)),
      ),
      waitlistConfig: createAuthEndpoint('/waitlist/config', { method: 'GET' }, (c) =>
        run(c, route.waitlistConfig, undefined, (out) => c.json(out)),
      ),
      waitlistList: createAuthEndpoint(
        '/waitlist/list',
        { method: 'GET', query: schemas.list },
        (c) => run(c, route.waitlistList, c.query, (out) => c.json(out)),
      ),
      waitlistStats: createAuthEndpoint('/waitlist/stats', { method: 'GET' }, (c) =>
        run(c, route.waitlistStats, undefined, (out) => c.json(out)),
      ),
      waitlistApprove: createAuthEndpoint(
        '/waitlist/approve',
        { method: 'POST', body: schemas.decision },
        (c) => run(c, route.waitlistApprove, c.body, (out) => c.json(out)),
      ),
      waitlistReject: createAuthEndpoint(
        '/waitlist/reject',
        { method: 'POST', body: schemas.decision },
        (c) => run(c, route.waitlistReject, c.body, (out) => c.json(out)),
      ),
      waitlistBulkApprove: createAuthEndpoint(
        '/waitlist/bulk-approve',
        { method: 'POST', body: schemas.bulk },
        (c) => run(c, route.waitlistBulkApprove, c.body, (out) => c.json(out)),
      ),
      waitlistBulkReject: createAuthEndpoint(
        '/waitlist/bulk-reject',
        { method: 'POST', body: schemas.bulk },
        (c) => run(c, route.waitlistBulkReject, c.body, (out) => c.json(out)),
      ),
      waitlistRunAction: createAuthEndpoint(
        '/waitlist/run-action',
        { method: 'POST', body: schemas.runAction },
        (c) => run(c, route.waitlistRunAction, c.body, (out) => c.json(out)),
      ),
      waitlistRetryHook: createAuthEndpoint(
        '/waitlist/retry-hook',
        { method: 'POST', body: schemas.bulk },
        (c) => run(c, route.waitlistRetryHook, c.body, (out) => c.json(out)),
      ),
    }),
  }
}

/**
 * Fails at startup if the endpoints and the routes are not the same set, or an
 * endpoint's path or method drifted from its route. Which route each handler
 * runs is checked by the tests, not here.
 */
function assertSamePaths<E extends Record<string, { path: string; options: { method: unknown } }>>(
  routes: readonly RouteDefinition<BetterAuthCtx, any, any>[],
  endpoints: E,
): E {
  if (Object.keys(endpoints).length !== routes.length) {
    throw new Error('admin-kit: the waitlist endpoints and routes differ')
  }
  for (const r of routes) {
    const endpoint = endpoints[r.id]
    if (!endpoint || endpoint.path !== r.path || endpoint.options.method !== r.method) {
      throw new Error(`admin-kit: the waitlist endpoint ${r.id} does not match its route`)
    }
  }
  return endpoints
}

export type WaitlistPlugin = ReturnType<typeof waitlist>
