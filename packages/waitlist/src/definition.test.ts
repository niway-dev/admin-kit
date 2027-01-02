import { type HostUser, type KitRuntime, executeRoute, roleAdminCheck } from '@admin-kit/core'
import { testCaptcha } from '@admin-kit/core/providers/captcha'
import { type MemoryCtx, memoryCtx, memoryHost } from '@admin-kit/core/testing'
import { describe, expect, it } from 'vitest'
import { waitlistDefinition } from './definition'
import { waitlist } from './plugin'

// The definition must run on any host. This one keeps rows in memory and takes
// the signed-in user from the request's `x-user` header, with no Better Auth.
type Ctx = MemoryCtx

const USERS: Record<string, HostUser> = {
  admin: { id: 'u-admin', email: 'admin@example.com', role: 'admin', emailVerified: true },
  member: { id: 'u-member', email: 'member@example.com', role: 'user', emailVerified: true },
}

function setup() {
  const host = memoryHost({ users: USERS })
  const statusTokens: Record<string, string> = {}
  const definition = waitlistDefinition({
    host,
    hooks: { onJoin: ({ entry, statusToken }) => void (statusTokens[entry.email] = statusToken) },
  })
  const captcha = testCaptcha(true)
  const runtime: KitRuntime<Ctx> = {
    identity: host,
    admin: roleAdminCheck(),
    request: (ctx) => ctx.request,
    logger: host.logger,
    captcha,
  }
  const call = (id: keyof typeof definition.route, input: unknown, headers = {}) =>
    executeRoute(definition.route[id] as never, runtime, memoryCtx(headers), input)
  return { definition, call, captcha, statusTokens, host }
}

describe('waitlistDefinition without Better Auth', () => {
  it('describes its model and the same twelve routes the plugin mounts', () => {
    const { definition } = setup()
    expect(definition.models.map((m) => m.key)).toEqual(['waitlistEntry'])
    expect(definition.routes.map((r) => `${r.method} ${r.path} ${r.auth}`)).toMatchSnapshot()
    const endpoints = Object.entries(waitlist().endpoints).map(
      ([id, e]) => `${id} ${String(e.options.method)} ${e.path}`,
    )
    expect(endpoints).toEqual(definition.routes.map((r) => `${r.id} ${r.method} ${r.path}`))
  })

  it('joins behind the captcha, then an admin approves the entry', async () => {
    const { call, captcha } = setup()
    await expect(call('waitlistJoin', { email: 'ada@example.com' })).rejects.toMatchObject({
      code: 'CAPTCHA_REQUIRED',
    })
    await expect(
      call('waitlistJoin', { email: 'ada@example.com' }, { 'x-captcha-response': 'tok' }),
    ).resolves.toEqual({ ok: true })
    expect(captcha.tokens).toEqual(['tok'])
    await call('waitlistJoin', { email: 'bob@example.com' }, { 'x-captcha-response': 'tok2' })

    const listed = (await call('waitlistList', {}, { 'x-user': 'admin' })) as {
      entries: { id: string; email: string; status: string; position: number }[]
    }
    expect(listed.entries).toMatchObject([
      { email: 'ada@example.com', status: 'pending', position: 1 },
      { email: 'bob@example.com', status: 'pending', position: 2 },
    ])

    const approved = (await call(
      'waitlistApprove',
      { id: listed.entries[0]!.id },
      { 'x-user': 'admin' },
    )) as { entry: { status: string } }
    expect(approved.entry.status).toBe('approved')
  })

  it('strips a share code left behind by turning referrals off', async () => {
    const { definition, call, host } = setup()
    const store = host.store(memoryCtx(), definition.models[0]!.key)
    for (const id of ['a', 'b']) {
      await store.create({
        id,
        email: `${id}@example.com`,
        status: 'pending',
        position: 1,
        referralCode: `secret-code-${id}`,
      })
    }
    const admin = { 'x-user': 'admin' }

    const listed = await call('waitlistList', {}, admin)
    const approved = await call('waitlistApprove', { id: 'a' }, admin)
    const rejected = await call('waitlistBulkReject', { ids: ['b'] }, admin)

    for (const response of [listed, approved, rejected]) {
      expect(JSON.stringify(response)).toContain('@example.com')
      expect(JSON.stringify(response)).not.toContain('secret-code')
    }
  })

  it('refuses admin routes to a signed-out caller and to a non-admin', async () => {
    const { call } = setup()
    await expect(call('waitlistStats', {})).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(call('waitlistStats', {}, { 'x-user': 'member' })).rejects.toMatchObject({
      code: 'NOT_AN_ADMIN',
    })
  })

  it('answers status to the token holder and the signed-in user, and refuses anyone else', async () => {
    const { call, statusTokens } = setup()
    await expect(call('waitlistStatus', {})).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(call('waitlistStatus', { token: 'forged' })).rejects.toMatchObject({
      code: 'INVALID_STATUS_TOKEN',
    })
    await call('waitlistJoin', { email: 'member@example.com' }, { 'x-captcha-response': 't' })
    await expect(
      call('waitlistStatus', { token: statusTokens['member@example.com'] }),
    ).resolves.toMatchObject({ email: 'member@example.com', status: 'pending', position: 1 })
    await expect(call('waitlistStatus', {}, { 'x-user': 'member' })).resolves.toMatchObject({
      email: 'member@example.com',
      status: 'pending',
    })
  })

  it('retries onComplete through host.findUserById without reading a user store table', async () => {
    const base = memoryHost({ users: USERS })
    const host = {
      ...base,
      store<Row>(ctx: Ctx, model: string) {
        if (model === 'user') throw new Error('no table for model "user"')
        return base.store<Row>(ctx, model)
      },
    }
    const seen: HostUser[] = []
    let fail = true
    const definition = waitlistDefinition({
      host,
      hooks: {
        onComplete: async ({ user }) => {
          seen.push(user)
          if (fail) throw new Error('welcome mail down')
        },
      },
    })
    const runtime: KitRuntime<Ctx> = {
      identity: host,
      admin: roleAdminCheck(),
      request: (ctx) => ctx.request,
      logger: host.logger,
      captcha: testCaptcha(true),
    }
    const call = (id: keyof typeof definition.route, input: unknown, headers = {}) =>
      executeRoute(definition.route[id] as never, runtime, memoryCtx(headers), input)

    await call('waitlistJoin', { email: 'member@example.com' }, { 'x-captcha-response': 't' })
    const listed = (await call('waitlistList', {}, { 'x-user': 'admin' })) as {
      entries: { id: string }[]
    }
    const id = listed.entries[0]!.id
    await call('waitlistApprove', { id }, { 'x-user': 'admin' })
    await definition.service.userSignedUp(memoryCtx(), USERS.member!)

    fail = false
    const retry = (await call('waitlistRetryHook', { ids: [id] }, { 'x-user': 'admin' })) as {
      results: { id: string; hook?: string; ok: boolean; error?: string }[]
    }
    expect(retry.results).toEqual([{ id, hook: 'onComplete', ok: true }])
    expect(seen).toHaveLength(2)
    expect(seen[1]).toMatchObject({ id: 'u-member', email: 'member@example.com' })
  })

  it('reports when a host cannot look up the linked user on onComplete retry', async () => {
    const base = memoryHost({ users: USERS, directory: false })
    const host = {
      ...base,
      store<Row>(ctx: Ctx, model: string) {
        if (model === 'user') throw new Error('no table for model "user"')
        return base.store<Row>(ctx, model)
      },
    }
    const definition = waitlistDefinition({
      host,
      hooks: {
        onComplete: async () => {
          throw new Error('welcome mail down')
        },
      },
    })
    const runtime: KitRuntime<Ctx> = {
      identity: host,
      admin: roleAdminCheck(),
      request: (ctx) => ctx.request,
      logger: host.logger,
      captcha: testCaptcha(true),
    }
    const call = (id: keyof typeof definition.route, input: unknown, headers = {}) =>
      executeRoute(definition.route[id] as never, runtime, memoryCtx(headers), input)

    await call('waitlistJoin', { email: 'member@example.com' }, { 'x-captcha-response': 't' })
    const listed = (await call('waitlistList', {}, { 'x-user': 'admin' })) as {
      entries: { id: string }[]
    }
    const id = listed.entries[0]!.id
    await call('waitlistApprove', { id }, { 'x-user': 'admin' })
    await definition.service.userSignedUp(memoryCtx(), USERS.member!)

    const retry = (await call('waitlistRetryHook', { ids: [id] }, { 'x-user': 'admin' })) as {
      results: { id: string; hook?: string; ok: boolean; error?: string }[]
    }
    expect(retry.results).toEqual([
      { id, hook: 'onComplete', ok: false, error: 'This host cannot look up the linked user' },
    ])
  })
})

describe('history of one account', () => {
  it('follows the linked account id and never a recycled address', async () => {
    const host = memoryHost({ users: USERS })
    const definition = waitlistDefinition({ host })
    const runtime: KitRuntime<Ctx> = {
      identity: host,
      admin: roleAdminCheck(),
      request: (ctx) => ctx.request,
      logger: host.logger,
      captcha: testCaptcha(true),
    }
    const call = (id: keyof typeof definition.route, input: unknown, headers = {}) =>
      executeRoute(definition.route[id] as never, runtime, memoryCtx(headers), input)
    const history = (userId: string) =>
      definition.api.historyForUser(memoryCtx(), {
        userId,
        email: 'member@example.com',
        createdAt: new Date(0),
      })

    await call('waitlistJoin', { email: 'member@example.com' }, { 'x-captcha-response': 't' })
    const listed = (await call('waitlistList', {}, { 'x-user': 'admin' })) as {
      entries: { id: string }[]
    }
    const id = listed.entries[0]!.id
    await call('waitlistApprove', { id }, { 'x-user': 'admin' })
    await definition.service.userSignedUp(memoryCtx(), USERS.member!)

    expect((await history('u-member')).map((entry) => entry.event).toSorted()).toEqual([
      'approved',
      'joined',
    ])

    // The account is deleted, and someone signs up again with the same address.
    await host.store(memoryCtx(), 'waitlistEntry').updateWhere([{ field: 'id', value: id }], {
      userId: null,
    })
    await definition.service.userSignedUp(memoryCtx(), { ...USERS.member!, id: 'u-again' })

    await expect(history('u-again')).resolves.toEqual([])
  })

  function linking(options: { requireVerifiedEmail?: boolean } = {}) {
    const host = memoryHost({ users: USERS })
    const definition = waitlistDefinition({ host, ...options })
    const store = host.store(memoryCtx(), 'waitlistEntry')
    const entry = (extra: Record<string, unknown>) =>
      store.create({
        email: 'member@example.com',
        status: 'pending',
        position: 1,
        userId: null,
        createdAt: new Date('2026-01-02'),
        decidedAt: null,
        ...extra,
      })
    return { definition, entry }
  }

  it('without requireVerifiedEmail, needs the verified email to be the entry’s', async () => {
    const { definition, entry } = linking({ requireVerifiedEmail: false })
    // Linked while the address was unproven; the account then verified another one.
    await entry({ userId: 'u-member' })
    const history = (email: string | null) =>
      definition.api.historyForUser(memoryCtx(), {
        userId: 'u-member',
        email,
        createdAt: new Date('2026-01-01'),
      })

    await expect(history('other@example.com')).resolves.toEqual([])
    await expect(history(null)).resolves.toEqual([])
    await expect(history('member@example.com')).resolves.toHaveLength(1)
  })

  it.each(['pending', 'rejected'])(
    'shows nothing of a %s entry from before the account existed',
    async (status) => {
      const { definition, entry } = linking()
      // The previous owner of the address deleted their account, which cleared the link.
      await entry({ status, decidedAt: status === 'pending' ? null : new Date('2026-01-03') })
      await definition.service.userSignedUp(memoryCtx(), USERS.member!)

      await expect(
        definition.api.historyForUser(memoryCtx(), {
          userId: 'u-member',
          email: 'member@example.com',
          createdAt: new Date('2026-02-01'),
        }),
      ).resolves.toEqual([])
    },
  )
})
