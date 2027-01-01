import { createHttpClient } from '@admin-kit/core/client'
import {
  type ConvexKitCtx,
  convexHost,
  convexIdentity,
  createConvexBridgeStore,
  createConvexHttpHandler,
  createConvexInternalStore,
  defineConvexTables,
} from '@admin-kit/core/adapters/convex'
import { memoryEmail } from '@admin-kit/core/providers/email'
import { roleAdminCheck } from '@admin-kit/core'
import { createEarlyAccessApi } from '@admin-kit/early-access/client'
import {
  buildModels as earlyAccessModels,
  earlyAccessDefinition,
} from '@admin-kit/early-access/definition'
import { buildModels as featureModels, featuresDefinition } from '@admin-kit/features/definition'
import { createWaitlistApi } from '@admin-kit/waitlist/client'
import { buildModels as waitlistModels, waitlistDefinition } from '@admin-kit/waitlist/definition'
import { describe, expect, it, vi } from 'vitest'
import {
  assertConvexValue,
  fakeConvexDb,
  fakeDefineTable,
  type FakeTable,
  fakeValidators,
} from '../../core/src/adapters/convex.fake'

// A Convex host: the add-ons served by the kit's Fetch handler, their store
// bridged to the internal query and mutation, over an in-memory database.

type Ctx = ConvexKitCtx

const people = {
  operator: { id: 'op-1', email: 'ops@example.com', role: 'admin', emailVerified: true },
  member: { id: 'user-1', email: 'mel@example.com', role: null, emailVerified: true },
}

function setup() {
  const additionalFields = { inviteSentAt: { type: 'date', input: false } } as const
  const models = [...waitlistModels(additionalFields), ...earlyAccessModels({}), ...featureModels()]
  const fake = fakeConvexDb(
    defineConvexTables(models, { defineTable: fakeDefineTable, v: fakeValidators }) as Record<
      string,
      FakeTable
    >,
  )
  const internal = createConvexInternalStore({ models })
  const runMutation = vi.fn(async (_ctx: Ctx, _ref: string, args) => {
    assertConvexValue(args)
    const result = await internal.mutation({ db: fake.db }, args)
    assertConvexValue(result)
    return result
  })
  const runQuery = vi.fn(async (_ctx: Ctx, _ref: string, args) => {
    assertConvexValue(args)
    const result = await internal.query({ db: fake.db }, args)
    assertConvexValue(result)
    return result
  })

  const host = convexHost<Ctx>({
    store: createConvexBridgeStore({
      refs: { query: 'adminKit:read', mutation: 'adminKit:write' },
      runQuery,
      runMutation,
    }),
    identity: convexIdentity<Ctx>({
      getUser: async (ctx) =>
        people[ctx.request.headers.get('authorization') as keyof typeof people] ?? null,
    }),
    secret: 'a-test-secret-that-is-at-least-32-chars',
    logger: { error: vi.fn(), warn: vi.fn() },
  })

  const email = memoryEmail()
  let failNextApprove = true
  const waitlist = waitlistDefinition({
    host,
    email,
    additionalFields,
    hooks: {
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
  const earlyAccess = earlyAccessDefinition({ host, features: ['beta-dashboard'] })
  const features = featuresDefinition({ host, registry: { 'beta-dashboard': { default: false } } })

  const handle = createConvexHttpHandler({
    addons: [waitlist, earlyAccess, features],
    runtime: {
      identity: host,
      admin: roleAdminCheck(),
      request: host.request,
      logger: host.logger,
    },
  })

  const as = (who?: keyof typeof people) => {
    const http = createHttpClient({
      baseURL: 'https://kit.convex.site',
      basePath: '/api/admin-kit',
      fetch: (url, init) =>
        handle(
          {},
          new Request(url, {
            ...init,
            headers: {
              ...(init?.headers as Record<string, string>),
              ...(who ? { authorization: who } : {}),
            },
          }),
        ),
    })
    return {
      http,
      waitlist: createWaitlistApi(http),
      earlyAccess: createEarlyAccessApi(http),
    }
  }

  return { as, handle, fake, email, runQuery, runMutation, features }
}

describe('waitlist, early access and features on Convex', () => {
  it('runs a waitlist entry through join, approval, a failed hook and its retry', async () => {
    const { as, email, fake } = setup()
    const operator = as('operator')

    expect(await as().waitlist.join({ email: 'Ada@Example.com' })).toEqual({
      data: { ok: true },
      error: null,
    })
    expect(await as().waitlist.join({ email: 'ada@example.com' })).toMatchObject({ error: null })
    const listed = await operator.waitlist.list({ search: 'ada@' })
    expect(listed.data!.entries).toHaveLength(1)
    const ada = listed.data!.entries[0]!
    expect(ada).toMatchObject({ email: 'ada@example.com', status: 'pending', position: 1 })

    expect((await operator.waitlist.approve(ada.id)).data).toMatchObject({
      entry: { status: 'approved' },
      hookError: 'invite service down',
    })
    expect(email.sent).toHaveLength(0)

    expect((await operator.waitlist.retryHook([ada.id])).data).toMatchObject({
      results: [{ id: ada.id, ok: true }],
    })
    expect(email.sent).toHaveLength(1)
    expect(email.sent[0]).toMatchObject({ to: 'ada@example.com', subject: 'You are in' })
    expect(email.sent[0]!.idempotencyKey).toMatch(new RegExp(`^waitlist:${ada.id}:onApprove:\\d+$`))

    const [document] = fake.documents('waitlistEntry')
    expect(document).toMatchObject({ lastHookStatus: 'ok', lastHookAttempts: 2 })
    expect(typeof document.inviteSentAt).toBe('number')
    const after = await operator.waitlist.list()
    expect(after.data!.entries[0]).toMatchObject({ inviteSentAt: expect.any(String) })
  })

  it('counts an approved early-access request as a feature grant', async () => {
    const { as } = setup()
    const member = as('member')
    const operator = as('operator')
    const flags = async () =>
      ((await member.http.get('/features/me')).data as { flags: Record<string, boolean> }).flags

    expect((await member.earlyAccess.request('beta-dashboard')).data).toMatchObject({
      status: 'pending',
    })
    expect(await flags()).toMatchObject({ 'beta-dashboard': false })
    const entry = (await operator.earlyAccess.list()).data!.entries[0]!
    expect((await operator.earlyAccess.approve(entry.id)).data).toMatchObject({
      entry: { status: 'approved' },
    })
    expect(await flags()).toMatchObject({ 'beta-dashboard': true })
  })

  it('refuses admin routes to anyone but an admin, without touching the database', async () => {
    const { as, handle, fake, runQuery, runMutation } = setup()
    await as().waitlist.join({ email: 'ada@example.com' })
    const before = structuredClone(fake.documents('waitlistEntry'))
    const id = before[0].id as string
    runQuery.mockClear()
    runMutation.mockClear()

    for (const [who, status] of [
      [undefined, 401],
      ['member', 403],
    ] as const) {
      const caller = as(who)
      expect((await caller.waitlist.list()).error).toMatchObject({ status })
      expect((await caller.waitlist.approve(id)).error).toMatchObject({ status })
      for (const [method, path] of [
        ['POST', '/waitlist/approve'],
        ['POST', '/early-access/approve'],
        ['POST', '/features/grant'],
        ['POST', '/features/set-state'],
        ['GET', '/features/list'],
      ] as const) {
        const response = await handle(
          {},
          new Request(`https://kit.convex.site/api/admin-kit${path}`, {
            method,
            headers: {
              'content-type': 'application/json',
              ...(who ? { authorization: who } : {}),
            },
            ...(method === 'POST' ? { body: JSON.stringify({ id }) } : {}),
          }),
        )
        expect(response.status, `${who ?? 'anonymous'} ${path}`).toBe(status)
      }
    }
    expect(runQuery).not.toHaveBeenCalled()
    expect(runMutation).not.toHaveBeenCalled()
    expect(fake.documents('waitlistEntry')).toEqual(before)
  })
})
