import * as z from 'zod'
import { describe, expect, it, vi } from 'vitest'
import { KitError, type HostAdapter, type HostUser, type RecordStore } from './host'
import {
  cloudflareClientIp,
  composeIdentity,
  trustedHeaderClientIp,
  withIdentity,
} from './identity'
import { policies } from './policies'
import type { CaptchaPort, IdentityPort, KitRuntime, RateLimitPort, RouteDefinition } from './ports'
import { executeRoute } from './router'

type Ctx = { request: Request | null }

const admin: HostUser = { id: 'u-admin', email: 'admin@example.com', role: 'admin' }
const member: HostUser = { id: 'u-member', email: 'member@example.com', role: 'user' }

const silent = { error: () => {}, warn: () => {} }

function identityOf(user: HostUser | null, id = 'fixed'): IdentityPort<Ctx> {
  return { id, getUser: vi.fn(async () => user) }
}

function runtime(overrides: Partial<KitRuntime<Ctx>> = {}): KitRuntime<Ctx> {
  return {
    identity: identityOf(admin),
    admin: ({ user }) => user.role === 'admin',
    request: (ctx) => ctx.request,
    logger: () => silent,
    ...overrides,
  }
}

function request(headers: Record<string, string> = {}) {
  return new Request('https://app.example.com/api/admin-kit/x', { method: 'POST', headers })
}

/** Records the order the steps ran in. */
function tracedRoute(
  steps: string[],
  overrides: Partial<RouteDefinition<Ctx, { email: string }, string>> = {},
): RouteDefinition<Ctx, { email: string }, string> {
  return {
    id: 'demoJoin',
    method: 'POST',
    path: '/demo/join',
    auth: 'public',
    input: z.strictObject({ email: z.email() }),
    async handler({ input }) {
      steps.push('handler')
      return `joined ${input.email}`
    },
    ...overrides,
  }
}

function denyingLimiter(steps: string[]): RateLimitPort {
  return {
    id: 'deny',
    check: async () => {
      steps.push('rateLimit')
      return { allowed: false, remaining: 0, resetAt: Date.now() + 30_000 }
    },
  }
}

function captchaOf(steps: string[], ok: boolean): CaptchaPort {
  return {
    id: 'test',
    verify: vi.fn(async () => {
      steps.push('captcha')
      return ok ? ({ ok: true } as const) : ({ ok: false, code: 'bad' } as const)
    }),
  }
}

async function failure(promise: Promise<unknown>): Promise<KitError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof KitError) return error
    throw error
  }
  throw new Error('expected a KitError')
}

describe('executeRoute', () => {
  it('runs the handler with the validated input', async () => {
    const steps: string[] = []
    const out = await executeRoute(
      tracedRoute(steps),
      runtime(),
      { request: request() },
      { email: 'ada@example.com' },
    )
    expect(out).toBe('joined ada@example.com')
    expect(steps).toEqual(['handler'])
  })

  it('answers 429 before verifying captcha or running the handler', async () => {
    const steps: string[] = []
    const captcha = captchaOf(steps, true)
    const error = await failure(
      executeRoute(
        tracedRoute(steps, { captcha: true, rateLimit: { key: 'join', window: 60, max: 1 } }),
        runtime({ rateLimit: denyingLimiter(steps), clientIp: cloudflareClientIp, captcha }),
        { request: request({ 'x-captcha-response': 'token' }) },
        { email: 'ada@example.com' },
      ),
    )
    expect(error.status).toBe('TOO_MANY_REQUESTS')
    expect(error.code).toBe('RATE_LIMITED')
    expect(Number(error.details?.retryAfter)).toBeGreaterThan(0)
    expect(steps).toEqual(['rateLimit'])
  })

  it('keys the limit on the trusted client address, not on x-forwarded-for', async () => {
    const keys: string[] = []
    const limiter: RateLimitPort = {
      id: 'record',
      check: async ({ key }) => {
        keys.push(key)
        return { allowed: true, remaining: 1, resetAt: Date.now() }
      },
    }
    const route = tracedRoute([], { rateLimit: { key: 'join', window: 60, max: 5 } })
    const rt = runtime({ rateLimit: limiter, clientIp: cloudflareClientIp })
    await executeRoute(
      route,
      rt,
      { request: request({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '1.1.1.1' }) },
      { email: 'a@example.com' },
    )
    await executeRoute(
      route,
      rt,
      { request: request({ 'x-forwarded-for': '2.2.2.2' }) },
      { email: 'a@example.com' },
    )
    expect(keys).toEqual(['join:203.0.113.7', 'join:unknown'])
  })

  it('refuses a rate limiter without a client address resolver', async () => {
    await expect(
      executeRoute(
        tracedRoute([], { rateLimit: { key: 'join', window: 60, max: 5 } }),
        runtime({ rateLimit: denyingLimiter([]) }),
        { request: request() },
        { email: 'a@example.com' },
      ),
    ).rejects.toThrow(/clientIp/)
  })

  it('skips the limiter when the transport already enforced it', async () => {
    const steps: string[] = []
    await executeRoute(
      tracedRoute(steps, { rateLimit: { key: 'join', window: 60, max: 1 } }),
      runtime({ rateLimit: denyingLimiter(steps), clientIp: cloudflareClientIp }),
      { request: request() },
      { email: 'a@example.com' },
      { rateLimitHandled: true },
    )
    expect(steps).toEqual(['handler'])
  })

  it('verifies captcha before the handler, from the header first', async () => {
    const steps: string[] = []
    const captcha = captchaOf(steps, true)
    await executeRoute(
      tracedRoute(steps, { captcha: true }),
      runtime({ captcha, clientIp: cloudflareClientIp }),
      {
        request: request({
          'x-captcha-response': 'from-header',
          'cf-connecting-ip': '203.0.113.9',
        }),
      },
      { email: 'a@example.com', captchaToken: 'from-body' },
    )
    expect(steps).toEqual(['captcha', 'handler'])
    expect(captcha.verify).toHaveBeenCalledWith(
      expect.objectContaining({ token: 'from-header', remoteIp: '203.0.113.9' }),
    )
  })

  it('takes the token from the body and strips it before strict validation', async () => {
    const steps: string[] = []
    const captcha = captchaOf(steps, true)
    const out = await executeRoute(
      tracedRoute(steps, { captcha: true }),
      runtime({ captcha }),
      { request: request() },
      { email: 'a@example.com', captchaToken: 'from-body' },
    )
    expect(out).toBe('joined a@example.com')
    expect(captcha.verify).toHaveBeenCalledWith(expect.objectContaining({ token: 'from-body' }))
  })

  it('answers 400 CAPTCHA_REQUIRED without a token and 403 CAPTCHA_FAILED on a bad one', async () => {
    const steps: string[] = []
    const missing = await failure(
      executeRoute(
        tracedRoute(steps, { captcha: true }),
        runtime({ captcha: captchaOf(steps, true) }),
        { request: request() },
        { email: 'a@example.com' },
      ),
    )
    expect([missing.status, missing.code]).toEqual(['BAD_REQUEST', 'CAPTCHA_REQUIRED'])

    const failed = await failure(
      executeRoute(
        tracedRoute(steps, { captcha: true }),
        runtime({ captcha: captchaOf(steps, false) }),
        { request: request({ 'x-captcha-response': 'nope' }) },
        { email: 'a@example.com' },
      ),
    )
    expect([failed.status, failed.code]).toEqual(['FORBIDDEN', 'CAPTCHA_FAILED'])
    expect(steps).toEqual(['captcha'])
  })

  it('fails closed when the captcha provider throws', async () => {
    const captcha: CaptchaPort = {
      id: 'down',
      verify: async () => {
        throw new Error('network')
      },
    }
    const error = await failure(
      executeRoute(
        tracedRoute([], { captcha: true }),
        runtime({ captcha }),
        { request: request({ 'x-captcha-response': 't' }) },
        { email: 'a@example.com' },
      ),
    )
    expect(error.code).toBe('CAPTCHA_FAILED')
  })

  it('neither requires nor redeems a token with a passthrough provider', async () => {
    const steps: string[] = []
    const captcha = { ...captchaOf(steps, false), passthrough: true }
    await executeRoute(
      tracedRoute(steps, { captcha: true }),
      runtime({ captcha }),
      { request: request() },
      { email: 'a@example.com', captchaToken: 'already-checked' },
    )
    expect(steps).toEqual(['handler'])
  })

  it('answers 401 before 403 on admin routes, and 403 for a non-admin', async () => {
    const route = tracedRoute([], { auth: 'admin' })
    const anonymous = await failure(
      executeRoute(route, runtime({ identity: identityOf(null) }), { request: request() }, {}),
    )
    expect([anonymous.status, anonymous.code]).toEqual(['UNAUTHORIZED', 'UNAUTHORIZED'])

    const notAdmin = await failure(
      executeRoute(route, runtime({ identity: identityOf(member) }), { request: request() }, {}),
    )
    expect([notAdmin.status, notAdmin.code]).toEqual(['FORBIDDEN', 'NOT_AN_ADMIN'])
  })

  it('never lets a machine act as the signed-in user', async () => {
    const machine: HostUser = { ...admin, id: 'token:ops', machine: true }
    const run = async (auth: 'admin' | 'user' | 'optional-user') => {
      const seen: (HostUser | null)[] = []
      const route = tracedRoute([], {
        auth,
        async handler({ user }) {
          seen.push(user)
          return 'ran'
        },
      })
      const rt = runtime({ identity: identityOf(machine) })
      const result = await executeRoute(
        route,
        rt,
        { request: request() },
        { email: 'a@x.io' },
      ).catch((error: KitError) => error.status)
      return { result, seen }
    }

    expect(await run('user')).toEqual({ result: 'UNAUTHORIZED', seen: [] })
    expect(await run('optional-user')).toEqual({ result: 'ran', seen: [null] })
    expect(await run('admin')).toEqual({ result: 'ran', seen: [machine] })
  })

  it('checks auth before validating the input', async () => {
    const steps: string[] = []
    const error = await failure(
      executeRoute(
        tracedRoute(steps, { auth: 'admin' }),
        runtime({ identity: identityOf(null) }),
        { request: request() },
        { email: 'not-an-email' },
      ),
    )
    expect(error.status).toBe('UNAUTHORIZED')
  })

  it('runs the access policy chain on admin routes, with the denying policy', async () => {
    const route = tracedRoute([], { auth: 'admin' })
    const rt = runtime({
      admin: {
        mode: 'all',
        policies: [policies.role(['admin']), policies.emailDomains(['corp.example'])],
      },
    })
    const error = await failure(executeRoute(route, rt, { request: request() }, {}))
    expect([error.status, error.code, error.details?.policy]).toEqual([
      'FORBIDDEN',
      'POLICY_DENIED',
      'email-domains',
    ])
  })

  it('asks the identity for an authoritative user on admin routes only', async () => {
    const identity = identityOf(admin)
    await executeRoute(
      tracedRoute([], { auth: 'admin', input: undefined }),
      runtime({ identity }),
      { request: request() },
      {},
    )
    await executeRoute(
      tracedRoute([], { auth: 'user', input: undefined }),
      runtime({ identity }),
      { request: request() },
      {},
    )
    expect(vi.mocked(identity.getUser).mock.calls.map(([, options]) => options)).toEqual([
      { authoritative: true },
      undefined,
    ])
  })

  it('needs a user on user routes, resolves one on optional-user, and skips it on public', async () => {
    const seen: (HostUser | null)[] = []
    const route = (auth: RouteDefinition<Ctx>['auth']): RouteDefinition<Ctx, unknown, null> => ({
      id: auth,
      method: 'GET',
      path: `/${auth}`,
      auth,
      handler: async ({ user }) => {
        seen.push(user)
        return null
      },
    })
    const signedOut = identityOf(null)
    const error = await failure(
      executeRoute(route('user'), runtime({ identity: signedOut }), { request: null }, {}),
    )
    expect(error.status).toBe('UNAUTHORIZED')

    await executeRoute(
      route('optional-user'),
      runtime({ identity: signedOut }),
      { request: null },
      {},
    )
    await executeRoute(route('optional-user'), runtime(), { request: null }, {})
    const publicIdentity = identityOf(admin)
    await executeRoute(
      route('public'),
      runtime({ identity: publicIdentity }),
      { request: null },
      {},
    )
    expect(seen).toEqual([null, admin, null])
    expect(publicIdentity.getUser).not.toHaveBeenCalled()
  })

  it('answers 400 VALIDATION_ERROR with the first issue', async () => {
    const error = await failure(
      executeRoute(tracedRoute([]), runtime(), { request: request() }, { email: 'nope' }),
    )
    expect([error.status, error.code]).toEqual(['BAD_REQUEST', 'VALIDATION_ERROR'])
    expect(error.message).toMatch(/^\[email\] /)
  })

  it('trusts the transport validation when told to', async () => {
    const out = await executeRoute(
      tracedRoute([]),
      runtime(),
      { request: request() },
      { email: 'already-parsed' },
      { inputValidated: true },
    )
    expect(out).toBe('joined already-parsed')
  })
})

describe('composeIdentity', () => {
  it('returns the first provider that knows the caller', async () => {
    const first = identityOf(null, 'edge')
    const second = identityOf(member, 'session')
    const third = identityOf(admin, 'never')
    const identity = composeIdentity([first, second, third])
    expect(identity.id).toBe('compose(edge,session,never)')
    expect(await identity.getUser({ request: null }, { authoritative: true })).toBe(member)
    expect(first.getUser).toHaveBeenCalledWith({ request: null }, { authoritative: true })
    expect(third.getUser).not.toHaveBeenCalled()
  })

  it('returns null when no provider knows the caller', async () => {
    const identity = composeIdentity([identityOf(null), identityOf(null)])
    expect(await identity.getUser({ request: null })).toBeNull()
  })

  it('refuses an empty list', () => {
    expect(() => composeIdentity([])).toThrow(/at least one/)
  })

  it('offers only the lookups some provider has, falling through on a miss', async () => {
    const ada = { id: 'u1', email: 'ada@example.com', name: 'Ada' }
    const bob = { id: 'u2', email: 'bob@example.com', name: null }
    const edge: IdentityPort<Ctx> = {
      id: 'edge',
      getUser: async () => null,
      findUserById: async (_, id) => (id === 'u1' ? ada : null),
      findUsersByIds: async (_, ids) => (ids.includes('u1') ? [ada] : []),
    }
    const session: IdentityPort<Ctx> = {
      id: 'session',
      getUser: async () => null,
      findUserById: async (_, id) => (id === 'u2' ? bob : null),
      findUsersByIds: vi.fn(async (_, ids: readonly string[]) =>
        [ada, bob].filter((user) => ids.includes(user.id)),
      ),
    }
    const identity = composeIdentity([edge, session])
    expect(identity.findUserByEmail).toBeUndefined()
    expect(await identity.findUserById!({ request: null }, 'u2')).toEqual(bob)
    expect(await identity.findUserById!({ request: null }, 'u3')).toBeNull()
    expect(await identity.findUsersByIds!({ request: null }, ['u1', 'u2', 'u1'])).toEqual([
      ada,
      bob,
    ])
    // The second provider is only asked for what the first did not find.
    expect(session.findUsersByIds).toHaveBeenCalledWith({ request: null }, ['u2'])
    expect(identity.searchUsers).toBeUndefined()
  })

  it('merges the people each provider finds, without repeats and up to the limit', async () => {
    const person = (id: string) => ({ id, email: `${id}@example.com`, name: null })
    const finds = (id: string, ids: string[]): IdentityPort<Ctx> => ({
      id,
      getUser: async () => null,
      searchUsers: vi.fn(async () => ids.map(person)),
    })
    const last = finds('last', ['u4'])
    const identity = composeIdentity([
      finds('a', ['u1', 'u2']),
      finds('b', ['u2', 'u3', 'u5']),
      last,
    ])
    const found = await identity.searchUsers!({ request: null }, 'example', 3)
    expect(found.map((user) => user.id)).toEqual(['u1', 'u2', 'u3'])
    expect(last.searchUsers).not.toHaveBeenCalled()
  })
})

describe('withIdentity', () => {
  it('keeps the host store and secret and swaps the caller', async () => {
    const store = {} as RecordStore<unknown>
    const host: HostAdapter<Ctx> = {
      id: 'host',
      store: <Row>() => store as RecordStore<Row>,
      getUser: async () => member,
      findUserById: async () => ({ id: 'from-host', email: 'h@example.com', name: null }),
      secret: () => 'secret',
      request: (ctx) => ctx.request,
      logger: () => silent,
    }
    const swapped = withIdentity(host, identityOf(admin, 'edge'))
    expect(await swapped.getUser({ request: null })).toBe(admin)
    expect(swapped.store({ request: null }, 'waitlistEntry')).toBe(store)
    expect(swapped.secret({ request: null })).toBe('secret')
    // The identity has no directory, so the add-ons use their own fallback.
    expect(swapped.findUserById).toBeUndefined()
  })
})

const at = (headers: Record<string, string>) => new Request('https://x.test', { headers })

describe('client address resolvers', () => {
  it('reads cf-connecting-ip and ignores x-forwarded-for', () => {
    expect(cloudflareClientIp(at({ 'cf-connecting-ip': '203.0.113.1' }))).toBe('203.0.113.1')
    expect(cloudflareClientIp(at({ 'x-forwarded-for': '203.0.113.1' }))).toBeNull()
  })

  it('accepts a proxy header the host overwrites, like x-real-ip', () => {
    expect(trustedHeaderClientIp('X-Real-IP')(at({ 'x-real-ip': '198.51.100.4' }))).toBe(
      '198.51.100.4',
    )
  })

  it('treats a list as absent: something upstream appended to it', () => {
    expect(
      trustedHeaderClientIp('x-client-ip')(at({ 'x-client-ip': '1.1.1.1, 2.2.2.2' })),
    ).toBeNull()
  })

  it.each(['x-forwarded-for', 'Forwarded', ' '])('refuses the header %j', (name) => {
    expect(() => trustedHeaderClientIp(name)).toThrow()
  })
})
