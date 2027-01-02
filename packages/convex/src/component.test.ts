// A host app with the component installed, driven over HTTP: `convex-test` runs
// the app's `httpAction`, which reaches the component's tables only through its
// two functions, as a deployment does.

import {
  componentsGeneric,
  defineSchema,
  type GenericActionCtx,
  type GenericDataModel,
  httpActionGeneric,
  httpRouter,
} from 'convex/server'
import { convexTest } from 'convex-test'
import { roleAdminCheck } from 'niway-admin-kit'
import {
  createEarlyAccessApi,
  createFeaturesApi,
  createHttpClient,
  createPeopleClient,
  createWaitlistApi,
} from 'niway-admin-kit/client'
import { earlyAccessDefinition } from 'niway-admin-kit/early-access/definition'
import { featuresDefinition } from 'niway-admin-kit/features/definition'
import { peopleDefinition } from 'niway-admin-kit/people/definition'
import { memoryEmail } from 'niway-admin-kit/providers/email'
import { waitlistDefinition } from 'niway-admin-kit/waitlist/definition'
import { describe, expect, it, vi } from 'vitest'
import {
  type AdminKitComponent,
  type ConvexKitCtx,
  convexHost,
  convexIdentity,
  createAdminRoles,
  createConvexComponentStore,
  mountConvexHttpRoutes,
  withAdminRoles,
} from './client/index.js'
import { register } from './test.js'

type Ctx = ConvexKitCtx<GenericActionCtx<GenericDataModel>>

const accounts = {
  operator: { id: 'op-1', email: 'ops@example.com', name: 'Op', role: 'admin' },
  member: { id: 'user-1', email: 'mel@example.com', name: 'Mel', role: 'user' },
}
type Who = keyof typeof accounts

const startsAt = '2026-05-01T00:00:00.000Z'

function setup() {
  const components = componentsGeneric() as unknown as { adminKit: AdminKitComponent<'adminKit'> }
  const store = createConvexComponentStore<Ctx>(components.adminKit)
  const directory = Object.values(accounts)
  const host = convexHost<Ctx>({
    store,
    identity: convexIdentity<Ctx>({
      getUser: async (ctx) => {
        const identity = await ctx.auth.getUserIdentity()
        return identity
          ? {
              id: identity.subject,
              email: identity.email!,
              role: identity.role as string,
              emailVerified: true,
            }
          : null
      },
      findUserById: async (_ctx, id) => directory.find((user) => user.id === id) ?? null,
      findUserByEmail: async (_ctx, email) =>
        directory.find((user) => user.email === email) ?? null,
    }),
    secret: 'a-test-secret-that-is-at-least-32-chars',
    logger: { error: vi.fn(), warn: vi.fn() },
  })

  const email = memoryEmail()
  const statusTokens: string[] = []
  let failNextApprove = true
  const waitlist = waitlistDefinition({
    host,
    email,
    additionalFields: {
      company: { type: 'string' },
      seats: { type: 'number' },
      startsAt: { type: 'date' },
      inviteSentAt: { type: 'date', input: false },
    },
    hooks: {
      onJoin: ({ statusToken }) => {
        statusTokens.push(statusToken)
      },
      onApprove: async ({ entry }, ctx) => {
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
      },
    },
  })
  const earlyAccess = earlyAccessDefinition({
    host,
    features: ['beta-dashboard'],
    additionalFields: { team: { type: 'string' }, neededBy: { type: 'date' } },
  })
  const features = featuresDefinition({
    host,
    registry: { 'beta-dashboard': { default: false }, editor: { default: false, labs: true } },
  })
  const people = peopleDefinition({
    host,
    directory: {
      listUsers: async () => {
        const users = directory.map(({ id, email: address, name }) => ({
          id,
          email: address,
          name,
          status: 'active' as const,
          createdAt: new Date('2026-01-01T00:00:00Z'),
        }))
        return { users, total: users.length }
      },
    },
  })

  const http = httpRouter()
  mountConvexHttpRoutes(http, {
    addons: [waitlist, earlyAccess, features, people],
    runtime: {
      identity: host,
      admin: roleAdminCheck(),
      request: host.request,
      logger: host.logger,
    },
    httpAction: httpActionGeneric,
  })

  // The host app has no table of its own: whatever is stored is the component's.
  const t = convexTest(defineSchema({}), {
    './app/_generated/server.js': async () => ({}),
    './app/http.ts': async () => ({ default: http }),
  })
  register(t)

  const as = (who?: Who) => {
    const caller = who
      ? t.withIdentity({ subject: accounts[who].id, ...accounts[who] })
      : (t as Pick<typeof t, 'fetch'>)
    const client = createHttpClient({
      baseURL: 'https://kit.convex.site',
      basePath: '/api/admin-kit',
      fetch: (url, init) => {
        const { pathname, search } = new URL(url as string)
        return caller.fetch(`${pathname}${search}`, init)
      },
    })
    return {
      fetch: caller.fetch,
      waitlist: createWaitlistApi(client),
      earlyAccess: createEarlyAccessApi(client),
      features: createFeaturesApi(client),
      people: createPeopleClient(client),
    }
  }

  /** The store a host function would use, outside a request. */
  const entries = async <T>(work: (store: ReturnType<typeof waitlistStore>) => Promise<T>) => {
    // `t.run` can only return Convex values, and the store answers with `Date`s.
    let result!: T
    await t.run(async (ctx) => {
      result = await work(waitlistStore(ctx))
    })
    return result
  }
  const waitlistStore = (ctx: object) =>
    store.store<Record<string, unknown>>(ctx as Ctx, 'waitlistEntry')

  return { t, as, email, statusTokens, entries, people, components }
}

describe('the installed component', () => {
  it('runs a waitlist entry from join to a retried approval hook', async () => {
    const { as, email, statusTokens, entries } = setup()
    const anyone = as()
    const operator = as('operator')

    const join = await anyone.waitlist.join({
      email: 'Ada@Example.com',
      company: 'Analytical Engines',
      seats: 5,
      startsAt,
    })
    expect(join).toEqual({ data: { ok: true }, error: null })
    expect((await anyone.waitlist.join({ email: 'ada@example.com' })).data).toEqual({ ok: true })
    expect(
      (await anyone.waitlist.join({ email: 'bot@example.com', website: 'spam' })).data,
    ).toEqual({ ok: true })
    expect(
      (await anyone.waitlist.join({ email: 'eve@example.com', inviteSentAt: startsAt })).error,
    ).toMatchObject({ status: 400 })
    await anyone.waitlist.join({ email: 'bob@example.com', company: 'Bobco', seats: 2 })
    await anyone.waitlist.join({ email: 'cyd@example.com' })
    expect(statusTokens).toHaveLength(3)

    expect((await anyone.waitlist.status({ token: statusTokens[0] })).data).toMatchObject({
      status: 'pending',
      position: 1,
    })

    const page = await operator.waitlist.list({
      sortBy: 'seats' as never,
      sortDirection: 'desc',
      limit: 2,
    })
    expect(page.data).toMatchObject({ total: 3, limit: 2, offset: 0 })
    expect(page.data!.entries.map((entry) => entry.email)).toEqual([
      'ada@example.com',
      'bob@example.com',
    ])
    const rest = await operator.waitlist.list({
      sortBy: 'seats' as never,
      sortDirection: 'desc',
      limit: 2,
      offset: 2,
    })
    expect(rest.data!.entries.map((entry) => entry.email)).toEqual(['cyd@example.com'])

    const [ada] = page.data!.entries
    expect(ada).toMatchObject({
      company: 'Analytical Engines',
      seats: 5,
      startsAt,
      position: 1,
      status: 'pending',
    })

    // The extra fields are filtered inside the component, dates included.
    const matched = await entries((store) =>
      store.findMany({
        where: [
          { field: 'company', operator: 'contains', value: 'engines' },
          { field: 'startsAt', operator: 'lte', value: new Date(startsAt) },
        ],
      }),
    )
    expect(matched).toMatchObject([{ email: 'ada@example.com', startsAt: new Date(startsAt) }])

    expect((await operator.waitlist.approve(ada!.id)).data).toMatchObject({
      entry: { status: 'approved', company: 'Analytical Engines' },
      hookError: 'invite service down',
    })
    expect(email.sent).toHaveLength(0)
    expect((await operator.waitlist.retryHook([ada!.id])).data).toMatchObject({
      results: [{ id: ada!.id, ok: true }],
    })
    expect(email.sent).toMatchObject([{ to: 'ada@example.com', subject: 'You are in' }])
    const [after] = await entries((store) =>
      store.findMany({ where: [{ field: 'id', value: ada!.id }] }),
    )
    // `ctx.patch()` merged the server-only field into the ones the join stored.
    expect(after).toMatchObject({
      status: 'approved',
      lastHookStatus: 'ok',
      lastHookAttempts: 2,
      company: 'Analytical Engines',
      seats: 5,
      startsAt: new Date(startsAt),
      inviteSentAt: expect.any(Date),
    })
  })

  it('counts an approved early-access request as a feature grant, until revoked', async () => {
    const { as } = setup()
    const member = as('member')
    const operator = as('operator')
    const flags = async () => (await member.features.me()).data!.flags as Record<string, boolean>

    expect(
      (await member.earlyAccess.request('beta-dashboard', { team: 'core', neededBy: startsAt }))
        .data,
    ).toMatchObject({ status: 'pending', alreadyRequested: false })
    expect((await member.earlyAccess.request('beta-dashboard')).data).toMatchObject({
      alreadyRequested: true,
    })
    expect(await flags()).toMatchObject({ 'beta-dashboard': false })

    const listed = (await operator.earlyAccess.list()).data!
    expect(listed.total).toBe(1)
    const entry = listed.entries[0]!
    expect(entry).toMatchObject({ team: 'core', neededBy: startsAt, userId: 'user-1' })
    expect((await operator.earlyAccess.approve(entry.id)).data).toMatchObject({
      entry: { status: 'approved', team: 'core' },
    })
    expect(await flags()).toMatchObject({ 'beta-dashboard': true })

    expect((await operator.earlyAccess.revoke(entry.id)).data).toMatchObject({
      entry: { status: 'revoked', team: 'core', neededBy: startsAt },
    })
    expect(await flags()).toMatchObject({ 'beta-dashboard': false })
  })

  it('stores feature states, grants and Labs opt-ins', async () => {
    const { as } = setup()
    const member = as('member')
    const operator = as('operator')
    const flags = async () => (await member.features.me()).data!.flags as Record<string, boolean>

    expect(
      (await operator.features.setState({ key: 'editor', mode: 'targeted', optInAllowed: true }))
        .error,
    ).toBeNull()
    expect((await member.features.optIn('editor', true)).data).toMatchObject({ optedIn: true })
    expect(await flags()).toMatchObject({ editor: true })

    expect(
      (
        await operator.features.setState({
          key: 'beta-dashboard',
          mode: 'targeted',
          optInAllowed: false,
        })
      ).error,
    ).toBeNull()
    expect(
      (await operator.features.grant({ key: 'beta-dashboard', email: accounts.member.email })).data,
    ).toMatchObject({ changed: true, grant: { userId: 'user-1', source: 'granted' } })
    expect(await flags()).toMatchObject({ 'beta-dashboard': true })

    const listed = (await operator.features.list()).data!.features
    expect(listed.map((feature) => feature.key)).toEqual(['beta-dashboard', 'editor'])
    expect((await operator.features.stats()).error).toBeNull()
    expect((await operator.features.grants('beta-dashboard')).data).toMatchObject({ total: 1 })

    expect((await operator.features.revoke('beta-dashboard', 'user-1')).data).toEqual({
      revoked: true,
    })
    expect(await flags()).toMatchObject({ 'beta-dashboard': false, editor: true })
  })

  it('invites, lists and revokes invitations', async () => {
    const { t, as, people } = setup()
    const operator = as('operator')
    const invited = () => t.run((ctx) => people.api.isInvited(ctx as never, 'new@example.com'))

    expect(await invited()).toBe(false)
    expect((await operator.people.invite(['New@Example.com'])).error).toBeNull()
    expect(await invited()).toBe(true)
    const listed = (await operator.people.invitations()).data!
    expect(listed).toMatchObject({ total: 1, pending: 1 })
    expect(listed.invitations[0]).toMatchObject({ email: 'new@example.com', status: 'pending' })

    expect((await operator.people.revoke([listed.invitations[0]!.id])).data).toMatchObject({
      revoked: [{ status: 'revoked' }],
    })
    expect(await invited()).toBe(false)
  })

  it('answers 401, 403 and 404 without writing', async () => {
    const { as, entries } = setup()
    await as().waitlist.join({ email: 'ada@example.com' })
    const [ada] = await entries((store) => store.findMany({}))

    for (const [who, status] of [
      [undefined, 401],
      ['member', 403],
    ] as const) {
      const caller = as(who)
      expect((await caller.waitlist.list()).error).toMatchObject({ status })
      expect((await caller.waitlist.approve(ada!.id as string)).error).toMatchObject({ status })
      expect((await caller.features.list()).error).toMatchObject({ status })
      expect((await caller.people.invite(['x@example.com'])).error).toMatchObject({ status })
    }
    expect((await as('operator').fetch('/api/admin-kit/waitlist/nope')).status).toBe(404)
    expect(await entries((store) => store.findMany({}))).toEqual([ada])
  })

  it('keeps its tables in its own namespace', async () => {
    const { t, as, components } = setup()
    await as().waitlist.join({ email: 'ada@example.com' })

    const hostRows = await t.run((ctx) => ctx.db.query('waitlistEntry' as never).collect())
    expect(hostRows).toEqual([])
    const count = await t.run((ctx) =>
      ctx.runQuery(components.adminKit.store.read, {
        op: 'count',
        model: 'waitlistEntry',
      }),
    )
    expect(count).toBe(1)
  })

  it('resolves internal ops roles from adminRole without colliding with host user roles', async () => {
    const components = componentsGeneric() as unknown as { adminKit: AdminKitComponent<'adminKit'> }
    const store = createConvexComponentStore<Ctx>(components.adminKit)
    const roles = createAdminRoles(store)

    const hostIdentity = convexIdentity<Ctx>({
      getUser: async (ctx) => {
        const identity = await ctx.auth.getUserIdentity()
        return identity
          ? {
              id: identity.subject,
              email: identity.email!,
              // Even if the host user carries a workspace/app role='admin',
              // `withAdminRoles` ignores it by default.
              role: (identity.role as string | undefined) ?? null,
              emailVerified: true,
            }
          : null
      },
    })

    const host = convexHost<Ctx>({
      store,
      identity: withAdminRoles(hostIdentity, store),
      secret: () => 'a-test-secret-that-is-at-least-32-chars',
      logger: { error: vi.fn(), warn: vi.fn() },
    })
    const waitlist = waitlistDefinition({ host })
    const http = httpRouter()
    mountConvexHttpRoutes(http, {
      addons: [waitlist],
      runtime: {
        identity: host,
        admin: roleAdminCheck(),
        request: host.request,
        logger: host.logger,
      },
      httpAction: httpActionGeneric,
    })

    const t = convexTest(defineSchema({}), {
      './app/_generated/server.js': async () => ({}),
      './app/http.ts': async () => ({ default: http }),
    })
    register(t)

    const caller = t.withIdentity({
      subject: 'workspace-owner-1',
      email: 'owner@customer.com',
      role: 'admin',
    })
    const client = createWaitlistApi(
      createHttpClient({
        baseURL: 'https://kit.convex.site',
        basePath: '/api/admin-kit',
        fetch: (url, init) => {
          const { pathname, search } = new URL(url as string)
          return caller.fetch(`${pathname}${search}`, init)
        },
      }),
    )

    // Denied despite host role='admin'.
    expect((await client.list()).error).toMatchObject({ status: 403 })

    // Grant internal ops role in the component's own `adminRole` table.
    const granted = await t.run(async (ctx) => {
      const row = await roles.setRole(ctx as never, {
        userId: 'workspace-owner-1',
        role: 'admin',
      })
      return { userId: row.userId, role: row.role }
    })
    expect(granted).toEqual({ userId: 'workspace-owner-1', role: 'admin' })
    expect((await client.list()).error).toBeNull()

    // Revoking immediately blocks the next request.
    await t.run((ctx) => roles.revokeRole(ctx as never, 'workspace-owner-1'))
    expect((await client.list()).error).toMatchObject({ status: 403 })
  })
})
