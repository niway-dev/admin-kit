import { earlyAccess } from '@admin-kit/early-access'
import { features } from '@admin-kit/features'
import { waitlist } from '@admin-kit/waitlist'
import { organization } from 'better-auth/plugins'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { betterAuthUserDirectory, people } from './adapters/better-auth'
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
