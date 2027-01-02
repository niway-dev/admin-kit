import {
  type AccessConfig,
  type AdminCheck,
  type CaptchaPort,
  type IdentityPort,
  type Permissions,
  withIdentity,
} from '@admin-kit/core'
import {
  assertEndpointsMatchRoutes,
  betterAuthHost,
  betterAuthNoStoreHooks,
  betterAuthRateLimitRules,
  betterAuthRouteRunner,
  betterAuthAllows,
  betterAuthRuntime,
  betterAuthSchemaPort,
  type BetterAuthCtx,
  fromAuthContext,
  warnUnsafeRateLimitConfig,
} from '@admin-kit/core/adapters/better-auth'
import { createAuthEndpoint } from 'better-auth/api'
import { feedbackDefinition } from '../definition'
import { buildModels, type FeedbackCoreOptions } from '../model'

type ModelSchemaOverride = { modelName?: string; fields?: Record<string, string> }

export type FeedbackOptions = FeedbackCoreOptions & {
  /** Renames the two models and their columns, Better Auth's `modelName` / `fields`. */
  schema?: { feedbackItem?: ModelSchemaOverride; feedbackVote?: ModelSchemaOverride }
  /** Replaces the default admin check (the `admin` role). Not combinable with `access`. */
  isAdmin?: AdminCheck<BetterAuthCtx>
  /** A policy chain that decides who is an admin. Not combinable with `isAdmin`. */
  access?: AccessConfig
  /** Roles that count as admin by default. Default: `['admin']`. */
  adminRoles?: string[]
  /**
   * What each role may do once the admin check has passed, e.g.
   * `{ admin: ['*'], support: ['feedback.read'] }`. Without it every admin may do everything.
   */
  permissions?: Permissions
  /** Who is calling, instead of the Better Auth session, as in `features()`. @experimental */
  identity?: IdentityPort<BetterAuthCtx>
  /** Verifies the captcha token of `/feedback/submit`, as in `waitlist()`. @experimental */
  captcha?: CaptchaPort
}

/**
 * The feedback inbox as a Better Auth server plugin: the `feedbackItem` and
 * `feedbackVote` models and the endpoints under `/feedback/*`.
 *
 *   betterAuth({
 *     plugins: [admin(), feedback({ categories: ['Integrations', 'Reports'] })],
 *   })
 */
export const feedback = (options: FeedbackOptions = {}) => {
  if (options.access && options.isAdmin) {
    throw new Error('feedback: pass either access or isAdmin, not both')
  }
  const host = options.identity ? withIdentity(betterAuthHost, options.identity) : betterAuthHost
  const definition = feedbackDefinition<BetterAuthCtx>({ ...options, host })
  const { route, schemas } = definition

  const runtime = betterAuthRuntime({
    ...(options.identity ? { identity: options.identity } : {}),
    ...((options.access ?? options.isAdmin) ? { admin: options.access ?? options.isAdmin } : {}),
    ...(options.adminRoles ? { adminRoles: options.adminRoles } : {}),
    ...(options.permissions !== undefined ? { permissions: options.permissions } : {}),
    ...(options.captcha ? { captcha: options.captcha } : {}),
  })
  const run = betterAuthRouteRunner(runtime)

  return {
    id: 'feedback' as const,
    /** What `people` asks before it shows this add-on's data. @experimental */
    canRead: betterAuthAllows(runtime, 'feedback.read'),
    /** The host-neutral definition this plugin mounts. @experimental */
    definition,
    schema: betterAuthSchemaPort.emit(buildModels(), options.schema),
    rateLimit: betterAuthRateLimitRules(definition.routes),
    hooks: betterAuthNoStoreHooks(definition.routes),

    init(context: Parameters<typeof fromAuthContext>[0]) {
      warnUnsafeRateLimitConfig(context)
    },

    // Each path is written out so the Better Auth client can type its method
    // names; `assertEndpointsMatchRoutes` checks they match the definition.
    endpoints: assertEndpointsMatchRoutes('feedback', definition.routes, {
      feedbackSubmit: createAuthEndpoint(
        '/feedback/submit',
        { method: 'POST', body: schemas.submit },
        (c) => run(c, route.feedbackSubmit, c.body, (out) => c.json(out)),
      ),
      feedbackPublic: createAuthEndpoint(
        '/feedback/public',
        { method: 'GET', query: schemas.publicList },
        (c) => run(c, route.feedbackPublic, c.query ?? {}, (out) => c.json(out)),
      ),
      feedbackVote: createAuthEndpoint(
        '/feedback/vote',
        { method: 'POST', body: schemas.vote },
        (c) => run(c, route.feedbackVote, c.body, (out) => c.json(out)),
      ),
      feedbackConfig: createAuthEndpoint('/feedback/config', { method: 'GET' }, (c) =>
        run(c, route.feedbackConfig, undefined, (out) => c.json(out)),
      ),
      feedbackList: createAuthEndpoint(
        '/feedback/list',
        { method: 'GET', query: schemas.list },
        (c) => run(c, route.feedbackList, c.query ?? {}, (out) => c.json(out)),
      ),
      feedbackPublish: createAuthEndpoint(
        '/feedback/publish',
        { method: 'POST', body: schemas.publish },
        (c) => run(c, route.feedbackPublish, c.body, (out) => c.json(out)),
      ),
      feedbackUnpublish: createAuthEndpoint(
        '/feedback/unpublish',
        { method: 'POST', body: schemas.unpublish },
        (c) => run(c, route.feedbackUnpublish, c.body, (out) => c.json(out)),
      ),
      feedbackSetStatus: createAuthEndpoint(
        '/feedback/set-status',
        { method: 'POST', body: schemas.setStatus },
        (c) => run(c, route.feedbackSetStatus, c.body, (out) => c.json(out)),
      ),
    }),
  }
}

export type FeedbackPlugin = ReturnType<typeof feedback>
