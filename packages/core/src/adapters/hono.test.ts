import { describe, expect, it, vi } from 'vitest'
import * as z from 'zod'
import { KitError } from '../host'
import type { AddonDefinition, IdentityPort, StorePort } from '../ports'
import { trustedHeaderClientIp } from '../identity'
import {
  cloudflareRateLimit,
  createHonoAdapter,
  honoHost,
  memoryRateLimit,
  type HonoKitCtx,
} from './hono'

type Ctx = HonoKitCtx<object>

const identity: IdentityPort<Ctx> = {
  id: 'header',
  getUser: async (ctx) => {
    const role = ctx.request.headers.get('x-role')
    return role ? { id: 'u1', email: 'u1@example.com', role } : null
  },
}
const store = { id: 'none', store: () => ({}) } as unknown as StorePort<Ctx>
const logger = { error: vi.fn(), warn: vi.fn() }
const host = honoHost({ store, identity, secret: 's'.repeat(32), logger })

const addon: AddonDefinition<Ctx> = {
  id: 'demo',
  models: [],
  routes: [
    {
      id: 'echo',
      method: 'GET',
      path: '/demo/echo',
      auth: 'public',
      input: z.object({ q: z.string() }),
      handler: async ({ input }) => input,
    },
    {
      id: 'conflict',
      method: 'POST',
      path: '/demo/conflict',
      auth: 'admin',
      input: z.object({}).strict(),
      handler: async () => {
        throw new KitError('CONFLICT', 'ENTRY_WRONG_STATUS', 'Entry is approved')
      },
    },
    {
      id: 'query-post',
      method: 'POST',
      path: '/demo/query-post',
      auth: 'public',
      inputSource: 'query',
      input: z.object({ q: z.string() }),
      handler: async ({ input }) => input,
    },
    {
      id: 'private',
      method: 'GET',
      path: '/demo/private',
      auth: 'admin',
      noStore: true,
      handler: async ({ request }) => {
        if (request?.headers.has('x-crash')) throw new Error('boom')
        return { ok: true }
      },
    },
    {
      id: 'crash',
      method: 'POST',
      path: '/demo/crash',
      auth: 'public',
      handler: async () => {
        throw new Error('secret database detail')
      },
    },
    {
      id: 'limited',
      method: 'POST',
      path: '/demo/limited',
      auth: 'public',
      rateLimit: { key: 'demo-limited', window: 60, max: 1 },
      handler: async () => ({ ok: true }),
    },
  ],
}

const app = createHonoAdapter({
  host,
  addons: [addon],
  rateLimit: memoryRateLimit(),
  clientIp: trustedHeaderClientIp('x-real-ip'),
  basePath: '/kit',
})

const post = (path: string, body: string, headers: Record<string, string> = {}) =>
  app.request(`/kit${path}`, {
    method: 'POST',
    body,
    headers: { 'content-type': 'application/json', ...headers },
  })

describe('createHonoAdapter', () => {
  it('validates GET input from the query string', async () => {
    const ok = await app.request('/kit/demo/echo?q=hi')
    expect(await ok.json()).toEqual({ q: 'hi' })
    const bad = await app.request('/kit/demo/echo')
    expect(bad.status).toBe(400)
    expect(await bad.json()).toMatchObject({ code: 'VALIDATION_ERROR' })
  })

  it('answers a KitError with its status and code, after the admin check', async () => {
    expect((await post('/demo/conflict', '{}')).status).toBe(401)
    expect((await post('/demo/conflict', '{}', { 'x-role': 'user' })).status).toBe(403)
    const conflict = await post('/demo/conflict', '{}', { 'x-role': 'admin' })
    expect(conflict.status).toBe(409)
    expect(await conflict.json()).toEqual({
      code: 'ENTRY_WRONG_STATUS',
      message: 'Entry is approved',
    })
  })

  it('reports a bad body only after the rate limit and the admin check', async () => {
    expect((await post('/demo/conflict', '{nope')).status).toBe(401)
    expect((await post('/demo/conflict', '{nope', { 'x-role': 'user' })).status).toBe(403)
    const malformed = await post('/demo/conflict', '{nope', { 'x-role': 'admin' })
    expect(malformed.status).toBe(400)
    expect(await malformed.json()).toMatchObject({ code: 'INVALID_JSON' })

    const ip = { 'x-real-ip': '192.0.2.9' }
    expect((await post('/demo/limited', '{nope', ip)).status).toBe(400)
    expect((await post('/demo/limited', '{nope', ip)).status).toBe(429)
  })

  it('refuses a declared body over 1 MB without reading it', async () => {
    const response = await post('/demo/conflict', '{}', {
      'x-role': 'admin',
      'content-length': String(2 * 1024 * 1024),
    })
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({ code: 'BODY_TOO_LARGE' })
    // A streamed body with no Content-Length is counted as it is read.
    const big = new TextEncoder().encode(`{"pad":"${'x'.repeat(1024 * 1024)}"}`)
    const streamed = await app.request('/kit/demo/conflict', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-role': 'admin' },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(big)
          controller.close()
        },
      }),
      duplex: 'half',
    } as RequestInit)
    expect(await streamed.json()).toMatchObject({ code: 'BODY_TOO_LARGE' })
  })

  it('reads the input where the route says, like the Better Auth transport', async () => {
    const response = await post('/demo/query-post?q=hi', '{"q":"ignored"}')
    expect(await response.json()).toEqual({ q: 'hi' })
    // Every POST must be JSON, even one that reads no body: the rule is what stops cross-site forms.
    const form = await post('/demo/query-post?q=hi', '', { 'content-type': 'text/plain' })
    expect(await form.json()).toMatchObject({ code: 'UNSUPPORTED_MEDIA_TYPE' })
  })

  it('refuses a POST that is not application/json, so a cross-site form cannot reach it', async () => {
    const form = await post('/demo/conflict', '{}', {
      'x-role': 'admin',
      'content-type': 'text/plain',
    })
    expect(form.status).toBe(400)
    expect(await form.json()).toMatchObject({ code: 'UNSUPPORTED_MEDIA_TYPE' })
    const charset = await post('/demo/conflict', '{}', {
      'x-role': 'admin',
      'content-type': 'Application/JSON; charset=utf-8',
    })
    expect(charset.status).toBe(409)
  })

  it('hides an unexpected error behind a 500 and logs it', async () => {
    const response = await post('/demo/crash', '')
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain('secret database detail')
    expect(logger.error).toHaveBeenCalledWith('admin-kit: route failed', expect.any(Error))
  })

  it('marks every answer of a noStore route as private, errors included', async () => {
    for (const [headers, status] of [
      [{ 'x-role': 'admin' }, 200],
      [{}, 401],
      [{ 'x-role': 'user' }, 403],
      [{ 'x-role': 'admin', 'x-crash': '1' }, 500],
    ] as const) {
      const response = await app.request('/kit/demo/private', { headers })
      expect(response.status).toBe(status)
      expect(response.headers.get('cache-control'), String(status)).toBe('private, no-store')
    }
  })

  it('sets Retry-After on a 429', async () => {
    expect((await post('/demo/limited', '', { 'x-real-ip': '192.0.2.1' })).status).toBe(200)
    const limited = await post('/demo/limited', '', { 'x-real-ip': '192.0.2.1' })
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
    expect(await limited.json()).toMatchObject({ code: 'RATE_LIMITED' })
  })

  it('answers 404 for a path no add-on serves, which the panel reads as not installed', async () => {
    const response = await app.request('/kit/features/list')
    expect(response.status).toBe(404)
  })

  it('answers 500 when the rate limiter fails, so a broken limiter never lets a request through', async () => {
    const failing = createHonoAdapter({
      host,
      addons: [addon],
      rateLimit: {
        id: 'broken',
        check: async () => {
          throw new Error('limiter down')
        },
      },
      clientIp: trustedHeaderClientIp('x-real-ip'),
      basePath: '/kit',
    })
    const response = await failing.request('/kit/demo/limited', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': '192.0.2.5' },
      body: '{}',
    })
    expect(response.status).toBe(500)
  })

  it('refuses a configuration that cannot work', () => {
    expect(() =>
      createHonoAdapter({ host, addons: [addon], rateLimit: memoryRateLimit() }),
    ).toThrow(/needs clientIp/)
    expect(() => createHonoAdapter({ host, addons: [addon, addon] })).toThrow(/mounted twice/)
    expect(() => createHonoAdapter({ host, addons: [addon, { ...addon, id: 'copy' }] })).toThrow(
      /two routes answer GET \/demo\/echo/,
    )
    expect(() => createHonoAdapter({ host, addons: [], admin: { policies: [] } })).toThrow(
      /policies is empty/,
    )
  })

  it('keeps the store transaction on the host', async () => {
    let calls = 0
    const transaction = <T>(ctx: Ctx, work: (tx: Ctx) => Promise<T>) => {
      calls += 1
      return work(ctx)
    }
    const withTx = honoHost({ store: { ...store, transaction }, identity, secret: 's'.repeat(32) })
    expect(await withTx.transaction!({} as Ctx, async () => 'done')).toBe('done')
    expect(calls).toBe(1)
    expect(host.transaction).toBeUndefined()
  })

  it('refuses a short secret when a token is signed', () => {
    const weak = honoHost({ store, identity, secret: 'short' })
    expect(() => weak.secret({} as Ctx)).toThrow(/at least 32 characters/)
  })
})

describe('permissions on the Hono transport', () => {
  const handler = vi.fn(async () => ({ ok: true }))
  const guarded = createHonoAdapter({
    host,
    addons: [
      {
        id: 'demo',
        models: [],
        routes: [
          {
            id: 'decide',
            method: 'POST',
            path: '/demo/decide',
            auth: 'admin',
            operation: 'waitlist.decide',
            input: z.object({ id: z.string() }),
            handler,
          },
          { id: 'unmapped', method: 'POST', path: '/demo/unmapped', auth: 'admin', handler },
        ],
      },
    ],
    permissions: { admin: ['waitlist.decide'], user: ['waitlist.read'] },
    admin: () => true,
    basePath: '/kit',
  })
  const send = async (path: string, body: string, role: string) => {
    const response = await guarded.request(`/kit${path}`, {
      method: 'POST',
      body,
      headers: { 'content-type': 'application/json', 'x-role': role },
    })
    return { status: response.status, body: (await response.json()) as any }
  }

  it('denies before the handler, after a bad body and on a route without an operation', async () => {
    expect(await send('/demo/decide', '{"id":"1"}', 'user')).toMatchObject({
      status: 403,
      body: { code: 'OPERATION_DENIED' },
    })
    expect((await send('/demo/decide', 'not json', 'user')).status).toBe(400)
    expect((await send('/demo/unmapped', '{}', 'admin')).status).toBe(403)
    expect(handler).not.toHaveBeenCalled()
    expect((await send('/demo/decide', '{"id":"1"}', 'admin')).status).toBe(200)
    expect(handler).toHaveBeenCalledTimes(1)
  })

  it('refuses a malformed map when it is built', () => {
    expect(() => createHonoAdapter({ host, addons: [addon], permissions: {} })).toThrow(
      /at least one role/,
    )
  })
})

describe('rate limiters', () => {
  it('memoryRateLimit counts per key and resets after the window', async () => {
    let now = 0
    const limiter = memoryRateLimit({ now: () => now })
    const hit = () => limiter.check({ key: 'k:1', window: 10, max: 2 })
    expect((await hit()).allowed).toBe(true)
    expect(await hit()).toMatchObject({ allowed: true, remaining: 0 })
    expect(await hit()).toMatchObject({ allowed: false, resetAt: 10_000 })
    expect((await limiter.check({ key: 'k:2', window: 10, max: 2 })).allowed).toBe(true)
    now = 10_000
    expect((await hit()).allowed).toBe(true)
  })

  it('memoryRateLimit drops the oldest window past 10,000 keys', async () => {
    const limiter = memoryRateLimit({ now: () => 0 })
    const hit = (key: string) => limiter.check({ key, window: 60, max: 1 })
    expect((await hit('first')).allowed).toBe(true)
    expect((await hit('first')).allowed).toBe(false)
    for (let i = 0; i < 10_000; i += 1) await hit(`k:${i}`)
    // `first` was the oldest, so it was dropped and counts from zero again.
    expect((await hit('first')).allowed).toBe(true)
    expect((await hit('k:9999')).allowed).toBe(false)
  })

  it('cloudflareRateLimit picks the binding by route key, IPv6 address included', async () => {
    const join = { limit: vi.fn(async () => ({ success: false })) }
    const limiter = cloudflareRateLimit((routeKey) => {
      expect(routeKey).toBe('waitlist-join')
      return join
    })
    const hit = await limiter.check({ key: 'waitlist-join:2001:db8::1', window: 60, max: 5 })
    expect(hit.allowed).toBe(false)
    expect(join.limit).toHaveBeenCalledWith({ key: 'waitlist-join:2001:db8::1' })
  })

  it('cloudflareRateLimit resets after the binding period when it is given', async () => {
    const binding = { limit: async () => ({ success: false }) }
    const before = Date.now()
    const hit = await cloudflareRateLimit(binding, { period: 10 }).check({
      key: 'waitlist-join:192.0.2.1',
      window: 3600,
      max: 5,
    })
    expect(hit.resetAt - before).toBeGreaterThanOrEqual(10_000)
    expect(hit.resetAt - before).toBeLessThan(60_000)
  })
})
