/**
 * The route runner every transport shares, so rate limits, captcha, the admin
 * policy chain and input validation behave the same on every host.
 *
 * @experimental
 */

import { KitError, requireAdmin, type HostUser } from './host'
import { type Can, isPermitted, OPERATION_DENIED } from './permissions'
import type { KitRuntime, RouteDefinition, StandardSchemaV1 } from './ports'

/** @experimental */
export type ExecuteRouteOptions = {
  /**
   * The transport already validated the input with `route.input` (Better
   * Auth does, before the handler runs). The router then skips validation and
   * uses `rawInput` as the parsed input.
   */
  inputValidated?: boolean
  /** The transport already enforced `route.rateLimit` (Better Auth's limiter does). */
  rateLimitHandled?: boolean
}

/** The `Cache-Control` of a `noStore` route. */
export const NO_STORE = 'private, no-store'

const DEFAULT_CAPTCHA_HEADER = 'x-captcha-response'
const DEFAULT_CAPTCHA_FIELD = 'captchaToken'

/**
 * Runs one route, in this order:
 * 1. Rate limit, when the runtime has a limiter and the route a limit (429).
 * 2. Captcha, when the route asks for it and the runtime has a provider (400 / 403).
 * 3. Auth: `admin` runs the admin check or policy chain (401 / 403), `user`
 *    needs a person (401), `optional-user` resolves one, `public` skips it.
 *    A `machine` caller is not a person on either user kind.
 * 4. Input validation with the route's Standard Schema (400).
 * 5. Permissions, when a map is configured and the route names an operation
 *    (403 `OPERATION_DENIED`).
 * 6. The handler.
 *
 * A failure is a `KitError`; the transport turns it into its HTTP response.
 *
 * @experimental
 */
export async function executeRoute<Ctx, Input, Output>(
  route: RouteDefinition<Ctx, Input, Output>,
  runtime: KitRuntime<Ctx>,
  ctx: Ctx,
  rawInput: unknown,
  options: ExecuteRouteOptions = {},
): Promise<Output> {
  const request = runtime.request(ctx)

  if (route.rateLimit && runtime.rateLimit && !options.rateLimitHandled) {
    if (!runtime.clientIp) {
      throw new Error(
        'admin-kit: a rate limiter needs a clientIp resolver (cloudflareClientIp or trustedHeaderClientIp)',
      )
    }
    // No trusted address: every such request shares one bucket, so a client
    // that strips the header is limited harder, never exempted.
    const ip = (request && runtime.clientIp(request)) || 'unknown'
    const hit = await runtime.rateLimit.check({
      key: `${route.rateLimit.key}:${ip}`,
      window: route.rateLimit.window,
      max: route.rateLimit.max,
    })
    if (!hit.allowed) {
      throw new KitError('TOO_MANY_REQUESTS', 'RATE_LIMITED', 'Too many requests', {
        retryAfter: String(Math.max(0, Math.ceil((hit.resetAt - Date.now()) / 1000))),
      })
    }
  }

  let input = rawInput
  const captcha = runtime.captcha
  if (route.captcha && captcha) {
    const field = captcha.bodyField ?? DEFAULT_CAPTCHA_FIELD
    const fromBody = takeField(input, field)
    // The token is not part of the route's input: drop it before a strict
    // schema sees an unknown key.
    input = fromBody.rest
    if (!captcha.passthrough) {
      const header = request?.headers.get(captcha.headerName ?? DEFAULT_CAPTCHA_HEADER)
      const token = header || fromBody.value
      if (!token || !request) {
        throw new KitError('BAD_REQUEST', 'CAPTCHA_REQUIRED', 'Captcha verification is required')
      }
      let result: Awaited<ReturnType<typeof captcha.verify>>
      try {
        result = await captcha.verify({
          token,
          remoteIp: runtime.clientIp ? runtime.clientIp(request) : null,
          request,
        })
      } catch (error) {
        // A provider outage fails closed.
        runtime.logger(ctx).warn('admin-kit: captcha verification failed', error)
        result = { ok: false, code: 'verify-error' }
      }
      if (!result.ok) {
        throw new KitError('FORBIDDEN', 'CAPTCHA_FAILED', 'Captcha verification failed')
      }
    }
  }

  let user: HostUser | null = null
  if (route.auth === 'admin') {
    user = await requireAdmin(
      {
        getUser: (c, o) => runtime.identity.getUser(c, o),
        request: runtime.request,
        logger: runtime.logger,
      },
      ctx,
      runtime.admin,
    )
  } else if (route.auth === 'user' || route.auth === 'optional-user') {
    const caller = await runtime.identity.getUser(ctx)
    // A machine token must not create rows or fire hooks as an end user.
    user = caller?.machine ? null : caller
    if (!user && route.auth === 'user') {
      throw new KitError('UNAUTHORIZED', 'UNAUTHORIZED', 'Sign in to continue')
    }
  }

  const parsed =
    route.input && !options.inputValidated ? await validate(route.input, input) : (input as Input)

  // After validation, before the handler: no target is looked up for a denied caller.
  const { permissions } = runtime
  let can: Can | undefined
  if (permissions && route.auth === 'admin') {
    const caller = user as HostUser
    can = (operation) => isPermitted(permissions, caller, operation)
    const needed = typeof route.operation === 'function' ? route.operation(parsed) : route.operation
    if (!needed || !can(needed)) {
      throw new KitError(
        'FORBIDDEN',
        OPERATION_DENIED,
        needed ? `Your role does not allow ${needed}` : 'Your role does not allow this',
      )
    }
  }

  return route.handler({ ctx, input: parsed, user, request, ...(can ? { can } : {}) })
}

/** Validates with a Standard Schema; the first issue becomes the 400 message. */
export async function validate<Output>(
  schema: StandardSchemaV1<unknown, Output>,
  value: unknown,
): Promise<Output> {
  const result = await schema['~standard'].validate(value)
  if (result.issues) {
    const [first] = result.issues
    const path = first?.path
      ?.map((segment) => (typeof segment === 'object' ? segment.key : segment))
      .map(String)
      .join('.')
    const message = first ? (path ? `[${path}] ${first.message}` : first.message) : 'Invalid input'
    throw new KitError('BAD_REQUEST', 'VALIDATION_ERROR', message)
  }
  return result.value
}

function takeField(input: unknown, field: string): { value: string | null; rest: unknown } {
  if (!input || typeof input !== 'object' || Array.isArray(input) || !(field in input)) {
    return { value: null, rest: input }
  }
  const { [field]: value, ...rest } = input as Record<string, unknown>
  return { value: typeof value === 'string' && value ? value : null, rest }
}
