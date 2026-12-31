import { type IdentityPort, KitError } from '@admin-kit/core'
import { createHttpClient } from '@admin-kit/core/client'
import {
  createDrizzleStore,
  defineDrizzleSqliteTables,
  sqliteMigrationSql,
} from '@admin-kit/core/adapters/drizzle'
import { createHonoAdapter, type HonoKitCtx, honoHost } from '@admin-kit/core/adapters/hono'
import { tokenIdentity } from '@admin-kit/core/adapters/token'
import { createFeaturesApi } from '@admin-kit/features/client'
import { buildModels as featureModels, featuresDefinition } from '@admin-kit/features/definition'
import { createWaitlistApi } from '@admin-kit/waitlist/client'
import { buildModels as waitlistModels, waitlistDefinition } from '@admin-kit/waitlist/definition'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { Hono } from 'hono'
import { describe, expect, it, vi } from 'vitest'

// The "Where the data lives" guide (apps/documentation, where-data-lives.md): the
// kit on its own database, next to an app whose accounts it reads over HTTP.
// Keep the guide's code and this file in step.

const SHARED_SECRET = 'a-shared-secret-of-at-least-32-chars'
const OPERATOR = { authorization: 'Bearer an-operator-token-of-at-least-32-chars' }

/** The app, on a backend the kit does not support. It owns accounts and the sign-up gate. */
function fakeApp() {
  const users = [
    { id: 'user_1', email: 'ada@example.com', name: 'Ada' },
    { id: 'user_2', email: 'grace@example.com', name: 'Grace' },
  ]
  const allowed = new Set<string>()
  const app = new Hono()
  let down = false
  app.use('*', async (c, next) => {
    if (down) return c.json({ error: 'down' }, 503)
    if (c.req.header('authorization') !== `Bearer ${SHARED_SECRET}`) return c.json({}, 401)
    return next()
  })
  app.post('/kit/users/find-by-email', async (c) => {
    const { email } = await c.req.json()
    return c.json({ user: users.find((user) => user.email === email) ?? null })
  })
  app.post('/kit/users/find-by-ids', async (c) => {
    const { ids } = await c.req.json()
    return c.json({ users: users.filter((user) => ids.includes(user.id)) })
  })
  app.post('/kit/users/search', async (c) => {
    const { query, limit } = await c.req.json()
    return c.json({ users: users.filter((user) => user.email.includes(query)).slice(0, limit) })
  })
  app.post('/kit/signups/allow', async (c) => {
    allowed.add((await c.req.json()).email)
    return c.json({ ok: true })
  })
  return { app, allowed, setDown: (value: boolean) => (down = value) }
}

async function setup() {
  const product = fakeApp()

  async function askApp<T>(path: string, body: object): Promise<T> {
    const response = await product.app.request(`http://app.test/kit/${path}`, {
      method: 'POST',
      headers: { authorization: `Bearer ${SHARED_SECRET}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'manual',
    })
    if (!response.ok) {
      throw new KitError('BAD_REQUEST', 'APP_UNAVAILABLE', `The app answered ${response.status}`)
    }
    return (await response.json()) as T
  }

  type User = { id: string; email: string; name: string | null }
  const findByIds = async (ids: readonly string[]) =>
    (await askApp<{ users: User[] }>('users/find-by-ids', { ids })).users
  const appPeople = {
    findUserByEmail: async (_ctx: unknown, email: string) =>
      (await askApp<{ user: User | null }>('users/find-by-email', { email })).user,
    findUserById: async (_ctx: unknown, id: string) => (await findByIds([id]))[0] ?? null,
    findUsersByIds: (_ctx: unknown, ids: readonly string[]) => findByIds(ids).catch(() => []),
    searchUsers: async (_ctx: unknown, query: string, limit: number) =>
      (await askApp<{ users: User[] }>('users/search', { query, limit })).users,
  }

  // The guide signs operators in through Cloudflare Access; hono-drizzle.test.ts covers that identity.
  const operators: IdentityPort<HonoKitCtx> = tokenIdentity<HonoKitCtx>({
    tokens: [{ name: 'operator', token: OPERATOR.authorization.slice('Bearer '.length) }],
    request: (ctx) => ctx.request,
  })

  const client = createClient({ url: ':memory:' })
  const models = [...featureModels(), ...waitlistModels({})]
  for (const statement of sqliteMigrationSql(models)) await client.execute(statement)
  const host = honoHost({
    store: createDrizzleStore({ db: drizzle(client), tables: defineDrizzleSqliteTables(models) }),
    identity: { ...operators, ...appPeople },
    secret: 'a-test-secret-that-is-at-least-32-chars',
    logger: { error: vi.fn(), warn: vi.fn() },
  })
  const features = featuresDefinition({ host, registry: { 'new-editor': { default: false } } })
  const waitlist = waitlistDefinition({
    host,
    hooks: { onApprove: async ({ entry }) => askApp('signups/allow', { email: entry.email }) },
  })

  const appToken = tokenIdentity<HonoKitCtx>({
    tokens: [{ name: 'app', token: SHARED_SECRET, readOnly: true }],
    request: (ctx) => ctx.request,
  })
  const service = new Hono()
    .get('/internal/flags', async (c) => {
      const ctx = { request: c.req.raw, env: c.env as object, executionCtx: undefined }
      if (!(await appToken.getUser(ctx))) return c.json({ error: 'unauthorized' }, 401)
      const userId = c.req.query('userId') ?? null
      return c.json({ flags: await features.service.evaluate(ctx, userId) })
    })
    .route('/', createHonoAdapter({ host, addons: [features, waitlist] }))

  const http = (headers: Record<string, string>) =>
    createHttpClient({
      baseURL: 'http://kit.test',
      basePath: '/api/admin-kit',
      fetch: async (url, init) =>
        service.request(url, {
          ...init,
          headers: { ...(init?.headers as Record<string, string>), ...headers },
        }),
    })
  const flagsFor = async (userId?: string, secret = SHARED_SECRET) => {
    const response = await service.request(`/internal/flags${userId ? `?userId=${userId}` : ''}`, {
      headers: { authorization: `Bearer ${secret}` },
    })
    return { status: response.status, body: await response.json() }
  }
  return {
    product,
    flagsFor,
    client,
    operator: {
      features: createFeaturesApi(http(OPERATOR)),
      waitlist: createWaitlistApi(http(OPERATOR)),
    },
    asApp: createFeaturesApi(http({ authorization: `Bearer ${SHARED_SECRET}` })),
    visitor: createWaitlistApi(http({})),
  }
}

describe('the kit as a separate service, on its own database', () => {
  it('grants a flag to an account of the app, and the app reads it back', async () => {
    const { operator, flagsFor, asApp, client } = await setup()

    expect((await operator.features.people('ada')).data).toMatchObject({
      people: [{ id: 'user_1', email: 'ada@example.com' }],
    })
    const granted = await operator.features.grant({ key: 'new-editor', email: 'ada@example.com' })
    expect(granted.error).toBeNull()

    expect(await flagsFor('user_1')).toEqual({
      status: 200,
      body: { flags: { 'new-editor': true } },
    })
    expect((await flagsFor('user_2')).body).toEqual({ flags: { 'new-editor': false } })
    expect((await flagsFor()).body).toEqual({ flags: { 'new-editor': false } })

    // The panel grants by the id of the person picked from the search.
    const byId = await operator.features.grant({ key: 'new-editor', userId: 'user_2' })
    expect(byId.error).toBeNull()
    expect((await flagsFor('user_2')).body).toEqual({ flags: { 'new-editor': true } })
    await operator.features.revoke('new-editor', 'user_2')

    // Only the account id is stored here, never the person.
    const rows = await client.execute('select * from "featureGrant"')
    expect(rows.rows).toHaveLength(1)
    expect(rows.rows[0]!.userId).toBe('user_1')
    expect(JSON.stringify(rows.rows[0])).not.toContain('ada@example.com')

    // The app's secret reads flags; it is not an operator.
    expect((await flagsFor('user_1', 'x'.repeat(40))).status).toBe(401)
    expect((await asApp.list()).error).toMatchObject({ status: 401 })
  })

  it('keeps flags and the grant list working while the app is down', async () => {
    const { operator, flagsFor, product } = await setup()
    await operator.features.grant({ key: 'new-editor', email: 'ada@example.com' })
    product.setDown(true)

    expect((await flagsFor('user_1')).body).toEqual({ flags: { 'new-editor': true } })
    expect((await operator.features.grants('new-editor')).data).toMatchObject({
      grants: [{ userId: 'user_1', user: null }],
    })
    expect(
      (await operator.features.grant({ key: 'new-editor', email: 'grace@example.com' })).error,
    ).toMatchObject({ status: 400, code: 'APP_UNAVAILABLE' })
  })

  it('pushes an approval to the app, which owns the sign-up gate, and retries a failed push', async () => {
    const { operator, visitor, product } = await setup()
    await visitor.join({ email: 'new@example.com' })
    const entry = (await operator.waitlist.list()).data!.entries[0]!

    product.setDown(true)
    expect((await operator.waitlist.approve(entry.id)).data).toMatchObject({
      entry: { status: 'approved' },
      hookError: 'The app answered 503',
    })
    expect(product.allowed.size).toBe(0)

    product.setDown(false)
    expect((await operator.waitlist.retryHook([entry.id])).data).toMatchObject({
      results: [{ id: entry.id, ok: true }],
    })
    expect([...product.allowed]).toEqual(['new@example.com'])
  })
})
