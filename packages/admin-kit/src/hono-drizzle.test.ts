import { cloudflareClientIp } from '@admin-kit/core'
import { createHttpClient } from '@admin-kit/core/client'
import { cloudflareAccessIdentity } from '@admin-kit/core/adapters/cloudflare-access'
import {
  createDrizzleStore,
  defineDrizzleSqliteTables,
  sqliteMigrationSql,
} from '@admin-kit/core/adapters/drizzle'
import { createHonoAdapter, honoHost, memoryRateLimit } from '@admin-kit/core/adapters/hono'
import { testCaptcha } from '@admin-kit/core/providers/captcha'
import { memoryEmail } from '@admin-kit/core/providers/email'
import { createEarlyAccessApi } from '@admin-kit/early-access/client'
import {
  buildModels as earlyAccessModels,
  earlyAccessDefinition,
} from '@admin-kit/early-access/definition'
import { createWaitlistApi } from '@admin-kit/waitlist/client'
import { buildModels as waitlistModels, waitlistDefinition } from '@admin-kit/waitlist/definition'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { describe, expect, it, vi } from 'vitest'

// A host on another stack: Hono routes, Drizzle on SQLite (D1 in production),
// Cloudflare Access for identity, and the kit's email, captcha and rate-limit
// providers. Importing any Better Auth entry the kit's sources use fails the
// file; exports.test.ts blocks the whole package for the built bundle.

// Under `isolate: false` a source module that an earlier file already imported is
// reused, and its imports never reach the mocks below. Runs before the imports.
vi.hoisted(() => {
  vi.resetModules()
})
vi.mock('better-auth', () => {
  throw new Error('better-auth was loaded on a host without Better Auth')
})
vi.mock('better-auth/api', () => {
  throw new Error('better-auth/api was loaded on a host without Better Auth')
})
vi.mock('better-auth/db', () => {
  throw new Error('better-auth/db was loaded on a host without Better Auth')
})
vi.mock('better-auth/db/migration', () => {
  throw new Error('better-auth/db/migration was loaded on a host without Better Auth')
})
vi.mock('better-auth/plugins', () => {
  throw new Error('better-auth/plugins was loaded on a host without Better Auth')
})
vi.mock('better-auth/adapters/drizzle', () => {
  throw new Error('better-auth/adapters/drizzle was loaded on a host without Better Auth')
})
vi.mock('better-auth/client/plugins', () => {
  throw new Error('better-auth/client/plugins was loaded on a host without Better Auth')
})
vi.mock('better-auth/react', () => {
  throw new Error('better-auth/react was loaded on a host without Better Auth')
})

const TEAM = 'https://example.cloudflareaccess.com'
const AUD = 'aud-tag-1'
const encoder = new TextEncoder()

function base64Url(bytes: Uint8Array | string) {
  const data = typeof bytes === 'string' ? encoder.encode(bytes) : bytes
  let binary = ''
  for (const byte of data) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** A signing key, its JWKS, and a signer for Access tokens. */
async function accessIssuer() {
  const pair = (await crypto.subtle.generateKey(
    {
      name: 'RSASSA-PKCS1-v1_5',
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: 'SHA-256',
    },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const jwk = await crypto.subtle.exportKey('jwk', pair.publicKey)
  const certs = { keys: [{ kid: 'k1', kty: 'RSA', n: jwk.n, e: jwk.e }] }
  const sign = async (claims: Record<string, unknown>) => {
    const head = base64Url(JSON.stringify({ alg: 'RS256', kid: 'k1', typ: 'JWT' }))
    const body = base64Url(JSON.stringify(claims))
    const signature = await crypto.subtle.sign(
      'RSASSA-PKCS1-v1_5',
      pair.privateKey,
      encoder.encode(`${head}.${body}`),
    )
    return `${head}.${body}.${base64Url(new Uint8Array(signature))}`
  }
  return { certs, sign }
}

async function setup() {
  const issuer = await accessIssuer()
  const now = Math.floor(Date.now() / 1000)
  const operatorToken = await issuer.sign({
    iss: TEAM,
    aud: [AUD],
    sub: 'access-ops-1',
    email: 'ops@example.com',
    iat: now - 10,
    exp: now + 3600,
    groups: ['operators'],
  })

  const client = createClient({ url: ':memory:' })
  const email = memoryEmail()
  const captcha = testCaptcha((input) => input.token === 'good-token')
  let failNextApprove = true
  const onApprove = vi.fn(async ({ entry }, ctx) => {
    if (failNextApprove) {
      failNextApprove = false
      throw new Error('invite service down')
    }
    await ctx.email!.send({
      to: entry.email,
      from: 'team@example.com',
      subject: 'You are in',
      text: 'Welcome aboard.',
    })
    await ctx.patch({ inviteSentAt: new Date() })
  })

  const identity = cloudflareAccessIdentity({
    teamDomain: TEAM,
    aud: AUD,
    fetch: async () => new Response(JSON.stringify(issuer.certs)),
    mapUser: (claims) => ({
      role: (claims.groups as string[]).includes('operators') ? 'admin' : null,
    }),
  })

  // One set of models gives the database its SQL and the store its tables.
  const additionalFields = { inviteSentAt: { type: 'date', input: false } } as const
  const models = [...waitlistModels(additionalFields), ...earlyAccessModels({})]
  for (const statement of sqliteMigrationSql(models)) await client.execute(statement)
  const host = honoHost({
    store: createDrizzleStore({ db: drizzle(client), tables: defineDrizzleSqliteTables(models) }),
    identity,
    secret: 'a-test-secret-that-is-at-least-32-chars',
    logger: { error: vi.fn(), warn: vi.fn() },
  })
  const waitlist = waitlistDefinition({
    host,
    email,
    additionalFields,
    maxBatchSize: 10,
    hooks: { onApprove },
  })
  const earlyAccess = earlyAccessDefinition({ host, features: ['beta-dashboard'] })

  const app = createHonoAdapter({
    host,
    addons: [waitlist, earlyAccess],
    captcha,
    rateLimit: memoryRateLimit(),
    clientIp: cloudflareClientIp,
  })

  /** The kit's browser clients, calling the app as a given client address and Access user. */
  const as = (headers: { ip: string; token?: string; forwardedFor?: string }) => {
    const http = createHttpClient({
      baseURL: 'http://kit.test',
      basePath: '/api/admin-kit',
      fetch: (url, init) =>
        app.request(url, {
          ...init,
          headers: {
            ...(init?.headers as Record<string, string>),
            'cf-connecting-ip': headers.ip,
            ...(headers.token ? { 'cf-access-jwt-assertion': headers.token } : {}),
            ...(headers.forwardedFor ? { 'x-forwarded-for': headers.forwardedFor } : {}),
          },
        }),
    })
    return { waitlist: createWaitlistApi(http), earlyAccess: createEarlyAccessApi(http) }
  }

  return { as, operatorToken, email, captcha, onApprove, client }
}

describe('waitlist and early access on Hono + Drizzle + Cloudflare Access, without Better Auth', () => {
  it('runs the whole lifecycle through the kit clients', async () => {
    const { as, operatorToken, email, client } = await setup()
    const visitor = as({ ip: '203.0.113.1' })

    // 1. Captcha: missing is 400, wrong is 403, right joins.
    expect((await visitor.waitlist.join({ email: 'ada@example.com' })).error).toMatchObject({
      status: 400,
      code: 'CAPTCHA_REQUIRED',
    })
    expect(
      (await visitor.waitlist.join({ email: 'ada@example.com' }, { captchaToken: 'bad' })).error,
    ).toMatchObject({ status: 403, code: 'CAPTCHA_FAILED' })
    expect(
      await visitor.waitlist.join({ email: 'ada@example.com' }, { captchaToken: 'good-token' }),
    ).toEqual({ data: { ok: true }, error: null })

    // 2. A server-only field cannot be set by the public join.
    expect(
      (
        await as({ ip: '203.0.113.2' }).waitlist.join(
          { email: 'eve@example.com', inviteSentAt: new Date().toISOString() },
          { captchaToken: 'good-token' },
        )
      ).error,
    ).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' })

    // 3. The limit keys on cf-connecting-ip; a rotating x-forwarded-for does not reset it.
    const statuses: number[] = []
    for (let i = 0; i < 7; i++) {
      const result = await as({ ip: '198.51.100.7', forwardedFor: `10.0.0.${i}` }).waitlist.join(
        { email: `spam${i}@example.com` },
        { captchaToken: 'good-token' },
      )
      statuses.push(result.error?.status ?? 200)
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429, 429])
    const limited = await as({ ip: '198.51.100.7' }).waitlist.join(
      { email: 'late@example.com' },
      { captchaToken: 'good-token' },
    )
    expect(limited.error).toMatchObject({ status: 429, code: 'RATE_LIMITED' })

    // 4. Admin routes need a verified Access token.
    expect((await visitor.waitlist.list()).error).toMatchObject({ status: 401 })
    const forged = as({ ip: '203.0.113.9', token: `${operatorToken.slice(0, -4)}AAAA` })
    expect((await forged.waitlist.list()).error).toMatchObject({ status: 401 })
    const operator = as({ ip: '192.0.2.10', token: operatorToken })
    const all = await operator.waitlist.list()
    expect(all.data!.entries.length).toBeGreaterThan(1)
    const listed = await operator.waitlist.list({ search: 'ada@' })
    expect(listed.error).toBeNull()
    expect(listed.data!.entries.map((entry) => entry.email)).toEqual(['ada@example.com'])
    const ada = listed.data!.entries[0]!
    expect(ada).toMatchObject({ status: 'pending', inviteSentAt: null })

    // 5. A failed hook is recorded, retried, and its write-back and email persist.
    const approved = await operator.waitlist.approve(ada.id)
    expect(approved.data).toMatchObject({
      entry: { status: 'approved' },
      hookError: 'invite service down',
    })
    const afterFailure = await operator.waitlist.list()
    expect(afterFailure.data!.entries.find((entry) => entry.id === ada.id)).toMatchObject({
      lastHookStatus: 'failed',
      lastHookName: 'onApprove',
    })
    expect(email.sent).toHaveLength(0)

    const retried = await operator.waitlist.retryHook([ada.id])
    expect(retried.error).toBeNull()
    expect(retried.data).toMatchObject({ results: [{ id: ada.id, ok: true }] })
    expect(email.sent).toHaveLength(1)
    expect(email.sent[0]).toMatchObject({ to: 'ada@example.com', subject: 'You are in' })
    expect(email.sent[0]!.idempotencyKey).toMatch(new RegExp(`^waitlist:${ada.id}:onApprove:\\d+$`))
    const row = await client.execute({
      sql: 'select "inviteSentAt", "lastHookStatus" from "waitlistEntry" where id = ?',
      args: [ada.id],
    })
    expect(row.rows[0]).toMatchObject({ lastHookStatus: 'ok' })
    expect(typeof row.rows[0]!.inviteSentAt).toBe('number')

    // Early access: the Access user requests, the operator approves.
    expect((await visitor.earlyAccess.request('beta-dashboard')).error).toMatchObject({
      status: 401,
    })
    expect((await operator.earlyAccess.request('beta-dashboard')).data).toMatchObject({
      status: 'pending',
    })
    const requests = await operator.earlyAccess.list()
    // No user directory behind Access: the entry lists without a linked user.
    const request = requests.data!.entries[0]!
    expect(request).toMatchObject({ feature: 'beta-dashboard', user: null })
    expect((await operator.earlyAccess.approve(request.id)).data).toMatchObject({
      entry: { status: 'approved' },
    })
    expect((await operator.earlyAccess.status('beta-dashboard')).data).toEqual({
      status: 'approved',
    })
  })

  it('refuses a rate limiter without a trusted client address', () => {
    expect(() =>
      createHonoAdapter({
        host: {} as never,
        addons: [],
        rateLimit: memoryRateLimit(),
      }),
    ).toThrow(/needs clientIp with rateLimit/)
  })
})
