/**
 * A bare Hono transport for hosts without Better Auth: it mounts the add-ons'
 * route definitions on a Hono app and runs each one through `executeRoute`,
 * so rate limits, captcha and admin policies behave as on Better Auth. One
 * difference: Better Auth rejects a bad body first, this adapter after those
 * checks. Pair it with `createDrizzleStore` and an identity such as
 * `cloudflareAccessIdentity` for a Worker on D1 behind Access.
 *
 * @experimental
 */

import { Hono } from 'hono'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import {
  type AdminCheck,
  type HostAdapter,
  KitError,
  type KitErrorStatus,
  type Logger,
  roleAdminCheck,
} from '../host'
import { assertValidAccess, isAccessConfig, type AccessConfig } from '../policies'
import type {
  AddonDefinition,
  CaptchaPort,
  ClientIpResolver,
  IdentityPort,
  KitRuntime,
  RateLimitPort,
  StorePort,
} from '../ports'
import { executeRoute } from '../router'

export {
  cloudflareRateLimit,
  memoryRateLimit,
  type CloudflareRateLimitBinding,
} from '../providers/rate-limit'

/**
 * The context of one request on the Hono transport. `env` holds the Worker's
 * bindings (`env.DB` for D1), `executionCtx` its `waitUntil`.
 *
 * @experimental
 */
export type HonoKitCtx<Env extends object = object> = {
  request: Request
  env: Env
  executionCtx: { waitUntil(promise: Promise<unknown>): void } | undefined
}

/** @experimental */
export type HonoHostOptions<Ctx> = {
  /** Where records live, e.g. `createDrizzleStore(...)`. */
  store: StorePort<Ctx>
  /** Who is calling, e.g. `cloudflareAccessIdentity(...)` or `composeIdentity([...])`. */
  identity: IdentityPort<Ctx>
  /** Signs the kit's tokens (waitlist status links). At least 32 characters; on Workers read it from `env`. */
  secret: string | ((ctx: Ctx) => string)
  /** Default: `console`. */
  logger?: Logger
}

/**
 * The host the add-on definitions take (`waitlistDefinition({ host })`), made
 * from a store and an identity.
 *
 * @experimental
 */
export function honoHost<Env extends object = object>(
  options: HonoHostOptions<HonoKitCtx<Env>>,
): HostAdapter<HonoKitCtx<Env>> {
  const { store, identity } = options
  const logger = options.logger ?? console
  const secretOf =
    typeof options.secret === 'function' ? options.secret : () => options.secret as string
  return {
    id: `hono:${identity.id}+${store.id}`,
    getUser: (ctx, opts) => identity.getUser(ctx, opts),
    ...(identity.findUserById ? { findUserById: identity.findUserById.bind(identity) } : {}),
    ...(identity.findUserByEmail
      ? { findUserByEmail: identity.findUserByEmail.bind(identity) }
      : {}),
    ...(identity.findUsersByIds ? { findUsersByIds: identity.findUsersByIds.bind(identity) } : {}),
    ...(identity.searchUsers ? { searchUsers: identity.searchUsers.bind(identity) } : {}),
    store: (ctx, model) => store.store(ctx, model),
    ...(store.transaction ? { transaction: store.transaction.bind(store) } : {}),
    secret(ctx) {
      const secret = secretOf(ctx)
      if (!secret || secret.length < 32) {
        throw new Error('admin-kit: the host secret must be at least 32 characters')
      }
      return secret
    },
    request: (ctx) => ctx.request,
    logger: () => logger,
  }
}

/** @experimental */
export type HonoAdapterOptions<Env extends object> = {
  /** The host the definitions were built with (`honoHost(...)`). */
  host: HostAdapter<HonoKitCtx<Env>>
  /** The add-ons to serve: `waitlistDefinition(...)`, `earlyAccessDefinition(...)`, ... */
  addons: readonly AddonDefinition<HonoKitCtx<Env>>[]
  /**
   * Who is an admin on admin routes: a check, or an access policy chain
   * (`{ policies: [...] }`). Default: the user's `role` contains `admin`.
   */
  admin?: AdminCheck<HonoKitCtx<Env>> | AccessConfig
  captcha?: CaptchaPort
  /** Enforces the routes' limits. Needs `clientIp`. */
  rateLimit?: RateLimitPort
  /** The trusted client address: `cloudflareClientIp` behind Cloudflare. Required with `rateLimit`. */
  clientIp?: ClientIpResolver
  /** Where the routes are mounted. Default: `/api/admin-kit`. */
  basePath?: string
}

const STATUS: Record<KitErrorStatus, ContentfulStatusCode> = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  TOO_MANY_REQUESTS: 429,
}

type Input = { ok: true; value: unknown } | { ok: false; error: KitError }

/** Every add-on input is a small JSON object; a larger body is refused. */
const MAX_BODY_BYTES = 1024 * 1024

/** The body as text, or null once it passes the cap: a chunked body has no Content-Length to trust. */
async function readCapped(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY_BYTES) return null
  if (!request.body) return ''
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY_BYTES) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(bytes)
}

/**
 * Reads the route input without throwing: a bad body is reported after the
 * rate limit, captcha and admin check, so it answers 429, 401 or 403 first.
 * A POST must say `application/json`: a cross-site form cannot send that
 * without a CORS preflight, so a cookie-authenticated operator cannot be made
 * to approve or reject from another site.
 */
async function inputOf(
  request: Request,
  route: { method: 'GET' | 'POST'; inputSource?: 'body' | 'query' },
  query: Record<string, string>,
): Promise<Input> {
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()
  if (route.method === 'POST' && type !== 'application/json') {
    return {
      ok: false,
      error: new KitError(
        'BAD_REQUEST',
        'UNSUPPORTED_MEDIA_TYPE',
        'Send the request body as application/json',
      ),
    }
  }
  const source = route.inputSource ?? (route.method === 'GET' ? 'query' : 'body')
  if (source === 'query') return { ok: true, value: query }
  const text = await readCapped(request)
  if (text === null) {
    return {
      ok: false,
      error: new KitError('BAD_REQUEST', 'BODY_TOO_LARGE', 'The request body is over 1 MB'),
    }
  }
  if (!text.trim()) return { ok: true, value: {} }
  try {
    return { ok: true, value: JSON.parse(text) as unknown }
  } catch {
    return {
      ok: false,
      error: new KitError('BAD_REQUEST', 'INVALID_JSON', 'The request body is not valid JSON'),
    }
  }
}

/**
 * A Hono app serving every route of `addons` under `basePath`. Mount it in a
 * Worker as `export default app`, or inside another app with `app.route('/', kit)`.
 * Errors answer `{ code, message, ...details }` with the matching status; a
 * 429 also sets `Retry-After`.
 *
 * Throws at construction when `rateLimit` has no `clientIp`, when two add-ons
 * share an id, or when two routes share a method and path.
 *
 * @experimental
 */
export function createHonoAdapter<Env extends object = object>(options: HonoAdapterOptions<Env>) {
  type Ctx = HonoKitCtx<Env>
  if (options.rateLimit && !options.clientIp) {
    throw new Error(
      'admin-kit: createHonoAdapter needs clientIp with rateLimit (cloudflareClientIp or trustedHeaderClientIp); ' +
        'without a trusted address every client would share one bucket',
    )
  }
  if (options.admin && isAccessConfig(options.admin)) assertValidAccess(options.admin)

  const { host } = options
  const siblings = new Map<string, AddonDefinition<Ctx>>()
  for (const addon of options.addons) {
    if (siblings.has(addon.id)) throw new Error(`admin-kit: add-on "${addon.id}" is mounted twice`)
    siblings.set(addon.id, addon)
  }
  for (const addon of options.addons) addon.wire?.(siblings)

  const runtime: KitRuntime<Ctx> = {
    identity: host,
    admin: options.admin ?? (roleAdminCheck() as AdminCheck<Ctx>),
    request: (ctx) => ctx.request,
    logger: (ctx) => host.logger(ctx),
    ...(options.captcha ? { captcha: options.captcha } : {}),
    ...(options.rateLimit ? { rateLimit: options.rateLimit } : {}),
    ...(options.clientIp ? { clientIp: options.clientIp } : {}),
  }

  const app = new Hono<{ Bindings: Env }>().basePath(options.basePath ?? '/api/admin-kit')
  const mounted = new Set<string>()
  for (const addon of options.addons) {
    for (const route of addon.routes) {
      const key = `${route.method} ${route.path}`
      if (mounted.has(key)) throw new Error(`admin-kit: two routes answer ${key}`)
      mounted.add(key)
      app.on(route.method, route.path, async (c) => {
        let executionCtx: Ctx['executionCtx']
        try {
          executionCtx = c.executionCtx
        } catch {
          // Outside a Worker (tests, Node) Hono has no execution context.
          executionCtx = undefined
        }
        const ctx: Ctx = { request: c.req.raw, env: c.env as Env, executionCtx }
        const input = await inputOf(c.req.raw, route, c.req.query())
        // A bad body still goes through the earlier checks, then fails in place of the handler.
        const target = input.ok
          ? route
          : {
              ...route,
              input: undefined,
              handler: async () => {
                throw input.error
              },
            }
        const output = await executeRoute(target, runtime, ctx, input.ok ? input.value : {})
        return c.json((output ?? null) as never)
      })
    }
  }

  app.onError((error, c) => {
    if (error instanceof KitError) {
      if (error.details?.retryAfter) c.header('Retry-After', error.details.retryAfter)
      return c.json(
        { ...error.details, code: error.code, message: error.message },
        STATUS[error.status],
      )
    }
    host
      .logger({ request: c.req.raw, env: c.env as Env, executionCtx: undefined })
      .error('admin-kit: route failed', error)
    return c.json({ code: 'INTERNAL_SERVER_ERROR', message: 'Internal server error' }, 500)
  })

  return app
}
