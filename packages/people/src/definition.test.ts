import type { DirectoryUser, HostUser, Permissions, UserDirectoryPort } from '@admin-kit/core'
import { executeRoute } from '@admin-kit/core'
import { memoryCtx, memoryHost, type MemoryCtx } from '@admin-kit/core/testing'
import { describe, expect, it, vi } from 'vitest'
import { peopleDefinition, type PeopleDefinitionOptions } from './definition'

const boss: HostUser = { id: 'boss', email: 'boss@example.com', role: 'admin' }

const account = (id: string, extra: Partial<DirectoryUser> = {}): DirectoryUser => ({
  id,
  email: `${id}@example.com`,
  name: id,
  status: 'active',
  createdAt: new Date('2026-01-01'),
  ...extra,
})

function fakeDirectory(
  users = [account('ada'), account('bob')],
  extra: Partial<UserDirectoryPort<MemoryCtx>> = {},
): UserDirectoryPort<MemoryCtx> {
  return {
    listUsers: vi.fn(async (_ctx, query) => {
      const offset = query.offset ?? 0
      return { users: users.slice(offset, offset + query.limit), total: users.length }
    }),
    ...extra,
  }
}

function setup(
  options: Partial<PeopleDefinitionOptions<MemoryCtx>> = {},
  permissions?: Permissions,
) {
  const errors = vi.fn()
  const host = memoryHost({ users: { boss } })
  const definition = peopleDefinition<MemoryCtx>({
    directory: fakeDirectory(),
    ...options,
    host: { ...host, logger: () => ({ error: errors, warn: vi.fn() }) },
  })
  const runtime = {
    identity: host,
    admin: ({ user }: { user: HostUser }) => user.role === 'admin',
    request: (ctx: MemoryCtx) => ctx.request,
    logger: () => ({ error: errors, warn: vi.fn() }),
    permissions,
  }
  const call = <T = any>(
    id: keyof typeof definition.route,
    input: unknown = {},
    who: string | null = 'boss',
  ): Promise<T> =>
    executeRoute(
      definition.route[id] as never,
      runtime,
      memoryCtx(who ? { 'x-user': who } : {}),
      input,
    ) as Promise<T>
  return { definition, call, errors }
}

describe('peopleDefinition', () => {
  it('asks for an admin on every route', async () => {
    const { definition, call } = setup()
    expect(definition.routes.map((route) => route.auth)).toEqual(Array(8).fill('admin'))
    await expect(call('peopleList', {}, null)).rejects.toMatchObject({ status: 'UNAUTHORIZED' })
  })

  it('checks the operation after the input and before the directory is touched', async () => {
    const directory = fakeDirectory(undefined, {
      findUsersByIds: vi.fn(async () => []),
      setUserStatus: vi.fn(async () => {}),
    })
    const { call } = setup({ directory }, { admin: ['people.read'] })

    await expect(call('peopleSetStatus', { userId: 'ada' })).rejects.toMatchObject({
      status: 'BAD_REQUEST',
    })
    await expect(
      call('peopleSetStatus', { userId: 'ghost', status: 'blocked' }),
    ).rejects.toMatchObject({ status: 'FORBIDDEN', code: 'OPERATION_DENIED' })
    await expect(
      call('peopleRunAction', { actionId: 'gift', userIds: ['ada'] }),
    ).rejects.toMatchObject({ code: 'OPERATION_DENIED' })
    expect(directory.setUserStatus).not.toHaveBeenCalled()
    expect(directory.findUsersByIds).not.toHaveBeenCalled()
  })

  it('declares no model and no invitation route when invitations are off', async () => {
    const { definition, call } = setup({ invitations: false })
    expect(definition.models).toEqual([])
    expect(definition.routes.map((route) => route.id)).toEqual([
      'peopleConfig',
      'peopleList',
      'peopleProfile',
      'peopleSetStatus',
      'peopleRunAction',
    ])
    await expect(call('peopleConfig')).resolves.toMatchObject({
      invitationsEnabled: false,
      counts: { totalUsers: 2, totalInvitations: null, pendingInvitations: null },
    })
  })

  it('owns only the invitation model, with a unique email', () => {
    const [model, ...rest] = setup().definition.models
    expect(rest).toEqual([])
    expect(model?.key).toBe('peopleInvitation')
    expect(model?.fields.email).toMatchObject({ unique: true, required: true })
  })

  it('enriches a whole page in one call', async () => {
    const enrich = vi.fn(async () => new Map([['ada', { plan: 'pro' }]]))
    const { call } = setup({ enrich })

    const result = await call('peopleList')

    expect(enrich).toHaveBeenCalledTimes(1)
    expect(result.users.map((u: any) => u.meta)).toEqual([{ plan: 'pro' }, null])
    expect(result).toMatchObject({ total: 2, enrichError: false })
  })

  it('accepts a record from enrich and does not read inherited keys', async () => {
    const { call } = setup({
      directory: fakeDirectory([account('toString'), account('ada')]),
      enrich: async () => ({ ada: { plan: 'free' } }),
    })
    const result = await call('peopleList')
    expect(result.users.map((u: any) => u.meta)).toEqual([null, { plan: 'free' }])
  })

  it('still lists the accounts when enrich fails', async () => {
    const { call, errors } = setup({
      enrich: async () => {
        throw new Error('billing is down')
      },
    })

    const result = await call('peopleList')

    expect(result.enrichError).toBe(true)
    expect(result.users).toHaveLength(2)
    expect(result.users.every((u: any) => u.meta === null)).toBe(true)
    expect(errors).toHaveBeenCalled()
  })

  it('refuses a status change the directory cannot do', async () => {
    const { call } = setup()
    await expect(
      call('peopleSetStatus', { userId: 'ada', status: 'blocked' }),
    ).rejects.toMatchObject({ code: 'STATUS_CHANGE_UNAVAILABLE' })
  })

  it('changes a status, runs the hook and reports its failure', async () => {
    const setUserStatus = vi.fn(async () => {})
    const onStatusChange = vi.fn(() => {
      throw new Error('crm down')
    })
    const { call } = setup({
      directory: fakeDirectory(undefined, { setUserStatus }),
      hooks: { onStatusChange },
    })

    const result = await call('peopleSetStatus', {
      userId: 'ada',
      status: 'blocked',
      reason: 'spam',
    })

    expect(setUserStatus).toHaveBeenCalledWith(expect.anything(), {
      userId: 'ada',
      status: 'blocked',
      reason: 'spam',
    })
    expect(onStatusChange).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'ada', actor: boss }),
      expect.anything(),
    )
    expect(result.hookError).toBe('crm down')
  })

  it('does not let an admin lock their own account out', async () => {
    const setUserStatus = vi.fn(async () => {})
    const { call } = setup({ directory: fakeDirectory(undefined, { setUserStatus }) })
    await expect(
      call('peopleSetStatus', { userId: 'boss', status: 'blocked' }),
    ).rejects.toMatchObject({ code: 'CANNOT_BLOCK_SELF' })
    expect(setUserStatus).not.toHaveBeenCalled()
  })

  it('never turns a timed block into a permanent one on a directory without expiry', async () => {
    const setUserStatus = vi.fn(async () => {})
    const { call } = setup({ directory: fakeDirectory(undefined, { setUserStatus }) })

    await expect(call('peopleConfig')).resolves.toMatchObject({
      canSetStatus: true,
      canSetBlockExpiry: false,
    })
    await expect(
      call('peopleSetStatus', {
        userId: 'ada',
        status: 'blocked',
        expiresAt: '2099-01-01T00:00:00Z',
      }),
    ).rejects.toMatchObject({ code: 'TIMED_BLOCK_UNAVAILABLE' })
    expect(setUserStatus).not.toHaveBeenCalled()
  })

  it('hands a directory with expiry the end as a date', async () => {
    const setUserStatus = vi.fn(async () => {})
    const { call } = setup({
      directory: fakeDirectory(undefined, { setUserStatus, supportsBlockExpiry: true }),
    })
    await call('peopleSetStatus', {
      userId: 'ada',
      status: 'blocked',
      expiresAt: '2099-01-01T02:00:00+02:00',
    })
    expect(setUserStatus).toHaveBeenCalledWith(expect.anything(), {
      userId: 'ada',
      status: 'blocked',
      expiresAt: new Date('2099-01-01T00:00:00Z'),
    })
  })

  it('shows a block reason only to whoever may change a status', async () => {
    const blocked = account('ada', {
      status: 'blocked',
      banReason: 'chargeback',
      banExpiresAt: new Date('2099-01-01'),
    })
    const directory = fakeDirectory([blocked], {
      setUserStatus: vi.fn(async () => {}),
      supportsBlockExpiry: true,
    })

    const reader = setup({ directory }, { admin: ['people.read'] })
    const seen = await reader.call('peopleList')
    expect(seen.users[0]).not.toHaveProperty('banReason')
    expect(seen.users[0].banExpiresAt).toEqual(new Date('2099-01-01'))
    await expect(reader.call('peopleConfig')).resolves.toMatchObject({
      canSetStatus: false,
      canSetBlockExpiry: false,
    })

    const moderator = setup({ directory }, { admin: ['people.read', 'people.status'] })
    expect((await moderator.call('peopleList')).users[0].banReason).toBe('chargeback')
  })

  it('runs a host action with the enriched person, scanning pages without findUsersByIds', async () => {
    const users = Array.from({ length: 205 }, (_, i) => account(`u${i}`))
    const handler = vi.fn()
    const enrich = vi.fn(async () => ({ u204: { plan: 'pro' } }))
    const { call } = setup({
      directory: fakeDirectory(users),
      enrich,
      actions: [{ id: 'gift', label: 'Gift', bulk: true, handler }],
    })

    const result = await call('peopleRunAction', { actionId: 'gift', userIds: ['u204', 'ghost'] })

    expect(result.results).toEqual([
      { id: 'u204', ok: true },
      { id: 'ghost', ok: false, error: 'User not found' },
    ])
    expect(handler).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'u204', meta: { plan: 'pro' } }),
      expect.anything(),
    )
    expect(enrich).toHaveBeenCalledTimes(1)
  })

  it('refuses unknown actions, bulk runs of single actions and oversized batches', async () => {
    const { call } = setup({
      maxBatchSize: 2,
      actions: [{ id: 'one', label: 'One', handler: vi.fn() }],
    })
    await expect(
      call('peopleRunAction', { actionId: 'nope', userIds: ['ada'] }),
    ).rejects.toMatchObject({ code: 'UNKNOWN_ACTION' })
    await expect(
      call('peopleRunAction', { actionId: 'one', userIds: ['ada', 'bob'] }),
    ).rejects.toMatchObject({ code: 'ACTION_NOT_BULK' })
    await expect(
      call('peopleRunAction', { actionId: 'one', userIds: ['a', 'b', 'c'] }),
    ).rejects.toMatchObject({ status: 'BAD_REQUEST' })
  })

  it('creates invitations, skipping what cannot be invited, and runs onInvite', async () => {
    const onInvite = vi.fn()
    const send = vi.fn(async () => ({ id: 'm1' }))
    const { call } = setup({
      email: { id: 'mem', send },
      invitations: { signUpUrl: 'https://app.test/sign-up' },
      hooks: {
        onInvite: async (payload, ctx) => {
          onInvite(payload)
          await ctx.email!.send({ to: payload.invitation.email, subject: 'Join' })
        },
      },
    })

    const first = await call('peopleInvite', {
      emails: [' New@Example.com ', 'new@example.com', 'nope', 'boss@example.com'],
    })

    expect(first.created.map((row: any) => row.email)).toEqual(['new@example.com'])
    expect(first.skipped).toEqual([
      { email: 'new@example.com', reason: 'duplicate' },
      { email: 'nope', reason: 'invalid' },
      { email: 'boss@example.com', reason: 'has-account' },
    ])
    expect(onInvite).toHaveBeenCalledWith(
      expect.objectContaining({ signUpUrl: 'https://app.test/sign-up' }),
    )
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: expect.stringContaining(':onInvite:') }),
    )

    const again = await call('peopleInvite', { emails: ['new@example.com'] })
    expect(again.skipped).toEqual([{ email: 'new@example.com', reason: 'pending' }])
  })

  it('keeps the invitation when onInvite fails, and says so', async () => {
    const { call } = setup({
      hooks: {
        onInvite: () => {
          throw new Error('mail down')
        },
      },
    })
    const result = await call('peopleInvite', { emails: ['x@example.com'] })
    expect(result.created).toHaveLength(1)
    expect(result.hookFailures).toEqual([
      { email: 'x@example.com', hook: 'onInvite', error: 'mail down' },
    ])
  })

  it('revokes only pending invitations once, and can invite again', async () => {
    const onRevoke = vi.fn()
    const { call } = setup({ hooks: { onRevoke } })
    const { created } = await call('peopleInvite', { emails: ['x@example.com'] })
    const ids = [created[0].id]

    expect((await call('peopleRevoke', { ids })).revoked).toHaveLength(1)
    expect((await call('peopleRevoke', { ids })).revoked).toHaveLength(0)
    expect(onRevoke).toHaveBeenCalledTimes(1)

    const again = await call('peopleInvite', { emails: ['x@example.com'] })
    expect(again.created).toHaveLength(1)
    await expect(call('peopleInvitations', { status: 'pending' })).resolves.toMatchObject({
      total: 1,
      pending: 1,
    })
  })

  it('expires, accepts and answers isInvited', async () => {
    vi.useFakeTimers({ now: new Date('2026-03-01') })
    try {
      const { definition, call } = setup({ invitations: { expiresInDays: 1 } })
      await call('peopleInvite', { emails: ['a@example.com', 'b@example.com'] })
      await expect(definition.api.isInvited(memoryCtx(), 'A@example.com')).resolves.toBe(true)

      await definition.triggers.userSignedUp(memoryCtx(), { email: 'A@Example.com' })
      await expect(definition.api.isInvited(memoryCtx(), 'a@example.com')).resolves.toBe(false)

      vi.setSystemTime(new Date('2026-03-03'))
      await expect(definition.api.isInvited(memoryCtx(), 'b@example.com')).resolves.toBe(false)
      const listed = await call('peopleInvitations')
      expect(listed.pending).toBe(0)
      expect(listed.invitations.map((row: any) => row.status).toSorted()).toEqual([
        'accepted',
        'expired',
      ])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('GET /people/profile', () => {
  const event = (id: string, day: number, extra: Record<string, unknown> = {}) => ({
    id,
    event: 'joined',
    occurredAt: new Date(Date.UTC(2026, 0, day)),
    ...extra,
  })

  const siblings = (readers: Record<string, unknown>) =>
    new Map(
      Object.entries(readers).map(([id, historyForUser]) => [
        id,
        { id, api: { historyForUser } } as never,
      ]),
    )

  it('answers 404 for an id with no account', async () => {
    const { call } = setup()
    await expect(call('peopleProfile', { userId: 'ghost' })).rejects.toMatchObject({
      status: 'NOT_FOUND',
      code: 'USER_NOT_FOUND',
    })
  })

  it('is empty and complete without siblings or a host callback', async () => {
    const { definition, call } = setup()
    definition.wire(new Map())

    await expect(call('peopleProfile', { userId: 'ada' })).resolves.toMatchObject({
      user: { id: 'ada' },
      activity: { events: [], truncated: false, unavailable: [], restricted: false },
    })
  })

  it('merges sources newest first, once per source and id, and names known actors', async () => {
    const { definition, call } = setup({
      activity: async () => [
        event('a', 3, { actorId: 'boss' }),
        event('a', 3, { actorId: 'boss' }),
        event('b', 1, { actorId: 'gone' }),
      ],
    })
    definition.wire(siblings({ waitlist: async () => [event('a', 3), event('c', 2)] }))

    const { activity } = await call('peopleProfile', { userId: 'ada' })

    expect(activity.events.map((e: any) => [e.source, e.id, e.actor?.id ?? null])).toEqual([
      ['host', 'a', 'boss'],
      ['waitlist', 'a', null],
      ['waitlist', 'c', null],
      ['host', 'b', 'gone'],
    ])
    expect(activity.events[0].actor).toMatchObject({ email: 'boss@example.com' })
    expect(activity.events[3].actor).toEqual({ id: 'gone', name: null, email: null })
  })

  it('keeps the 50 newest and says that it left some out', async () => {
    const { call } = setup({
      activity: async () => Array.from({ length: 51 }, (_, i) => event(`e${i}`, i + 1)),
    })

    const { activity } = await call('peopleProfile', { userId: 'ada' })

    expect(activity.truncated).toBe(true)
    expect(activity.events).toHaveLength(50)
    expect(activity.events[0].id).toBe('e50')
    expect(activity.events.at(-1).id).toBe('e1')
  })

  it('reports a failed or slow source and still shows the others', async () => {
    vi.useFakeTimers()
    try {
      const { definition, call, errors } = setup({
        activity: async () => [event('h', 1)],
      })
      definition.wire(
        siblings({
          waitlist: () => {
            throw new Error('table is gone')
          },
          'early-access': () => new Promise(() => {}),
        }),
      )

      const pending = call('peopleProfile', { userId: 'ada' })
      await vi.advanceTimersByTimeAsync(3000)
      const { activity } = await pending

      expect(activity.unavailable).toEqual(['early-access', 'waitlist'])
      expect(activity.events.map((e: any) => e.id)).toEqual(['h'])
      expect(errors).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('drops an event with no usable date and marks its source incomplete', async () => {
    const { call } = setup({
      activity: async () => [
        event('ok', 1, { occurredAt: '2026-01-02T00:00:00Z' }),
        event('bad', 1, { occurredAt: 'yesterday' }),
      ],
    })

    const { activity } = await call('peopleProfile', { userId: 'ada' })

    expect(activity.events.map((e: any) => e.id)).toEqual(['ok'])
    expect(activity.unavailable).toEqual(['host'])
  })

  it('needs people.read, and each sibling needs its own read permission', async () => {
    const waitlist = vi.fn(async () => [event('w', 1)])
    const features = vi.fn(async () => [event('f', 2)])
    const directory = fakeDirectory([
      account('ada', { status: 'blocked', banReason: 'chargeback' }),
    ])

    const denied = setup({ directory }, { admin: ['waitlist.read'] })
    await expect(denied.call('peopleProfile', { userId: 'ada' })).rejects.toMatchObject({
      status: 'FORBIDDEN',
      code: 'OPERATION_DENIED',
    })

    const { definition, call } = setup({ directory }, { admin: ['people.read', 'waitlist.read'] })
    definition.wire(siblings({ waitlist, features }))
    const result = await call('peopleProfile', { userId: 'ada' })

    expect(result.activity.events.map((e: any) => e.source)).toEqual(['waitlist'])
    expect(result.activity.restricted).toBe(true)
    expect(result.user).not.toHaveProperty('banReason')
    expect(features).not.toHaveBeenCalled()
  })

  it('lets historyAccess decide a sibling, not the permissions of People', async () => {
    const waitlist = vi.fn(async () => [event('w', 1)])
    // Each Better Auth plugin has its own map: People's never lists `waitlist.read`.
    const { definition, call } = setup({ historyAccess: () => true }, { admin: ['people.read'] })
    definition.wire(siblings({ waitlist }))

    const { activity } = await call('peopleProfile', { userId: 'ada' })

    expect(activity.events.map((e: any) => e.id)).toEqual(['w'])
    expect(activity.restricted).toBe(false)
  })

  it('hides a sibling that historyAccess refuses', async () => {
    const waitlist = vi.fn(async () => [event('w', 1)])
    const { definition, call } = setup({ historyAccess: () => false })
    definition.wire(siblings({ waitlist }))

    const { activity } = await call('peopleProfile', { userId: 'ada' })

    expect(activity).toMatchObject({ events: [], restricted: true })
    expect(waitlist).not.toHaveBeenCalled()
  })

  it('hands sources the email only when the account verified it', async () => {
    const activity = vi.fn(async () => [])
    const { call } = setup({
      directory: fakeDirectory([
        account('ada', { email: 'Ada@Example.com', emailVerified: true }),
        account('bob'),
      ]),
      activity,
    })

    await call('peopleProfile', { userId: 'ada' })
    await call('peopleProfile', { userId: 'bob' })

    expect(activity.mock.calls.map((args: unknown[]) => args[1])).toEqual([
      { userId: 'ada', email: 'ada@example.com', createdAt: new Date('2026-01-01') },
      { userId: 'bob', email: null, createdAt: new Date('2026-01-01') },
    ])
  })
})

describe('peopleDefinition notes', () => {
  it('adds the model and admin-only routes with notes: true, and neither without', () => {
    const off = setup().definition
    const on = setup({ notes: true }).definition

    expect(off.models.map((model) => model.key)).not.toContain('peopleNote')
    expect(off.routes.some((route) => route.path.startsWith('/people/notes'))).toBe(false)
    expect(on.models.map((model) => model.key)).toContain('peopleNote')
    const added = on.routes.filter((route) => route.path.startsWith('/people/notes'))
    expect(added.map((route) => [route.method, route.path, route.auth])).toEqual([
      ['GET', '/people/notes', 'admin'],
      ['POST', '/people/notes/create', 'admin'],
      ['POST', '/people/notes/update', 'admin'],
      ['POST', '/people/notes/delete', 'admin'],
    ])
  })

  it('indexes notes by account and age, and by no column alone', () => {
    const model = setup({ notes: true }).definition.models.find(({ key }) => key === 'peopleNote')

    expect(model?.indexes).toEqual([{ fields: ['userId', 'createdAt'] }])
    expect(Object.values(model?.fields ?? {}).some((field) => field.index)).toBe(false)
  })

  it('lets a moderator without the write grant delete, and write nothing', async () => {
    const { call } = setup(
      { notes: true },
      { admin: ['people.read', 'people.notes.read', 'people.notes.moderate'] },
    )

    await expect(call('peopleCreateNote', { userId: 'ada', body: 'x' })).rejects.toMatchObject({
      status: 'FORBIDDEN',
    })
    await expect(call('peopleDeleteNote', { userId: 'ada', id: 'n', version: 1 })).resolves.toEqual(
      {
        deleted: false,
      },
    )
  })

  it('refuses every write to a caller who may only read', async () => {
    const { call } = setup({ notes: true }, { admin: ['people.read', 'people.notes.read'] })
    const ref = { userId: 'ada', id: 'n', version: 1 }

    for (const write of [
      call('peopleCreateNote', { userId: 'ada', body: 'x' }),
      call('peopleUpdateNote', { ...ref, body: 'x' }),
      call('peopleDeleteNote', ref),
    ]) {
      await expect(write).rejects.toMatchObject({ status: 'FORBIDDEN' })
    }
    await expect(call('peopleNotes', { userId: 'ada' })).resolves.toEqual({ notes: [], total: 0 })
  })
})

describe('peopleDefinition sessions', () => {
  const soon = new Date(Date.now() + 60_000)
  const held = {
    id: 's1',
    device: 'Chrome · macOS',
    createdAt: new Date('2026-12-01'),
    expiresAt: soon,
    token: 'secret-token',
    ipAddress: '203.0.113.7',
  }
  const full = () =>
    fakeDirectory(undefined, {
      listUserSessions: vi.fn(async () => ({
        sessions: [held, { ...held, id: 's2', expiresAt: new Date('2020-01-01') }],
      })),
      revokeUserSession: vi.fn(async () => true),
      revokeAllUserSessions: vi.fn(async () => {}),
    })

  it('returns only its own fields of the live sessions a directory holds', async () => {
    const { call } = setup({ directory: full(), sessions: true })

    const result = await call('peopleSessions', { userId: 'ada' })

    expect(result).toEqual({
      sessions: [
        {
          id: 's1',
          device: 'Chrome · macOS',
          createdAt: held.createdAt,
          expiresAt: soon,
          current: false,
        },
      ],
      truncated: false,
      ownAccount: false,
      revocationDelaySeconds: 0,
    })
  })

  it('marks a session current only on the account of the caller', async () => {
    const directory = fakeDirectory(undefined, {
      listUserSessions: vi.fn(async () => ({ sessions: [{ ...held, current: true }] })),
    })
    const { call } = setup({ directory, sessions: true })

    await expect(call('peopleSessions', { userId: 'ada' })).resolves.toMatchObject({
      ownAccount: false,
      sessions: [{ current: false }],
    })
  })

  it('offers only what the directory can do', async () => {
    const directory = fakeDirectory(undefined, {
      revokeAllUserSessions: vi.fn(async () => {}),
    })
    const { call } = setup({ directory, sessions: true })

    await expect(call('peopleConfig')).resolves.toMatchObject({
      sessionsEnabled: true,
      canListSessions: false,
      canRevokeSession: false,
      canRevokeAllSessions: true,
    })
    for (const [route, input] of [
      ['peopleSessions', { userId: 'ada' }],
      ['peopleRevokeSession', { userId: 'ada', sessionId: 's1' }],
    ] as const) {
      await expect(call(route, input)).rejects.toMatchObject({ code: 'SESSIONS_UNAVAILABLE' })
    }
    await expect(call('peopleRevokeAllSessions', { userId: 'ada' })).resolves.toEqual({
      userId: 'ada',
      ownAccount: false,
    })
  })

  it.each([
    ['peopleSessions', 'people.sessions.read'],
    ['peopleRevokeSession', 'people.sessions.revoke'],
    ['peopleRevokeAllSessions', 'people.sessions.revoke-all'],
  ] as const)('%s takes people.read and %s', async (route, operation) => {
    const input = { userId: 'ada', sessionId: 's1' }
    const others = [
      'people.sessions.read',
      'people.sessions.revoke',
      'people.sessions.revoke-all',
    ].filter((id) => id !== operation) as Permissions[string]
    for (const grants of [['people.read', ...others], [operation]] as const) {
      const directory = full()
      const { call } = setup({ directory, sessions: true }, { admin: grants })
      await expect(call(route, input)).rejects.toMatchObject({ code: 'OPERATION_DENIED' })
      expect(directory.listUserSessions).not.toHaveBeenCalled()
      expect(directory.revokeUserSession).not.toHaveBeenCalled()
      expect(directory.revokeAllUserSessions).not.toHaveBeenCalled()
    }
    const granted = setup(
      { directory: full(), sessions: true },
      { admin: ['people.read', operation] },
    )
    await expect(granted.call(route, input)).resolves.toBeDefined()
  })

  it('answers and logs a directory failure without its text', async () => {
    const directory = fakeDirectory(undefined, {
      revokeUserSession: vi.fn(async () => {
        throw new Error('no key secret-token')
      }),
    })
    const { call, errors } = setup({ directory, sessions: true })

    const failure = await call('peopleRevokeSession', { userId: 'ada', sessionId: 's1' }).catch(
      (error: Error) => error,
    )

    expect(failure).toMatchObject({ status: 'CONFLICT', code: 'SESSIONS_FAILED' })
    expect(errors).toHaveBeenCalledWith('admin-kit: could not end the session', {
      userId: 'ada',
      error: 'Error',
    })
    expect(JSON.stringify([failure.message, errors.mock.calls])).not.toContain('secret-token')
  })
})

describe('purgeUser', () => {
  it('removes the tags and notes of one account, without the privacy options', async () => {
    const { call, definition } = setup({
      tags: true,
      notes: true,
      directory: fakeDirectory(undefined, {
        findUsersByIds: async (_ctx, ids) => ids.map((id) => account(id)),
      }),
    })
    const tag = await call('peopleCreateTag', { name: 'Beta' })
    await call('peopleAssignTags', { tagIds: [tag.id], userIds: ['ada', 'bob'] })
    await call('peopleCreateNote', { userId: 'ada', body: 'About Ada' })
    await call('peopleCreateNote', { userId: 'bob', body: 'About Bob' })

    await definition.api.purgeUser(memoryCtx(), { userId: 'ada' })

    await expect(call('peopleNotes', { userId: 'ada' })).resolves.toMatchObject({ total: 0 })
    await expect(call('peopleNotes', { userId: 'bob' })).resolves.toMatchObject({ total: 1 })
    const tagged = await call('peopleList', { tags: tag.id })
    expect(tagged.users.map((user: DirectoryUser) => user.id)).toEqual(['bob'])
  })
})

describe('invite codes on a host of its own', () => {
  const ids = (definition: ReturnType<typeof setup>['definition']) =>
    definition.routes.map((route) => route.id).filter((id) => id.includes('InviteCode'))

  it('stays off until the host gives an atomic write', async () => {
    const { call, definition } = setup({ inviteCodes: true })

    expect(ids(definition)).toEqual([])
    expect(JSON.stringify(definition.models)).not.toContain('peopleInviteCode')
    await expect(call('peopleConfig')).resolves.not.toHaveProperty('inviteCodesEnabled')
    await expect(call('peopleCreateInviteCode', { maxUses: 1 })).rejects.toMatchObject({
      code: 'INVITE_CODES_UNAVAILABLE',
    })
  })

  it('creates codes through the host store and reports what is left', async () => {
    const compareAndSet = vi.fn(async () => true)
    const { call, definition } = setup({ inviteCodes: { atomic: { compareAndSet } } })

    expect(ids(definition)).toHaveLength(3)
    await call('peopleCreateInviteCode', { maxUses: 2 })

    await expect(call('peopleInviteCodes')).resolves.toMatchObject({
      total: 1,
      inviteCodes: [{ used: 0, remaining: 2, status: 'active' }],
    })
  })
})
