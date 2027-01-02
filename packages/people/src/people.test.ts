import { earlyAccess } from '@admin-kit/early-access'
import { features } from '@admin-kit/features'
import { waitlist } from '@admin-kit/waitlist'
import { inspect } from 'node:util'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { betterAuth } from 'better-auth'
import { memoryAdapter } from 'better-auth/adapters/memory'
import { admin as adminPlugin, organization } from 'better-auth/plugins'
import { betterAuthInviteCodeAtomic, betterAuthUserDirectory, people } from './adapters/better-auth'
import { deviceLabel } from './device'
import { createHarness } from './test-harness'

async function setup(options: Parameters<typeof people>[0] = {}, authOptions = {}) {
  const plugin = people(options)
  const harness = await createHarness(plugin, authOptions)
  const admin = await harness.sessionFor('boss@example.com', 'admin')
  await harness.signUp('ada@example.com', 'Ada')
  await harness.signUp('bob@example.com', 'Bob')
  const idOf = (email: string) =>
    (harness.sqlite.prepare('SELECT id FROM user WHERE email = ?').get(email) as { id: string }).id
  const call = async (path: string, body?: unknown, headers: Headers = admin) => {
    const response = await harness.auth.handler(
      new Request(`${harness.ORIGIN}/api/auth${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          cookie: headers.get('cookie') ?? '',
          origin: harness.ORIGIN,
          'content-type': 'application/json',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    )
    return { status: response.status, body: (await response.json()) as any }
  }
  return { ...harness, plugin, admin, call, idOf }
}

const emails = (result: { body: any }) => result.body.users.map((u: any) => u.email).toSorted()

describe('people() on Better Auth', () => {
  it('lists the user table with search, paging and counts', async () => {
    const { call, auth, sessionFor } = await setup()

    const list = await call('/people/list?limit=2')
    expect(list.body.total).toBe(3)
    expect(list.body.users).toHaveLength(2)
    expect(list.body.users[0]).toMatchObject({ status: 'active', meta: null })
    expect(emails(await call('/people/list?search=AD'))).toEqual(['ada@example.com'])

    const config = await call('/people/config')
    expect(config.body).toMatchObject({
      canSetStatus: true,
      invitationsEnabled: true,
      counts: { totalUsers: 3, activeUsers: 3, blockedUsers: 0, inactiveUsers: null },
    })

    const other = await sessionFor('eve@example.com')
    expect((await call('/people/list', undefined, other)).status).toBe(403)
    expect(auth).toBeDefined()
  })

  it('blocks a person, ends their sessions and filters by status', async () => {
    const { call, idOf, sqlite } = await setup()
    const ada = idOf('ada@example.com')
    const sessions = () =>
      (
        sqlite.prepare('SELECT COUNT(*) AS n FROM session WHERE userId = ?').get(ada) as {
          n: number
        }
      ).n
    expect(sessions()).toBe(1)

    const blocked = await call('/people/set-status', {
      userId: ada,
      status: 'blocked',
      reason: 'spam',
    })
    expect(blocked.status).toBe(200)
    expect(sessions()).toBe(0)
    expect(emails(await call('/people/list?status=blocked'))).toEqual(['ada@example.com'])
    expect(emails(await call('/people/list?status=active'))).toEqual([
      'bob@example.com',
      'boss@example.com',
    ])
    expect(emails(await call('/people/list?status=active&search=bo'))).toHaveLength(2)
    expect((await call('/people/config')).body.counts).toMatchObject({
      activeUsers: 2,
      blockedUsers: 1,
    })

    await call('/people/set-status', { userId: ada, status: 'active' })
    expect(emails(await call('/people/list?status=blocked'))).toEqual([])

    const missing = await call('/people/set-status', { userId: 'ghost', status: 'blocked' })
    expect(missing.status).toBe(404)
  })

  it('counts a user whose banned column is NULL as active', async () => {
    const { call, sqlite } = await setup()
    sqlite.exec("UPDATE user SET banned = NULL WHERE email = 'ada@example.com'")
    expect(emails(await call('/people/list?status=active'))).toContain('ada@example.com')
  })

  it('keeps a NULL banned column active while searching', async () => {
    const { call, sqlite } = await setup()
    sqlite.exec("UPDATE user SET banned = NULL WHERE email = 'ada@example.com'")
    expect(emails(await call('/people/list?status=active&search=ada'))).toEqual(['ada@example.com'])
  })

  it('treats an expired ban as active in rows, filters and counts', async () => {
    const { call, sqlite } = await setup()
    sqlite.exec(
      "UPDATE user SET banned = 1, banExpires = '2020-01-01T00:00:00.000Z' WHERE email = 'ada@example.com'",
    )
    sqlite.exec("UPDATE user SET banned = 1 WHERE email = 'bob@example.com'")

    expect(emails(await call('/people/list?status=blocked'))).toEqual(['bob@example.com'])
    expect(emails(await call('/people/list?status=active&search=ada'))).toEqual(['ada@example.com'])
    expect((await call('/people/list?status=active')).body.total).toBe(2)
    expect((await call('/people/list?search=ada')).body.users[0].status).toBe('active')
    expect((await call('/people/config')).body.counts).toMatchObject({
      activeUsers: 2,
      blockedUsers: 1,
    })
  })

  it.each([
    [undefined, false],
    [true, true],
  ])(
    'without the admin plugin, allowStatusUpdate %s offers a status change: %s',
    async (allowStatusUpdate, offered) => {
      const plugin = people({
        isAdmin: () => true,
        directory: betterAuthUserDirectory({ allowStatusUpdate }),
      })
      const { auth, signUp, ORIGIN } = await createHarness(plugin, {
        withoutAdmin: true,
        user: { additionalFields: { banned: { type: 'boolean', required: false, input: false } } },
      })
      const cookie = (await signUp('ada@example.com'))
        .getSetCookie()
        .map((c: string) => c.split(';')[0])
        .join('; ')
      const response = await auth.handler(
        new Request(`${ORIGIN}/api/auth/people/config`, { headers: { cookie } }),
      )
      expect(((await response.json()) as any).canSetStatus).toBe(offered)
    },
  )

  it('lives beside the organization plugin', async () => {
    const { sqlite, signUp } = await createHarness(people(), { extraPlugins: [organization()] })
    await signUp('ada@example.com')
    const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
    expect(tables.map((t: any) => t.name)).toEqual(
      expect.arrayContaining(['invitation', 'peopleInvitation']),
    )
  })

  it('invites a deleted account again', async () => {
    const { call, signUp, sqlite } = await setup()
    const invite = () => call('/people/invitations/create', { emails: ['new@example.com'] })
    await invite()
    await signUp('new@example.com', 'New')
    expect((await invite()).body.skipped).toEqual([
      { email: 'new@example.com', reason: 'accepted' },
    ])

    sqlite.exec("DELETE FROM user WHERE email = 'new@example.com'")

    expect((await invite()).body.created).toHaveLength(1)
    expect((await call('/people/invitations')).body).toMatchObject({ total: 1, pending: 1 })
  })

  it('supports an inactive column', async () => {
    const { call, idOf } = await setup(
      { directory: betterAuthUserDirectory({ inactive: { field: 'deactivated' } }) },
      {
        user: {
          additionalFields: {
            deactivated: { type: 'boolean', defaultValue: false, input: false },
          },
        },
      },
    )
    await call('/people/set-status', { userId: idOf('ada@example.com'), status: 'inactive' })

    expect(emails(await call('/people/list?status=inactive'))).toEqual(['ada@example.com'])
    expect((await call('/people/config')).body.counts).toMatchObject({
      activeUsers: 2,
      inactiveUsers: 1,
    })
    expect((await call('/people/list')).body.users.map((u: any) => u.status)).toContain('inactive')
  })

  it('offers no status change on a read-only directory', async () => {
    const { call } = await setup({
      directory: betterAuthUserDirectory({ allowStatusUpdate: false }),
    })
    expect((await call('/people/config')).body.canSetStatus).toBe(false)
    const result = await call('/people/set-status', { userId: 'x', status: 'blocked' })
    expect(result.body.code).toBe('STATUS_CHANGE_UNAVAILABLE')
  })

  it('invites, accepts on sign-up and revokes', async () => {
    const onInvite = vi.fn()
    const { call, signUp, plugin } = await setup({ hooks: { onInvite } })

    const created = await call('/people/invitations/create', {
      emails: ['new@example.com', 'other@example.com', 'ada@example.com'],
    })
    expect(created.body.created).toHaveLength(2)
    expect(created.body.skipped).toEqual([{ email: 'ada@example.com', reason: 'has-account' }])
    expect(onInvite).toHaveBeenCalledTimes(2)
    await expect(plugin.isInvited('new@example.com')).resolves.toBe(true)

    await signUp('new@example.com')
    const pending = await call('/people/invitations?status=pending')
    expect(pending.body).toMatchObject({ total: 1, pending: 1 })

    const revoked = await call('/people/invitations/revoke', {
      ids: [pending.body.invitations[0].id],
    })
    expect(revoked.body.revoked).toHaveLength(1)
    const accepted = await call('/people/invitations?status=accepted')
    expect(accepted.body.invitations[0].email).toBe('new@example.com')
  })

  it('mounts no invitation table or endpoint when they are off', async () => {
    const { call, sqlite } = await setup({ invitations: false })
    const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
    expect(tables.map((t: any) => t.name)).not.toContain('peopleInvitation')
    expect((await call('/people/list')).status).toBe(200)
    const response = await call('/people/invitations').catch(() => ({ status: 404 }))
    expect(response.status).toBe(404)
  })

  it('runs a host action over enriched people', async () => {
    const handler = vi.fn()
    const { call, idOf } = await setup({
      enrich: async (_ctx, users) => Object.fromEntries(users.map((u) => [u.id, { plan: 'pro' }])),
      actions: [{ id: 'gift', label: 'Gift', handler }],
    })
    const result = await call('/people/run-action', {
      actionId: 'gift',
      userIds: [idOf('ada@example.com')],
    })
    expect(result.body.results[0].ok).toBe(true)
    expect(handler.mock.calls[0]![0]).toMatchObject({
      email: 'ada@example.com',
      meta: { plan: 'pro' },
    })
  })
})

describe('timed blocks on Better Auth', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const DAY = 86_400_000
  const NOW = new Date('2027-03-01T15:00:00.000Z')
  const freeze = (at: Date = NOW) => vi.useFakeTimers({ toFake: ['Date'], now: at })

  async function blockSetup(options?: Parameters<typeof people>[0], authOptions = {}) {
    const harness = await setup(options, authOptions)
    const ada = harness.idOf('ada@example.com')
    return {
      ...harness,
      ada,
      setStatus: (body: Record<string, unknown>) =>
        harness.call('/people/set-status', { userId: ada, ...body }),
      signIn: () =>
        harness.post('/sign-in/email', {
          email: 'ada@example.com',
          password: harness.PASSWORD,
        }),
      row: () =>
        harness.sqlite
          .prepare('SELECT banned, banReason, banExpires FROM user WHERE id = ?')
          .get(ada) as {
          banned: number | null
          banReason: string | null
          banExpires: string | null
        },
      sessions: () =>
        (
          harness.sqlite.prepare('SELECT COUNT(*) AS n FROM session WHERE userId = ?').get(ada) as {
            n: number
          }
        ).n,
      listed: async () => (await harness.call('/people/list?search=ada')).body.users[0],
    }
  }

  it('blocks for a day, refuses sign-in, and lets the person back after it ends', async () => {
    freeze()
    const onStatusChange = vi.fn()
    const { call, config, setStatus, signIn, row, sessions, listed } = await blockSetup({
      hooks: { onStatusChange },
    }).then((h) => ({ ...h, config: () => h.call('/people/config') }))
    const end = new Date(NOW.getTime() + DAY)
    expect((await config()).body).toMatchObject({ canSetStatus: true, canSetBlockExpiry: true })
    expect(sessions()).toBe(1)

    const blocked = await setStatus({
      status: 'blocked',
      reason: '  chargeback  ',
      expiresAt: end.toISOString(),
    })

    expect(blocked.status).toBe(200)
    expect(sessions()).toBe(0)
    expect((await signIn()).status).toBe(403)
    expect(await listed()).toMatchObject({
      status: 'blocked',
      banReason: 'chargeback',
      banExpiresAt: end.toISOString(),
    })
    expect(emails(await call('/people/list?status=blocked'))).toEqual(['ada@example.com'])
    expect((await config()).body.counts).toMatchObject({ activeUsers: 2, blockedUsers: 1 })
    expect(onStatusChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ reason: 'chargeback', expiresAt: end }),
      expect.anything(),
    )

    // One millisecond before the end the block holds; at the end it is over.
    vi.setSystemTime(end.getTime() - 1)
    expect((await listed()).status).toBe('blocked')
    vi.setSystemTime(end)
    const over = await listed()
    expect(over.status).toBe('active')
    expect(over).not.toHaveProperty('banReason')
    expect(over).not.toHaveProperty('banExpiresAt')
    expect(emails(await call('/people/list?status=blocked'))).toEqual([])
    expect(emails(await call('/people/list?status=active'))).toContain('ada@example.com')
    expect((await config()).body.counts).toMatchObject({ activeUsers: 3, blockedUsers: 0 })

    vi.setSystemTime(end.getTime() + 1000)
    expect((await signIn()).status).toBe(200)
    expect(row()).toEqual({ banned: 0, banReason: null, banExpires: null })
  })

  it('reads the end in any offset as the same instant', async () => {
    freeze()
    const { setStatus, listed } = await blockSetup()
    await setStatus({ status: 'blocked', expiresAt: '2027-03-02T10:00:00-05:00' })
    expect((await listed()).banExpiresAt).toBe('2027-03-02T15:00:00.000Z')
  })

  it('clears the reason and the end date when unblocked early', async () => {
    freeze()
    const { setStatus, signIn, row } = await blockSetup()
    await setStatus({
      status: 'blocked',
      reason: 'spam',
      expiresAt: new Date(NOW.getTime() + DAY).toISOString(),
    })
    expect(row()).toMatchObject({ banned: 1, banReason: 'spam' })

    await setStatus({ status: 'active' })

    expect(row()).toEqual({ banned: 0, banReason: null, banExpires: null })
    expect((await signIn()).status).toBe(200)
  })

  it('keeps a block without an end date for good', async () => {
    freeze()
    const { setStatus, signIn, row, call, post, PASSWORD } = await blockSetup()
    await setStatus({ status: 'blocked', reason: '   ' })
    vi.setSystemTime(NOW.getTime() + 3650 * DAY)
    // The admin's own session is long gone by then.
    const admin = await post('/sign-in/email', { email: 'boss@example.com', password: PASSWORD })
    const cookie = admin.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ')
    const list = await call('/people/list?search=ada', undefined, new Headers({ cookie }))
    expect(list.body.users[0]).toMatchObject({
      status: 'blocked',
      banReason: null,
      banExpiresAt: null,
    })
    expect(row().banExpires).toBeNull()
    expect((await signIn()).status).toBe(403)
  })

  it('returns to inactive when a timed block ends', async () => {
    freeze()
    const { setStatus, listed } = await blockSetup(
      { directory: betterAuthUserDirectory({ inactive: { field: 'deactivated' } }) },
      {
        user: {
          additionalFields: {
            deactivated: { type: 'boolean', defaultValue: false, input: false },
          },
        },
      },
    )
    await setStatus({ status: 'inactive' })
    await setStatus({ status: 'blocked', expiresAt: new Date(NOW.getTime() + DAY).toISOString() })
    expect((await listed()).status).toBe('blocked')
    vi.setSystemTime(NOW.getTime() + DAY)
    expect((await listed()).status).toBe('inactive')
  })

  it.each([
    ['a past end', { status: 'blocked', expiresAt: '2027-03-01T14:59:59Z' }, 'EXPIRY_IN_PAST'],
    ['the present as end', { status: 'blocked', expiresAt: NOW.toISOString() }, 'EXPIRY_IN_PAST'],
    [
      'an end on activation',
      { status: 'active', expiresAt: '2028-01-01T00:00:00Z' },
      'EXPIRY_NOT_ALLOWED',
    ],
    [
      'an end without a zone',
      { status: 'blocked', expiresAt: '2028-01-01T00:00:00' },
      'VALIDATION_ERROR',
    ],
    [
      'a reason over 500 characters',
      { status: 'blocked', reason: 'x'.repeat(501) },
      'VALIDATION_ERROR',
    ],
  ])('refuses %s and changes nothing', async (_name, body, code) => {
    freeze()
    const { setStatus, row, sessions } = await blockSetup()
    const result = await setStatus(body)
    expect(result).toMatchObject({ status: 400, body: { code } })
    expect(row().banned).toBeFalsy()
    expect(sessions()).toBe(1)
  })

  it('does not let an admin block themselves for a while', async () => {
    freeze()
    const { call, idOf } = await blockSetup()
    const result = await call('/people/set-status', {
      userId: idOf('boss@example.com'),
      status: 'blocked',
      expiresAt: new Date(NOW.getTime() + DAY).toISOString(),
    })
    expect(result.body.code).toBe('CANNOT_BLOCK_SELF')
  })

  it('reports sessions it could not end, keeps the block, and ends them on a retry', async () => {
    const { auth, setStatus, row, sessions } = await blockSetup()
    const { internalAdapter } = await auth.$context
    const spy = vi
      .spyOn(internalAdapter, 'deleteUserSessions')
      .mockRejectedValueOnce(new Error('session store down'))

    const failed = await setStatus({ status: 'blocked' })

    expect(failed).toMatchObject({ status: 409, body: { code: 'SESSIONS_NOT_ENDED' } })
    expect(row().banned).toBe(1)
    expect(sessions()).toBe(1)
    expect((await setStatus({ status: 'blocked' })).status).toBe(200)
    expect(sessions()).toBe(0)
    spy.mockRestore()
  })

  it('offers no end date without the admin plugin, which is what would lift it', async () => {
    const plugin = people({
      isAdmin: () => true,
      directory: betterAuthUserDirectory({ allowStatusUpdate: true }),
    })
    const { auth, signUp, ORIGIN } = await createHarness(plugin, {
      withoutAdmin: true,
      user: { additionalFields: { banned: { type: 'boolean', required: false, input: false } } },
    })
    const cookie = (await signUp('boss@example.com'))
      .getSetCookie()
      .map((c: string) => c.split(';')[0])
      .join('; ')
    const call = async (path: string, body?: unknown) => {
      const response = await auth.handler(
        new Request(`${ORIGIN}/api/auth${path}`, {
          method: body ? 'POST' : 'GET',
          headers: { cookie, origin: ORIGIN, 'content-type': 'application/json' },
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
      )
      return (await response.json()) as any
    }

    expect(await call('/people/config')).toMatchObject({
      canSetStatus: true,
      canSetBlockExpiry: false,
    })
    expect(
      await call('/people/set-status', {
        userId: 'x',
        status: 'blocked',
        expiresAt: '2099-01-01T00:00:00Z',
      }),
    ).toMatchObject({ code: 'TIMED_BLOCK_UNAVAILABLE' })
  })
})

describe('the profile of one person on Better Auth', () => {
  type Change = { id: string; userId: string; event: string; occurredAt: Date; actorId: string }

  async function install(
    siblingOptions: { waitlist?: Parameters<typeof waitlist>[0] } = {},
    extra: Parameters<typeof people>[0] = {},
  ) {
    const log: Change[] = []
    const plugin = people({
      hooks: {
        onStatusChange: ({ userId, status, actor }) => {
          log.push({
            id: `change-${log.length}`,
            userId,
            event: `status:${status}`,
            occurredAt: new Date(),
            actorId: actor.id,
          })
        },
      },
      activity: async (_ctx, user) => log.filter((row) => row.userId === user.userId),
      ...extra,
    })
    const harness = await createHarness(plugin, {
      extraPlugins: [
        waitlist(siblingOptions.waitlist),
        earlyAccess({ features: ['new-editor'] }),
        features({ registry: { 'new-editor': { default: false } } }),
      ],
    })
    const admin = await harness.sessionFor('boss@example.com', 'admin')
    const idOf = (email: string) =>
      (harness.sqlite.prepare('SELECT id FROM user WHERE email = ?').get(email) as { id: string })
        .id
    const call = async (path: string, body?: unknown, headers: Headers = admin) => {
      const response = await harness.auth.handler(
        new Request(`${harness.ORIGIN}/api/auth${path}`, {
          method: body ? 'POST' : 'GET',
          headers: {
            cookie: headers.get('cookie') ?? '',
            origin: harness.ORIGIN,
            'content-type': 'application/json',
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
      )
      return { status: response.status, body: (await response.json()) as any }
    }
    const profile = (email: string, headers?: Headers) =>
      call(`/people/profile?userId=${idOf(email)}`, undefined, headers)
    return { ...harness, call, idOf, profile }
  }

  it('shows what each installed add-on and the host know, with the actor', async () => {
    const { auth, call, signUp, idOf, profile } = await install()
    await signUp('ada@example.com', 'Ada')
    const joined = await call('/waitlist/join', { email: 'ada@example.com' })
    expect(joined.status).toBe(200)
    await signUp('bob@example.com', 'Bob')
    const userId = idOf('ada@example.com')
    // The waitlist links an entry to the account only once the address is verified.
    const context = await auth.$context
    await context.internalAdapter.updateUser(userId, { emailVerified: true })
    const granted = await call('/features/grant', { key: 'new-editor', userId })
    expect(granted.status).toBe(200)
    const blocked = await call('/people/set-status', { userId, status: 'blocked' })
    expect(blocked.status).toBe(200)

    const result = await profile('ada@example.com')

    expect(result.status).toBe(200)
    expect(result.body.user).toMatchObject({
      email: 'ada@example.com',
      role: 'user',
      emailVerified: true,
    })
    expect(result.body.activity).toMatchObject({
      truncated: false,
      unavailable: [],
      restricted: false,
    })
    const events = result.body.activity.events
    expect(events.map((e: any) => `${e.source}:${e.event}`).toSorted()).toEqual([
      'features:granted',
      'host:status:blocked',
      'waitlist:joined',
    ])
    expect(events[0]).toMatchObject({
      event: 'status:blocked',
      actor: { id: idOf('boss@example.com'), email: 'boss@example.com' },
    })
    expect((await profile('bob@example.com')).body.activity.events).toEqual([])
  })

  it('keeps the rules of each plugin: a module the caller may not read stays hidden', async () => {
    const { call, signUp, profile } = await install({
      waitlist: { isAdmin: () => false },
    })
    await call('/waitlist/join', { email: 'ada@example.com' })
    await signUp('ada@example.com', 'Ada')

    const { body } = await profile('ada@example.com')

    expect(body.activity).toMatchObject({ events: [], restricted: true, unavailable: [] })
  })

  it('reads a sibling by that plugin’s own permission map', async () => {
    const { auth, call, signUp, idOf, profile } = await install(
      { waitlist: { permissions: { admin: ['waitlist.read'] } } },
      { permissions: { admin: ['people.read'] } },
    )
    await signUp('ada@example.com', 'Ada')
    await call('/waitlist/join', { email: 'ada@example.com' })
    const context = await auth.$context
    await context.internalAdapter.updateUser(idOf('ada@example.com'), { emailVerified: true })

    const { body } = await profile('ada@example.com')

    expect(body.activity.events.map((e: any) => `${e.source}:${e.event}`)).toEqual([
      'waitlist:joined',
    ])
    expect(body.activity.restricted).toBe(false)
  })

  it('refuses a signed-in person who is not an admin, and an unknown id', async () => {
    const { call, sessionFor, profile } = await install()
    const person = await sessionFor('eve@example.com')

    expect((await profile('eve@example.com', person)).status).toBe(403)
    const missing = await call('/people/profile?userId=nobody')
    expect(missing).toMatchObject({ status: 404, body: { code: 'USER_NOT_FOUND' } })
  })

  it('works on a host with People alone', async () => {
    const { call, idOf } = await setup()

    const { status, body } = await call(`/people/profile?userId=${idOf('ada@example.com')}`)

    expect(status).toBe(200)
    expect(body.activity).toEqual({
      events: [],
      truncated: false,
      unavailable: [],
      restricted: false,
    })
  })
})

describe('internal notes on Better Auth', () => {
  const access = {
    adminRoles: ['admin', 'agent', 'support'],
    permissions: {
      admin: ['*' as const],
      agent: ['people.read', 'people.notes.read', 'people.notes.write'] as const,
      support: ['people.read'] as const,
    },
  }

  async function install(options: Parameters<typeof people>[0] = {}) {
    const harness = await setup({ notes: true, ...access, ...options })
    const agent = await harness.sessionFor('agent@example.com', 'agent')
    const support = await harness.sessionFor('support@example.com', 'support')
    const ada = harness.idOf('ada@example.com')
    const list = (userId = ada, headers?: Headers) =>
      harness.call(`/people/notes?userId=${userId}`, undefined, headers)
    const write = (body: string, headers: Headers = agent, userId = ada) =>
      harness.call('/people/notes/create', { userId, body }, headers)
    return { ...harness, agent, support, ada, list, write }
  }

  const SECRET = 'Refund promised on the phone'

  it('lets one agent leave a note and another read its author and time', async () => {
    const { write, list, sessionFor, idOf } = await install()
    const second = await sessionFor('second@example.com', 'agent')

    expect((await write(`  ${SECRET}\nSecond line  `)).status).toBe(200)
    const { status, body } = await list(undefined, second)

    expect(status).toBe(200)
    expect(body.total).toBe(1)
    expect(body.notes[0]).toMatchObject({
      body: `${SECRET}\nSecond line`,
      authorId: idOf('agent@example.com'),
      author: { email: 'agent@example.com' },
      version: 1,
      canEdit: false,
      canDelete: false,
    })
    expect(Date.parse(body.notes[0].createdAt)).toBeGreaterThan(Date.now() - 60_000)
  })

  it('stamps the author from the session, whatever the request says', async () => {
    const { call, agent, ada, idOf } = await install()

    const { body } = await call(
      '/people/notes/create',
      {
        userId: ada,
        body: SECRET,
        authorId: idOf('boss@example.com'),
        createdAt: '2001-01-01T00:00:00Z',
        version: 9,
      },
      agent,
    )

    expect(body).toMatchObject({ authorId: idOf('agent@example.com'), version: 1 })
    expect(new Date(body.createdAt).getFullYear()).toBeGreaterThan(2001)
  })

  it('keeps notes from an admin without the grant: direct requests, list and profile', async () => {
    const { write, list, call, support, ada } = await install()
    const { body: note } = await write(SECRET)
    const ref = { userId: ada, id: note.id, version: 1 }

    const refused = [
      await list(undefined, support),
      await write('nope', support),
      await call('/people/notes/update', { ...ref, body: 'nope' }, support),
      await call('/people/notes/delete', ref, support),
    ]
    for (const response of refused) {
      expect(response).toMatchObject({ status: 403, body: { code: 'OPERATION_DENIED' } })
    }

    const profile = await call(`/people/profile?userId=${ada}`, undefined, support)
    const people = await call('/people/list', undefined, support)
    expect(profile.status).toBe(200)
    expect(JSON.stringify([profile.body, people.body])).not.toContain(SECRET)
  })

  it('refuses a signed-in person who is not an admin, and nobody at all', async () => {
    const { list, sessionFor } = await install()
    const person = await sessionFor('eve@example.com')

    expect((await list(undefined, person)).status).toBe(403)
    expect((await list(undefined, new Headers())).status).toBe(401)
  })

  it('needs people.read as well as the note grants', async () => {
    const { list, sessionFor } = await install({
      adminRoles: ['admin', 'agent', 'support', 'narrow'],
      permissions: {
        ...access.permissions,
        narrow: ['people.notes.read', 'people.notes.write'],
      },
    })
    const narrow = await sessionFor('narrow@example.com', 'narrow')

    expect((await list(undefined, narrow)).status).toBe(403)
  })

  it('lets only the author edit, and refuses an edit of an older version', async () => {
    const { write, list, call, agent, admin, ada } = await install()
    const { body: note } = await write('first')
    const edit = (body: string, version: number, headers: Headers = agent) =>
      call('/people/notes/update', { userId: ada, id: note.id, version, body }, headers)

    // A moderator deletes; nobody rewrites another's words.
    expect(await edit('rewritten', 1, admin)).toMatchObject({
      status: 403,
      body: { code: 'NOT_NOTE_AUTHOR' },
    })
    expect(await edit('second', 1)).toMatchObject({
      status: 200,
      body: { body: 'second', version: 2 },
    })
    expect(await edit('from an old tab', 1)).toMatchObject({
      status: 409,
      body: { code: 'NOTE_CONFLICT' },
    })
    expect((await list()).body.notes[0]).toMatchObject({ body: 'second', version: 2 })
  })

  it('keeps one of two edits sent at once', async () => {
    const { write, call, agent, ada } = await install()
    const { body: note } = await write('first')

    const results = await Promise.all(
      ['one', 'two'].map((body) =>
        call('/people/notes/update', { userId: ada, id: note.id, version: 1, body }, agent),
      ),
    )

    expect(results.map((result) => result.status).toSorted()).toEqual([200, 409])
  })

  it('deletes by author or moderator, once, and never a newer version', async () => {
    const { write, list, call, agent, admin, ada, sessionFor } = await install()
    const other = await sessionFor('other@example.com', 'agent')
    const { body: note } = await write('first')
    const remove = (version: number, headers: Headers) =>
      call('/people/notes/delete', { userId: ada, id: note.id, version }, headers)
    await call('/people/notes/update', { userId: ada, id: note.id, version: 1, body: 'x' }, agent)

    expect((await remove(2, other)).status).toBe(403)
    expect(await remove(1, admin)).toMatchObject({ status: 409 })
    expect(await remove(2, admin)).toMatchObject({ status: 200, body: { deleted: true } })
    expect(await remove(2, admin)).toMatchObject({ status: 200, body: { deleted: false } })
    expect((await list()).body.total).toBe(0)
  })

  it('finds no note through another account, and no account that does not exist', async () => {
    const { write, list, call, agent, admin, idOf } = await install()
    const bob = idOf('bob@example.com')
    const { body: note } = await write(SECRET)
    const ref = { userId: bob, id: note.id, version: 1 }

    expect((await list(bob)).body).toEqual({ notes: [], total: 0 })
    expect(await call('/people/notes/update', { ...ref, body: 'x' }, agent)).toMatchObject({
      status: 404,
      body: { code: 'NOTE_NOT_FOUND' },
    })
    expect((await call('/people/notes/delete', ref, admin)).body).toEqual({ deleted: false })
    expect((await list()).body.total).toBe(1)
    const missing = { status: 404, body: { code: 'USER_NOT_FOUND' } }
    expect(await list('nobody')).toMatchObject(missing)
    expect(await write('x', agent, 'nobody')).toMatchObject(missing)
  })

  it('takes 1 to 4000 characters after trimming', async () => {
    const { write, list } = await install()

    expect((await write('   ')).status).toBe(400)
    expect((await write('a'.repeat(4001))).status).toBe(400)
    expect((await write(` ${'a'.repeat(4000)} `)).status).toBe(200)
    expect((await list()).body.total).toBe(1)
  })

  it('pages newest first, with a bounded page size', async () => {
    const { write, call, ada, sqlite } = await install()
    for (const body of ['one', 'two', 'three']) await write(body)
    for (const [index, body] of ['one', 'two', 'three'].entries()) {
      sqlite
        .prepare('UPDATE peopleNote SET createdAt = ? WHERE body = ?')
        .run(new Date(Date.UTC(2026, 0, index + 1)).toISOString(), body)
    }
    const page = async (query: string) => (await call(`/people/notes?userId=${ada}${query}`)).body

    const first = await page('&limit=2')
    expect(first.total).toBe(3)
    expect(first.notes.map((note: any) => note.body)).toEqual(['three', 'two'])
    expect((await page('&limit=2&offset=2')).notes.map((note: any) => note.body)).toEqual(['one'])
    expect((await call(`/people/notes?userId=${ada}&limit=101`)).status).toBe(400)
  })

  it('keeps a note whose author left, without a copy of who they were', async () => {
    const { write, list, sqlite } = await install()
    await write(SECRET)

    sqlite.prepare('DELETE FROM user WHERE email = ?').run('agent@example.com')
    const { body } = await list()

    expect(body.notes[0]).toMatchObject({ body: SECRET, author: null })
    const rows = sqlite.prepare('SELECT * FROM peopleNote').all()
    expect(JSON.stringify(rows)).not.toContain('agent@example.com')
  })

  it('goes with the account it was about', async () => {
    const { write, sqlite } = await install()
    await write(SECRET)

    sqlite.prepare('DELETE FROM user WHERE email = ?').run('ada@example.com')

    expect(sqlite.prepare('SELECT * FROM peopleNote').all()).toEqual([])
  })

  it('says it has notes, and lists their operations, only when they are on', async () => {
    const on = await install()
    const config = (await on.call('/people/config', undefined, on.agent)).body
    expect(config.notesEnabled).toBe(true)
    expect(config.operations).toEqual(['people.read', 'people.notes.read', 'people.notes.write'])

    const off = await setup()
    const plain = (await off.call('/people/config')).body
    expect(plain).not.toHaveProperty('notesEnabled')
    // An unmounted path answers 404 with no body.
    const status = async (path: string, init?: RequestInit) =>
      (await off.auth.handler(new Request(`${off.ORIGIN}/api/auth${path}`, init))).status
    expect(await status('/people/notes?userId=x')).toBe(404)
    expect(
      await status('/people/notes/create', {
        method: 'POST',
        headers: { origin: off.ORIGIN, 'content-type': 'application/json' },
        body: JSON.stringify({ userId: 'x', body: 'x' }),
      }),
    ).toBe(404)
    expect(
      off.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'peopleNote'").all(),
    ).toEqual([])
  })
})

const MAC_CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1'

/** A secondary storage in memory, as a host's Redis or KV would be. */
function memoryStorage() {
  const values = new Map<string, string>()
  return {
    values,
    get: async (key: string) => values.get(key) ?? null,
    set: async (key: string, value: string) => void values.set(key, value),
    delete: async (key: string) => void values.delete(key),
  }
}

/** Two sessions for Ada, one for Bob, and the admin's. */
async function withSessions(authOptions: Record<string, unknown> = {}, options = {}) {
  const harness = await setup({ sessions: true, ...options }, authOptions)
  const signIn = async (email: string, userAgent: string) => {
    const response = await harness.post(
      '/sign-in/email',
      { email, password: harness.PASSWORD },
      { 'user-agent': userAgent },
    )
    const body = (await response.json()) as { token: string }
    const cookie = response.headers
      .getSetCookie()
      .map((c: string) => c.split(';')[0])
      .join('; ')
    return { token: body.token, headers: new Headers({ cookie }) }
  }
  const laptop = await signIn('ada@example.com', MAC_CHROME)
  const phone = await signIn('ada@example.com', IPHONE_SAFARI)
  const bob = await signIn('bob@example.com', MAC_CHROME)
  // Signing up signed each of them in once already, with no user agent.
  const ada = harness.idOf('ada@example.com')
  const bobId = harness.idOf('bob@example.com')
  /** Whether a real request with this cookie is still signed in. */
  const signedIn = async (headers: Headers) =>
    (await harness.call('/get-session', undefined, headers)).body !== null
  return { ...harness, signIn, laptop, phone, bob, ada, bobId, signedIn }
}

type Listed = { id: string; device: string | null; current: boolean }

describe.each([
  ['the database', () => ({})],
  ['a secondary storage only', () => ({ secondaryStorage: memoryStorage() })],
  [
    'a secondary storage and the database',
    () => ({ secondaryStorage: memoryStorage(), session: { storeSessionInDatabase: true } }),
  ],
  [
    'a secondary storage that preserves rows',
    () => ({
      secondaryStorage: memoryStorage(),
      session: { storeSessionInDatabase: true, preserveSessionInDatabase: true },
    }),
  ],
])('people sessions with sessions in %s', (_name, authOptions) => {
  it('ends one session and leaves the others signed in', async () => {
    const auth = authOptions()
    const { call, ada, laptop, phone, bob, signedIn } = await withSessions(auth)

    const listed = await call(`/people/sessions?userId=${ada}`)
    expect(listed.status).toBe(200)
    const sessions = listed.body.sessions as Listed[]
    // The sign-up session, then the two sign-ins, newest first.
    expect(sessions.map((s) => s.device)).toEqual(['Safari · iOS', 'Chrome · macOS', null])
    expect(Object.keys(sessions[0]!).toSorted()).toEqual([
      'createdAt',
      'current',
      'device',
      'expiresAt',
      'id',
    ])
    for (const { token } of [laptop, phone, bob]) {
      expect(JSON.stringify(listed.body)).not.toContain(token)
    }

    const target = { userId: ada, sessionId: sessions[0]!.id }
    const ended = await call('/people/sessions/revoke', target)
    expect(ended).toMatchObject({ status: 200, body: { revoked: true } })
    expect(await signedIn(phone.headers)).toBe(false)
    expect(await signedIn(laptop.headers)).toBe(true)
    expect(await signedIn(bob.headers)).toBe(true)
    // No reference to the ended session stays in the account's list.
    const storage = (auth as { secondaryStorage?: ReturnType<typeof memoryStorage> })
      .secondaryStorage
    if (storage) {
      const listedTokens = storage.values.get(`active-sessions-${ada}`)
      expect(listedTokens).toContain(laptop.token)
      expect(listedTokens).not.toContain(phone.token)
    }

    // A repeat is safe.
    expect(await call('/people/sessions/revoke', target)).toMatchObject({
      status: 200,
      body: { revoked: false },
    })
    expect((await call(`/people/sessions?userId=${ada}`)).body.sessions).toHaveLength(2)
  })

  it('ends a session only of the account it is named with', async () => {
    const { call, ada, bobId, bob, signedIn } = await withSessions(authOptions())
    const [bobs] = (await call(`/people/sessions?userId=${bobId}`)).body.sessions as Listed[]

    const result = await call('/people/sessions/revoke', { userId: ada, sessionId: bobs!.id })

    expect(result).toMatchObject({ status: 200, body: { revoked: false } })
    expect(await signedIn(bob.headers)).toBe(true)
  })

  it('ends every session of one account without blocking it', async () => {
    const { call, ada, laptop, phone, bob, signedIn, signIn } = await withSessions(authOptions())

    const ended = await call('/people/sessions/revoke-all', { userId: ada })

    expect(ended).toMatchObject({ status: 200, body: { userId: ada, ownAccount: false } })
    expect(await signedIn(laptop.headers)).toBe(false)
    expect(await signedIn(phone.headers)).toBe(false)
    expect(await signedIn(bob.headers)).toBe(true)
    expect((await call(`/people/sessions?userId=${ada}`)).body.sessions).toEqual([])
    // Again, with nothing left.
    expect((await call('/people/sessions/revoke-all', { userId: ada })).status).toBe(200)
    await new Promise((resolve) => setTimeout(resolve, 5))
    const again = await signIn('ada@example.com', MAC_CHROME)
    expect(await signedIn(again.headers)).toBe(true)
  })

  it('marks the session of the caller, and says when the account is their own', async () => {
    const { call, idOf, admin, signedIn } = await withSessions(authOptions())
    const boss = idOf('boss@example.com')

    const listed = await call(`/people/sessions?userId=${boss}`)

    expect(listed.body.ownAccount).toBe(true)
    const [mine] = listed.body.sessions as Listed[]
    expect(mine!.current).toBe(true)
    const ended = await call('/people/sessions/revoke', { userId: boss, sessionId: mine!.id })
    expect(ended.body).toEqual({ revoked: true })
    expect(await signedIn(admin)).toBe(false)
    expect((await call(`/people/sessions?userId=${boss}`)).status).toBe(401)
  })
})

describe('people sessions', () => {
  it('neither lists nor ends an expired session', async () => {
    const { call, ada, sqlite, laptop } = await withSessions()
    const id = (
      sqlite.prepare('SELECT id FROM session WHERE token = ?').get(laptop.token) as { id: string }
    ).id
    sqlite.prepare("UPDATE session SET expiresAt = '2020-01-01T00:00:00.000Z' WHERE id = ?").run(id)

    const listed = await call(`/people/sessions?userId=${ada}`)

    expect((listed.body.sessions as Listed[]).map((s) => s.id)).not.toContain(id)
    const ended = await call('/people/sessions/revoke', { userId: ada, sessionId: id })
    expect(ended.body).toEqual({ revoked: false })
  })

  it('lists the newest 50 and says there are more', async () => {
    const { call, ada, sqlite } = await withSessions()
    const insert = sqlite.prepare(
      'INSERT INTO session (id, token, userId, expiresAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?)',
    )
    const at = '2026-11-01T00:00:00.000Z'
    for (let n = 0; n < 60; n++) {
      insert.run(`old${n}`, `tok${n}`, ada, '2999-01-01T00:00:00.000Z', at, at)
    }

    const listed = await call(`/people/sessions?userId=${ada}`)

    expect(listed.body.sessions).toHaveLength(50)
    expect(listed.body.truncated).toBe(true)
    // One past the first page is still found by its id.
    const ended = await call('/people/sessions/revoke', { userId: ada, sessionId: 'old0' })
    expect(ended.body).toEqual({ revoked: true })
    await call('/people/sessions/revoke-all', { userId: ada })
    expect(sqlite.prepare('SELECT COUNT(*) AS n FROM session WHERE userId = ?').get(ada)).toEqual({
      n: 0,
    })
  })

  it('says how long a cached session cookie can outlive its session', async () => {
    const { call, ada } = await withSessions({
      session: { cookieCache: { enabled: true, maxAge: 120 } },
    })

    expect((await call(`/people/sessions?userId=${ada}`)).body.revocationDelaySeconds).toBe(120)
  })

  it('answers 404 for an account that does not exist', async () => {
    const { call } = await withSessions()

    expect((await call('/people/sessions?userId=ghost')).status).toBe(404)
    expect((await call('/people/sessions/revoke-all', { userId: 'ghost' })).status).toBe(404)
  })

  it('checks the role on every route, and never lets an answer be cached', async () => {
    const { auth, ORIGIN, ada, admin, sessionFor, signedIn, laptop } = await withSessions(
      {},
      {
        adminRoles: ['admin', 'support'],
        permissions: {
          admin: ['*'],
          support: ['people.read', 'people.sessions.read', 'people.sessions.revoke'],
        },
      },
    )
    const support = await sessionFor('sam@example.com', 'support')
    const nobody = await sessionFor('eve@example.com')
    const send = (path: string, headers: Headers, body?: unknown) =>
      auth.handler(
        new Request(`${ORIGIN}/api/auth${path}`, {
          method: body ? 'POST' : 'GET',
          headers: {
            cookie: headers.get('cookie') ?? '',
            origin: ORIGIN,
            'content-type': 'application/json',
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
      )
    const routes: [string, unknown?][] = [
      [`/people/sessions?userId=${ada}`],
      ['/people/sessions/revoke', { userId: ada, sessionId: 'none' }],
      ['/people/sessions/revoke-all', { userId: ada }],
    ]
    const expectations: [Headers, number[]][] = [
      [new Headers(), [401, 401, 401]],
      [nobody, [403, 403, 403]],
      [support, [200, 200, 403]],
      [admin, [200, 200, 200]],
    ]
    for (const [headers, statuses] of expectations) {
      for (const [index, [path, body]] of routes.entries()) {
        if (headers === support && index === 2) expect(await signedIn(laptop.headers)).toBe(true)
        const response = await send(path, headers, body)
        expect(response.status, `${path} ${statuses[index]}`).toBe(statuses[index])
        expect(response.headers.get('cache-control'), path).toBe('private, no-store')
      }
    }
    // Refused by validation, before any route runs.
    const invalid: [string, unknown?][] = [
      ['/people/sessions'],
      ['/people/sessions/revoke', { userId: ada }],
      ['/people/sessions/revoke-all', {}],
    ]
    for (const [path, body] of invalid) {
      const response = await send(path, admin, body)
      expect(response.status, path).toBe(400)
      expect(response.headers.get('cache-control'), path).toBe('private, no-store')
    }
    const config = await send('/people/config', support)
    expect(await config.json()).toMatchObject({
      sessionsEnabled: true,
      canListSessions: true,
      canRevokeSession: true,
      canRevokeAllSessions: false,
    })
  })

  it('has no route, config field or operation without the opt-in', async () => {
    const { call, auth, ORIGIN, admin, idOf } = await setup({ permissions: { admin: ['*'] } })
    const userId = idOf('ada@example.com')

    for (const path of ['/people/sessions/revoke', '/people/sessions/revoke-all']) {
      const response = await auth.handler(
        new Request(`${ORIGIN}/api/auth${path}`, {
          method: 'POST',
          headers: {
            cookie: admin.get('cookie') ?? '',
            origin: ORIGIN,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ userId, sessionId: 'any' }),
        }),
      )
      expect(response.status).toBe(404)
    }
    const config = (await call('/people/config')).body
    expect(Object.keys(config).filter((key) => /session/i.test(key))).toEqual([])
    expect(config.operations.filter((id: string) => id.startsWith('people.sessions'))).toEqual([])
  })

  it('keeps a token out of the log and the answer when the host fails', async () => {
    const storage = memoryStorage()
    let failing = false
    const log = vi.fn()
    const { call, ada, laptop, phone, signedIn } = await withSessions({
      logger: { disabled: false, log },
      secondaryStorage: {
        ...storage,
        delete: async (key: string) => {
          if (failing) throw new Error(`could not delete ${key}`)
          await storage.delete(key)
        },
      },
    })
    const [newest] = (await call(`/people/sessions?userId=${ada}`)).body.sessions as Listed[]
    failing = true

    const one = await call('/people/sessions/revoke', { userId: ada, sessionId: newest!.id })
    const all = await call('/people/sessions/revoke-all', { userId: ada })

    expect([one.status, all.status]).toEqual([409, 409])
    expect(one.body.code).toBe('SESSIONS_FAILED')
    expect(log).toHaveBeenCalled()
    const said = JSON.stringify([one.body, all.body, log.mock.calls.flat().map((x) => inspect(x))])
    for (const token of [laptop.token, phone.token]) expect(said).not.toContain(token)
    failing = false
    expect(await signedIn(phone.headers)).toBe(false)
  })

  /** A storage that reads and writes, and refuses to delete while `failing`. */
  function undeletable() {
    const storage = memoryStorage()
    const state = { failing: false }
    const remove = async (key: string) => {
      if (state.failing) throw new Error(`could not delete ${key}`)
      await storage.delete(key)
    }
    return { state, secondaryStorage: { ...storage, delete: remove } }
  }

  it.each([
    ['a secondary storage only', {}],
    ['a secondary storage and the database', { storeSessionInDatabase: true }],
    [
      'a secondary storage that preserves rows',
      { storeSessionInDatabase: true, preserveSessionInDatabase: true },
    ],
  ])('ends every session where %s cannot delete', async (_name, session) => {
    const { state, secondaryStorage } = undeletable()
    const { call, ada, laptop, phone, bob, signedIn } = await withSessions({
      secondaryStorage,
      session,
    })
    state.failing = true
    const all = await call('/people/sessions/revoke-all', { userId: ada })
    state.failing = false

    expect(all).toMatchObject({ status: 409, body: { code: 'SESSIONS_FAILED' } })
    expect(await signedIn(laptop.headers)).toBe(false)
    expect(await signedIn(phone.headers)).toBe(false)
    expect(await signedIn(bob.headers)).toBe(true)
    expect((await call('/people/sessions/revoke-all', { userId: ada })).status).toBe(200)
  })

  it('signs out a blocked account where the storage cannot delete', async () => {
    const { state, secondaryStorage } = undeletable()
    const log = vi.fn()
    const { call, ada, laptop, phone, signedIn } = await withSessions({
      logger: { disabled: false, log },
      secondaryStorage,
    })
    state.failing = true
    const blocked = await call('/people/set-status', { userId: ada, status: 'blocked' })
    state.failing = false

    expect(blocked).toMatchObject({ status: 409, body: { code: 'SESSIONS_NOT_ENDED' } })
    expect(await signedIn(laptop.headers)).toBe(false)
    expect(await signedIn(phone.headers)).toBe(false)
    const said = JSON.stringify(log.mock.calls.flat().map((x) => inspect(x)))
    for (const token of [laptop.token, phone.token]) expect(said).not.toContain(token)
  })

  it('keeps a session that could not be ended listed, so a retry ends it', async () => {
    const storage = memoryStorage()
    let failing = false
    const { call, ada, phone, signedIn } = await withSessions({
      secondaryStorage: {
        ...storage,
        delete: async (key: string) => {
          if (failing) throw new Error('storage is down')
          await storage.delete(key)
        },
      },
    })
    const [newest] = (await call(`/people/sessions?userId=${ada}`)).body.sessions as Listed[]
    const target = { userId: ada, sessionId: newest!.id }
    failing = true
    expect((await call('/people/sessions/revoke', target)).status).toBe(409)
    failing = false

    expect(await signedIn(phone.headers)).toBe(true)
    expect((await call(`/people/sessions?userId=${ada}`)).body.sessions).toHaveLength(3)
    expect((await call('/people/sessions/revoke', target)).body).toEqual({ revoked: true })
    expect(await signedIn(phone.headers)).toBe(false)
  })

  it('leaves the storage as it was when a hook refuses to end a session', async () => {
    const storage = memoryStorage()
    const { call, ada, laptop, signedIn } = await withSessions({
      secondaryStorage: storage,
      session: { storeSessionInDatabase: true },
      databaseHooks: { session: { delete: { before: async () => false } } },
    })
    const sessions = (await call(`/people/sessions?userId=${ada}`)).body.sessions as Listed[]
    const before = new Map(storage.values)

    const one = await call('/people/sessions/revoke', { userId: ada, sessionId: sessions[0]!.id })

    expect(one).toMatchObject({ status: 409, body: { code: 'SESSIONS_NOT_ENDED' } })
    // Better Auth unlists and uncaches before it asks the hooks; the copy comes back.
    expect(
      [...storage.values.keys()].filter((key) => !key.startsWith('active-sessions-')).toSorted(),
    ).toEqual([...before.keys()].filter((key) => !key.startsWith('active-sessions-')).toSorted())
    expect(storage.values.get(`active-sessions-${ada}`)).toBe(before.get(`active-sessions-${ada}`))
    expect(await signedIn(laptop.headers)).toBe(true)

    const all = await call('/people/sessions/revoke-all', { userId: ada })
    expect(all).toMatchObject({ status: 409, body: { code: 'SESSIONS_NOT_ENDED' } })
    expect(await signedIn(laptop.headers)).toBe(true)
  })

  it('counts a session created as end-all started among those it had to end', async () => {
    const { call, ada, sqlite } = await withSessions({
      databaseHooks: { session: { delete: { before: async () => false } } },
    })
    const now = Date.now()
    sqlite
      .prepare('UPDATE session SET createdAt = ? WHERE userId = ?')
      .run(new Date(now).toISOString(), ada)
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now)

    const all = await call('/people/sessions/revoke-all', { userId: ada })
    clock.mockRestore()

    expect(all).toMatchObject({ status: 409, body: { code: 'SESSIONS_NOT_ENDED' } })
  })

  it('reads only the start of a very long user agent', () => {
    expect(deviceLabel(`${'x '.repeat(600)}Chrome/1 Windows`)).toBeNull()
    expect(deviceLabel(`Version/${'1'.repeat(200_000)}`)).toBeNull()
    expect(deviceLabel(IPHONE_SAFARI)).toBe('Safari · iOS')
  })

  it('says so when the host refuses to delete a session', async () => {
    const { call, ada, laptop, signedIn } = await withSessions({
      databaseHooks: { session: { delete: { before: async () => false } } },
    })
    const sessions = (await call(`/people/sessions?userId=${ada}`)).body.sessions as Listed[]

    const one = await call('/people/sessions/revoke', {
      userId: ada,
      sessionId: sessions[0]!.id,
    })
    const all = await call('/people/sessions/revoke-all', { userId: ada })

    expect(one).toMatchObject({ status: 409, body: { code: 'SESSIONS_NOT_ENDED' } })
    expect(all).toMatchObject({ status: 409, body: { code: 'SESSIONS_NOT_ENDED' } })
    expect(await signedIn(laptop.headers)).toBe(true)
  })
})

describe('invite codes', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const CREATE = '/people/invite-codes/create'
  const REVOKE = '/people/invite-codes/revoke'
  const LIST = '/people/invite-codes'

  /** Writes that found another write had got there first. */
  let lost = 0
  /**
   * The real atomic write, held back a few milliseconds: concurrent attempts all
   * read the same version before any of them writes, so they truly race.
   */
  const racing: typeof betterAuthInviteCodeAtomic = {
    async compareAndSet(ctx, write) {
      await new Promise((resolve) => setTimeout(resolve, 5))
      const won = await betterAuthInviteCodeAtomic.compareAndSet(ctx, write)
      if (!won) lost++
      return won
    },
  }

  async function withCodes(options: Parameters<typeof people>[0] = {}) {
    lost = 0
    const base = await setup({
      invitations: { signUpUrl: 'https://app.test/sign-up#form' },
      inviteCodes: { atomic: racing },
      ...options,
    })
    const create = async (body: object = { maxUses: 1 }) => {
      const result = await base.call(CREATE, body)
      expect(result.status).toBe(200)
      return result.body as { code: string; link: string; inviteCode: { id: string } }
    }
    const listed = async () => (await base.call(LIST)).body.inviteCodes[0]
    const send = (path: string, headers: Headers, body?: unknown) =>
      base.auth.handler(
        new Request(`${base.ORIGIN}/api/auth${path}`, {
          method: body ? 'POST' : 'GET',
          headers: {
            cookie: headers.get('cookie') ?? '',
            origin: base.ORIGIN,
            'content-type': 'application/json',
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
      )
    return { ...base, create, listed, send, codes: base.plugin.inviteCodes }
  }

  const attempt = (code: string, n: number, subject = `subject-${n}`) => ({
    code,
    requestId: `request-${n}`,
    subject,
  })
  const later = (seconds: number) => {
    const now = Date.now()
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now + seconds * 1000)
  }

  it('adds no table, route or capability until asked for', async () => {
    const { call, sqlite, plugin } = await setup()
    const tables = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all()
    expect(tables.map((t: any) => t.name)).not.toContain('peopleInviteCode')
    expect((await call('/people/config')).body.inviteCodesEnabled).toBeUndefined()
    expect(Object.keys(plugin.endpoints)).not.toContain('peopleInviteCodes')
    const claim = { code: 'a'.repeat(22), requestId: 'r', subject: 's' }
    expect(await plugin.inviteCodes.reserve(claim)).toEqual({ ok: false })
    expect(await plugin.inviteCodes.commit(claim)).toEqual({ ok: false })
    expect(await plugin.inviteCodes.release(claim)).toEqual({ released: false })
  })

  it('shows a code once and stores only its digest', async () => {
    const { call, create, sqlite } = await withCodes()
    const { code, link } = await create({ label: 'Beta', maxUses: 3 })

    expect(code).toMatch(/^[A-Za-z0-9_-]{22}$/)
    expect(link).toBe(`https://app.test/sign-up?invite=${code}#form`)
    const stored = sqlite.prepare('SELECT * FROM peopleInviteCode').get() as Record<string, unknown>
    expect(JSON.stringify(stored)).not.toContain(code)
    expect(stored.codeHash).toMatch(/^[0-9a-f]{64}$/)

    const list = await call(LIST)
    expect(list.body).toMatchObject({
      total: 1,
      inviteCodes: [
        {
          label: 'Beta',
          maxUses: 3,
          used: 0,
          held: 0,
          remaining: 3,
          status: 'active',
          createdBy: { email: 'boss@example.com' },
        },
      ],
    })
    expect(JSON.stringify(list.body)).not.toMatch(new RegExp(`${code}|${stored.codeHash}|claims`))
    expect((await call('/people/config')).body).toMatchObject({
      inviteCodesEnabled: true,
      maxCodeUses: 500,
    })
  })

  it('checks permissions on every route and never lets an answer be cached', async () => {
    const { create, send, sessionFor, admin } = await withCodes({
      adminRoles: ['admin', 'support'],
      permissions: { admin: ['*'], support: ['people.read', 'people.invite-codes.read'] },
    })
    const { inviteCode } = await create()
    const support = await sessionFor('sam@example.com', 'support')
    const nobody = await sessionFor('eve@example.com')
    const routes: [string, unknown?][] = [
      [LIST],
      [CREATE, { maxUses: 1 }],
      [REVOKE, { id: inviteCode.id }],
    ]
    const expectations: [Headers, number[]][] = [
      [new Headers(), [401, 401, 401]],
      [nobody, [403, 403, 403]],
      [support, [200, 403, 403]],
      [admin, [200, 200, 200]],
    ]
    for (const [headers, statuses] of expectations) {
      for (const [index, [path, body]] of routes.entries()) {
        const response = await send(path, headers, body)
        expect(response.status, `${path} ${statuses[index]}`).toBe(statuses[index])
        expect(response.headers.get('cache-control'), path).toBe('private, no-store')
      }
    }
    // Refused by validation, before any route runs, and by the route itself.
    const refused: [string, unknown, number][] = [
      [`${LIST}?limit=1000`, undefined, 400],
      [CREATE, { maxUses: 'many' }, 400],
      [REVOKE, {}, 400],
      [REVOKE, { id: 'ghost' }, 404],
    ]
    for (const [path, body, status] of refused) {
      const response = await send(path, admin, body)
      expect(response.status, path).toBe(status)
      expect(response.headers.get('cache-control'), path).toBe('private, no-store')
    }
  })

  it('refuses a cap or an expiry it could not enforce or store', async () => {
    const { call } = await withCodes()
    for (const body of [
      {},
      { maxUses: 0 },
      { maxUses: 1.5 },
      { maxUses: 501 },
      { maxUses: 1, label: 'x'.repeat(101) },
      { maxUses: 1, expiresAt: 'tomorrow' },
      { maxUses: 1, expiresAt: '2020-01-01T00:00:00Z' },
      { maxUses: 1, expiresAt: '2038-01-20T00:00:00Z' },
    ]) {
      expect((await call(CREATE, body)).status, JSON.stringify(body)).toBe(400)
    }
    expect((await call(CREATE, { maxUses: 500, expiresAt: '2038-01-19T00:00:00Z' })).status).toBe(
      200,
    )
  })

  it('gives N uses to exactly N of N+3 concurrent sign-ups', async () => {
    const { create, codes, listed } = await withCodes()
    const { code } = await create({ maxUses: 4 })
    const tries = Array.from({ length: 7 }, (_, n) => attempt(code, n))

    const reserved = await Promise.all(tries.map((one) => codes.reserve(one)))
    const winners = tries.filter((_, n) => reserved[n]!.ok)
    expect(winners).toHaveLength(4)
    // The attempts did overlap: some writes lost and were decided again.
    expect(lost).toBeGreaterThan(0)

    const committed = await Promise.all(tries.map((one) => codes.commit(one)))
    expect(committed.filter((result) => result.ok)).toHaveLength(4)
    expect(await listed()).toMatchObject({ used: 4, held: 0, remaining: 0, status: 'used-up' })
  })

  it('lets one of two sign-ups take the last use, and never counts a retry twice', async () => {
    const { create, codes, listed } = await withCodes()
    const { code } = await create()
    const both = [attempt(code, 1), attempt(code, 2)]

    const reserved = await Promise.all(both.map((one) => codes.reserve(one)))
    expect(lost).toBeGreaterThan(0)
    expect(reserved.filter((result) => result.ok)).toHaveLength(1)
    const winner = both[reserved[0]!.ok ? 0 : 1]!
    const loser = both[reserved[0]!.ok ? 1 : 0]!

    // A retry keeps the same hold instead of extending it.
    const first = reserved.find((result) => result.ok)!
    expect(await codes.reserve(winner)).toEqual(first)
    const commits = await Promise.all([codes.commit(winner), codes.commit(winner)])
    expect(commits).toEqual([{ ok: true }, { ok: true }])
    expect(await codes.reserve(winner)).toEqual({ ok: true, committed: true, holdExpiresAt: null })
    expect(await codes.reserve(loser)).toEqual({ ok: false })
    expect(await codes.commit(loser)).toEqual({ ok: false })
    // A finished sign-up cannot be given back.
    expect(await codes.release(winner)).toEqual({ released: false })
    expect(await listed()).toMatchObject({ used: 1, status: 'used-up' })
  })

  it('gives the use back when a sign-up fails', async () => {
    const { create, codes, listed } = await withCodes()
    const { code } = await create()

    expect((await codes.reserve(attempt(code, 1))).ok).toBe(true)
    expect(await listed()).toMatchObject({ used: 0, held: 1, remaining: 0, status: 'active' })
    // Only the sign-up that holds it can give it back.
    expect(await codes.release(attempt(code, 2))).toEqual({ released: false })
    expect(await codes.release(attempt(code, 1, 'someone-else'))).toEqual({ released: false })
    expect(await codes.release(attempt(code, 1))).toEqual({ released: true })
    expect(await codes.release(attempt(code, 1))).toEqual({ released: false })
    expect(await codes.commit(attempt(code, 1))).toEqual({ ok: false })
    expect((await codes.reserve(attempt(code, 2))).ok).toBe(true)
  })

  it('frees the hold of a sign-up that never came back', async () => {
    const { create, codes, listed } = await withCodes({
      inviteCodes: { atomic: racing, holdSeconds: 60 },
    })
    const { code } = await create()
    expect((await codes.reserve(attempt(code, 1))).ok).toBe(true)
    expect((await codes.reserve(attempt(code, 2))).ok).toBe(false)

    later(62)
    expect(await listed()).toMatchObject({ held: 0, remaining: 1 })
    // Too late to commit, even before anyone else takes the use.
    expect(await codes.commit(attempt(code, 1))).toEqual({ ok: false })
    expect((await codes.reserve(attempt(code, 2))).ok).toBe(true)
    expect((await codes.commit(attempt(code, 2))).ok).toBe(true)
    expect((await codes.reserve(attempt(code, 1))).ok).toBe(false)
  })

  it('gives one person one use, however many sign-ups they start', async () => {
    const { create, codes, listed } = await withCodes()
    const { code } = await create({ maxUses: 5 })

    const results = await Promise.all(
      Array.from({ length: 5 }, (_, n) => codes.reserve(attempt(code, n, 'ada'))),
    )
    expect(results.filter((result) => result.ok)).toHaveLength(1)
    const won = results.findIndex((result) => result.ok)
    expect((await codes.commit(attempt(code, won, 'ada'))).ok).toBe(true)
    expect((await codes.reserve(attempt(code, 9, 'ada'))).ok).toBe(false)
    // A request belongs to the person who made it.
    expect((await codes.reserve(attempt(code, won, 'eve'))).ok).toBe(false)
    expect((await codes.commit(attempt(code, won, 'eve'))).ok).toBe(false)
    expect(await listed()).toMatchObject({ used: 1, held: 0, remaining: 4 })
    // The same person may use another code.
    const other = await create()
    expect((await codes.reserve(attempt(other.code, 9, 'ada'))).ok).toBe(true)
  })

  it.each(['expired', 'revoked'])('stops a sign-up under way once the code is %s', async (how) => {
    const { call, create, codes, listed } = await withCodes()
    const { code, inviteCode } = await create({
      maxUses: 3,
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    })
    await codes.reserve(attempt(code, 1))
    await codes.commit(attempt(code, 1))
    await codes.reserve(attempt(code, 2))

    if (how === 'expired') later(61)
    else {
      expect((await call(REVOKE, { id: inviteCode.id })).body).toEqual({ revoked: true })
      expect((await call(REVOKE, { id: inviteCode.id })).body).toEqual({ revoked: false })
    }

    expect((await codes.commit(attempt(code, 2))).ok).toBe(false)
    expect((await codes.reserve(attempt(code, 2))).ok).toBe(false)
    expect((await codes.reserve(attempt(code, 3))).ok).toBe(false)
    // What was already redeemed stays redeemed, so its retry still succeeds.
    expect((await codes.commit(attempt(code, 1))).ok).toBe(true)
    expect(await listed()).toMatchObject({ used: 1, held: 0, remaining: 0, status: how })
    expect(await codes.release(attempt(code, 2))).toEqual({ released: true })
  })

  it('says no more than no to an unknown or damaged code', async () => {
    const { create, codes, listed, sqlite } = await withCodes()
    const { code } = await create()
    for (const bad of ['', 'short', 'x'.repeat(5000), 'a'.repeat(22)]) {
      expect(await codes.reserve(attempt(bad, 1))).toEqual({ ok: false })
    }
    await expect(codes.reserve({ code, requestId: '', subject: 's' })).rejects.toMatchObject({
      code: 'INVALID_REQUEST_ID',
    })
    await expect(
      codes.reserve({ code, requestId: 'r', subject: 'x'.repeat(321) }),
    ).rejects.toMatchObject({ code: 'INVALID_SUBJECT' })

    sqlite.exec("UPDATE peopleInviteCode SET claims = 'not json'")
    expect(await codes.reserve(attempt(code, 1))).toEqual({ ok: false })
    expect(await listed()).toMatchObject({ used: null, remaining: 0, status: 'unreadable' })
  })

  it('stays off on a database adapter it cannot trust, unless given an atomic write', async () => {
    const bare = await withCodes({ inviteCodes: true })
    const context = await bare.auth.$context
    context.adapter.id = 'prisma'
    expect((await bare.call('/people/config')).body.inviteCodesEnabled).toBeUndefined()
    const refused = await bare.call(CREATE, { maxUses: 1 })
    expect(refused).toMatchObject({ status: 400, body: { code: 'INVITE_CODES_UNAVAILABLE' } })
    expect(refused.body.message).toMatch(/no atomic write is configured.*database adapter/)
    const claim = attempt('a'.repeat(22), 1)
    expect(await bare.codes.reserve(claim)).toEqual({ ok: false })

    const own = await withCodes({
      inviteCodes: { atomic: { compareAndSet: betterAuthInviteCodeAtomic.compareAndSet } },
    })
    ;(await own.auth.$context).adapter.id = 'prisma'
    const { code } = await own.create()
    expect((await own.codes.reserve(attempt(code, 1))).ok).toBe(true)
  })

  it('stays off on a Better Auth without incrementOne', async () => {
    const bare = await withCodes({ inviteCodes: true })
    const context = await bare.auth.$context
    ;(context.adapter as { incrementOne?: unknown }).incrementOne = undefined
    expect((await bare.call('/people/config')).body.inviteCodesEnabled).toBeUndefined()
    expect(await bare.call(CREATE, { maxUses: 1 })).toMatchObject({
      status: 400,
      body: { code: 'INVITE_CODES_UNAVAILABLE' },
    })
    expect(await bare.codes.reserve(attempt('a'.repeat(22), 1))).toEqual({ ok: false })
  })

  it('leaves the model and operations out of the config when it cannot enforce a cap', async () => {
    const bare = await withCodes({ inviteCodes: true, permissions: { admin: ['*'] } })
    const config = async () => (await bare.call('/people/config')).body
    expect((await config()).models.inviteCode).toBe('peopleInviteCode')
    expect((await config()).operations).toContain('people.invite-codes.create')

    ;(await bare.auth.$context).adapter.id = 'prisma'
    expect((await config()).models).not.toHaveProperty('inviteCode')
    expect(
      (await config()).operations.filter((id: string) => id.startsWith('people.invite-codes.')),
    ).toEqual([])
  })

  it('holds the cap on the memory adapter', async () => {
    const db: Record<string, any[]> = {
      user: [],
      session: [],
      account: [],
      verification: [],
      peopleInviteCode: [],
    }
    const plugin = people({ inviteCodes: { atomic: racing }, invitations: false })
    lost = 0
    const ORIGIN = 'http://localhost:3000'
    const auth = betterAuth({
      baseURL: ORIGIN,
      secret: 'test-secret-test-secret-test-secret-123',
      database: memoryAdapter(db),
      emailAndPassword: { enabled: true },
      logger: { disabled: true },
      rateLimit: { enabled: false },
      plugins: [adminPlugin(), plugin],
    })
    const post = (path: string, body: unknown, cookie = '') =>
      auth.handler(
        new Request(`${ORIGIN}/api/auth${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: ORIGIN, cookie },
          body: JSON.stringify(body),
        }),
      )
    const signUp = await post('/sign-up/email', {
      email: 'boss@example.com',
      name: 'Boss',
      password: 'correct-horse-battery',
    })
    db.user![0].role = 'admin'
    const cookie = signUp.headers
      .getSetCookie()
      .map((value) => value.split(';')[0])
      .join('; ')
    const { code } = (await (await post(CREATE, { maxUses: 2 }, cookie)).json()) as { code: string }

    const results = await Promise.all(
      Array.from({ length: 5 }, (_, n) => plugin.inviteCodes.reserve(attempt(code, n))),
    )
    expect(results.filter((result) => result.ok)).toHaveLength(2)
    expect(lost).toBeGreaterThan(0)
  })
})
