import { organization } from 'better-auth/plugins'
import { describe, expect, it, vi } from 'vitest'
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
