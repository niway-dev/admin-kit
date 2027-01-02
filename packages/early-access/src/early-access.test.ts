import { policies } from '@admin-kit/core'
import { describe, expect, it, vi } from 'vitest'
import { earlyAccess } from './plugin'
import { createHarness } from './test-harness'

const statusOf = async (promise: Promise<unknown>) => {
  try {
    await promise
  } catch (error) {
    return (error as { statusCode?: number }).statusCode
  }
  return 200
}

const FEATURES = ['cloud-beta', 'alpha'] as const

async function setup<const P extends ReturnType<typeof earlyAccess<any, any>>>(
  plugin: P,
  authOptions?: Parameters<typeof createHarness>[1],
) {
  const h = await createHarness(plugin, authOptions)
  const adminHeaders = await h.sessionFor('boss@example.com', 'admin')
  const ada = await h.verifiedSessionFor('ada@example.com')
  const bob = await h.verifiedSessionFor('bob@example.com')
  const idOf = (email: string) =>
    (h.sqlite.prepare('SELECT id FROM user WHERE email = ?').get(email) as { id: string }).id
  return { ...h, adminHeaders, ada, bob, idOf }
}

/** Ada asks for `feature`; returns the stored entry id. */
async function adaRequests(h: Awaited<ReturnType<typeof setup>>, feature = 'alpha') {
  await h.auth.api.earlyAccessRequest({ headers: h.ada, body: { feature } })
  const { entries } = await h.auth.api.earlyAccessList({ headers: h.adminHeaders, query: {} })
  return entries.find((e) => e.userId === h.idOf('ada@example.com') && e.feature === feature)!.id
}

describe('typed features', () => {
  it('types the flag and the plugin from the features config', async () => {
    const plugin = earlyAccess({ features: FEATURES })
    const h = await setup(plugin)

    expect(plugin.features).toEqual(['cloud-beta', 'alpha'])
    expect(await plugin.hasEarlyAccess(h.idOf('ada@example.com'), 'alpha')).toBe(false)
    // @ts-expect-error 'beta' is not one of the configured features
    await expect(plugin.hasEarlyAccess(h.idOf('ada@example.com'), 'beta')).rejects.toThrow(
      /Unknown feature/,
    )
  })

  it('rejects an unknown feature at runtime on every user and admin call', async () => {
    const h = await setup(earlyAccess({ features: FEATURES }))

    expect(
      await statusOf(
        h.auth.api.earlyAccessRequest({ headers: h.ada, body: { feature: 'beta' } as never }),
      ),
    ).toBe(400)
    expect(
      await statusOf(
        h.auth.api.earlyAccessStatus({ headers: h.ada, query: { feature: 'beta' } as never }),
      ),
    ).toBe(400)
    expect(
      await statusOf(
        h.auth.api.earlyAccessGrant({
          headers: h.adminHeaders,
          body: { feature: 'beta', email: 'ada@example.com' } as never,
        }),
      ),
    ).toBe(400)
  })

  it('refuses an empty or repeating feature list at startup', () => {
    expect(() => earlyAccess({ features: [] as never })).toThrow(/non-empty/)
    expect(() => earlyAccess({ features: ['a', 'a'] })).toThrow(/repeat/)
  })
})

describe('request and status', () => {
  it('starts as none, becomes pending, and is idempotent per user and feature', async () => {
    const onRequest = vi.fn()
    const h = await setup(earlyAccess({ features: FEATURES, hooks: { onRequest } }))
    const status = () =>
      h.auth.api.earlyAccessStatus({ headers: h.ada, query: { feature: 'alpha' } })

    expect(await status()).toEqual({ status: 'none' })

    const first = await h.auth.api.earlyAccessRequest({
      headers: h.ada,
      body: { feature: 'alpha', note: 'I run the beta program' },
    })
    const again = await h.auth.api.earlyAccessRequest({
      headers: h.ada,
      body: { feature: 'alpha' },
    })

    expect(first).toEqual({ status: 'pending', alreadyRequested: false })
    expect(again).toEqual({ status: 'pending', alreadyRequested: true })
    expect(await status()).toEqual({ status: 'pending' })
    expect(onRequest).toHaveBeenCalledTimes(1)
    expect(onRequest.mock.calls[0]![0]).toMatchObject({
      entry: { feature: 'alpha', status: 'pending', note: 'I run the beta program' },
      user: { email: 'ada@example.com' },
    })

    // Another feature and another person are separate entries.
    await h.auth.api.earlyAccessRequest({ headers: h.ada, body: { feature: 'cloud-beta' } })
    await h.auth.api.earlyAccessRequest({ headers: h.bob, body: { feature: 'alpha' } })
    expect(onRequest).toHaveBeenCalledTimes(3)
  })

  it('stays idempotent when the same request arrives concurrently', async () => {
    const onRequest = vi.fn()
    const h = await setup(earlyAccess({ features: FEATURES, hooks: { onRequest } }))

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        h.auth.api.earlyAccessRequest({ headers: h.ada, body: { feature: 'alpha' } }),
      ),
    )

    expect(results.filter((r) => !r.alreadyRequested)).toHaveLength(1)
    expect(onRequest).toHaveBeenCalledTimes(1)
    expect((await h.auth.api.earlyAccessStats({ headers: h.adminHeaders })).total).toBe(1)
  })

  it('needs a session', async () => {
    const h = await setup(earlyAccess({ features: FEATURES }))
    expect(await statusOf(h.auth.api.earlyAccessRequest({ body: { feature: 'alpha' } }))).toBe(401)
    expect(await statusOf(h.auth.api.earlyAccessStatus({ query: { feature: 'alpha' } }))).toBe(401)
  })

  it('does not let a rejected or revoked person ask again', async () => {
    const onRequest = vi.fn()
    const h = await setup(earlyAccess({ features: FEATURES, hooks: { onRequest } }))
    const id = await adaRequests(h)
    await h.auth.api.earlyAccessReject({ headers: h.adminHeaders, body: { id } })

    const again = await h.auth.api.earlyAccessRequest({
      headers: h.ada,
      body: { feature: 'alpha' },
    })

    expect(again).toEqual({ status: 'rejected', alreadyRequested: true })
    expect(onRequest).toHaveBeenCalledTimes(1)
  })
})

describe('autoApprove', () => {
  it('approves every request, firing onRequest then onApprove with no actor', async () => {
    const calls: string[] = []
    const h = await setup(
      earlyAccess({
        features: FEATURES,
        autoApprove: true,
        hooks: {
          onRequest: () => void calls.push('request'),
          onApprove: ({ actor }) => void calls.push(`approve:${actor}`),
        },
      }),
    )

    const res = await h.auth.api.earlyAccessRequest({ headers: h.ada, body: { feature: 'alpha' } })

    expect(res).toEqual({ status: 'approved', alreadyRequested: false })
    expect(calls).toEqual(['request', 'approve:null'])
  })

  it('decides per user and feature, and fails closed when the rule throws', async () => {
    const plugin = earlyAccess({
      features: FEATURES,
      autoApprove: ({ user, feature }) => {
        if (user.email === 'bob@example.com') throw new Error('rule is broken')
        return feature === 'alpha'
      },
    })
    const h = await setup(plugin)
    const request = (headers: Headers, feature: 'alpha' | 'cloud-beta') =>
      h.auth.api.earlyAccessRequest({ headers, body: { feature } })

    expect((await request(h.ada, 'alpha')).status).toBe('approved')
    expect((await request(h.ada, 'cloud-beta')).status).toBe('pending')
    expect((await request(h.bob, 'alpha')).status).toBe('pending')
    expect(await plugin.hasEarlyAccess(h.idOf('ada@example.com'), 'alpha')).toBe(true)
    expect(await plugin.hasEarlyAccess(h.idOf('bob@example.com'), 'alpha')).toBe(false)
  })
})

describe('autoApprove and unverified emails', () => {
  it('never auto-approves an unverified email, and does not even ask the rule', async () => {
    const rule = vi.fn(({ user }: { user: { email: string } }) => user.email.endsWith('@niway.dev'))
    const plugin = earlyAccess({ features: FEATURES, autoApprove: rule })
    const h = await setup(plugin)
    // Anyone can sign up with an address on the company domain.
    const claimer = await h.sessionFor('attacker-claims@niway.dev')

    const res = await h.auth.api.earlyAccessRequest({
      headers: claimer,
      body: { feature: 'alpha' },
    })

    expect(res.status).toBe('pending')
    expect(rule).not.toHaveBeenCalled()
    expect(await plugin.hasEarlyAccess(h.idOf('attacker-claims@niway.dev'), 'alpha')).toBe(false)
  })

  it('passes emailVerified to the rule and approves a verified user', async () => {
    const rule = vi.fn((_input: { user: { email: string; emailVerified?: boolean } }) => true)
    const h = await setup(earlyAccess({ features: FEATURES, autoApprove: rule }))
    const staff = await h.verifiedSessionFor('ops@niway.dev')

    const res = await h.auth.api.earlyAccessRequest({ headers: staff, body: { feature: 'alpha' } })

    expect(res.status).toBe('approved')
    expect(rule.mock.calls[0]![0]).toMatchObject({
      user: { email: 'ops@niway.dev', emailVerified: true },
    })
  })

  it('applies to autoApprove: true as well, unless the host opts out', async () => {
    const strict = await setup(earlyAccess({ features: FEATURES, autoApprove: true }))
    const unverified = await strict.sessionFor('new@example.com')
    expect(
      (
        await strict.auth.api.earlyAccessRequest({
          headers: unverified,
          body: { feature: 'alpha' },
        })
      ).status,
    ).toBe('pending')

    const lax = await setup(
      earlyAccess({ features: FEATURES, autoApprove: true, requireVerifiedEmail: false }),
    )
    const other = await lax.sessionFor('new@example.com')
    expect(
      (await lax.auth.api.earlyAccessRequest({ headers: other, body: { feature: 'alpha' } }))
        .status,
    ).toBe('approved')
  })
})

describe('the flag follows approve, revoke and grant immediately', () => {
  it('walks one person through the whole lifecycle', async () => {
    const plugin = earlyAccess({ features: FEATURES })
    const h = await setup(plugin)
    const ada = h.idOf('ada@example.com')
    const id = await adaRequests(h)

    expect(await plugin.hasEarlyAccess(ada, 'alpha')).toBe(false)

    await h.auth.api.earlyAccessApprove({ headers: h.adminHeaders, body: { id } })
    expect(await plugin.hasEarlyAccess(ada, 'alpha')).toBe(true)
    expect(
      await h.auth.api.earlyAccessStatus({ headers: h.ada, query: { feature: 'alpha' } }),
    ).toEqual({
      status: 'approved',
    })
    // The flag is per feature.
    expect(await plugin.hasEarlyAccess(ada, 'cloud-beta')).toBe(false)

    await h.auth.api.earlyAccessRevoke({ headers: h.adminHeaders, body: { id } })
    expect(await plugin.hasEarlyAccess(ada, 'alpha')).toBe(false)
    expect(
      await h.auth.api.earlyAccessStatus({ headers: h.ada, query: { feature: 'alpha' } }),
    ).toEqual({
      status: 'revoked',
    })

    const granted = await h.auth.api.earlyAccessGrant({
      headers: h.adminHeaders,
      body: { feature: 'alpha', userId: ada },
    })
    expect(granted).toMatchObject({ changed: true, entry: { id, status: 'approved' } })
    expect(await plugin.hasEarlyAccess(ada, 'alpha')).toBe(true)
  })

  it('grants a person who never asked, by email or by id', async () => {
    const onApprove = vi.fn()
    const onRequest = vi.fn()
    const plugin = earlyAccess({ features: FEATURES, hooks: { onApprove, onRequest } })
    const h = await setup(plugin)

    const byEmail = await h.auth.api.earlyAccessGrant({
      headers: h.adminHeaders,
      body: { feature: 'cloud-beta', email: ' Bob@Example.com ', note: 'design partner' },
    })
    const byId = await h.auth.api.earlyAccessGrant({
      headers: h.adminHeaders,
      body: { feature: 'alpha', userId: h.idOf('ada@example.com') },
    })

    expect(byEmail).toMatchObject({
      changed: true,
      entry: { userId: h.idOf('bob@example.com'), status: 'approved', note: 'design partner' },
    })
    expect(byId.changed).toBe(true)
    expect(await plugin.hasEarlyAccess(h.idOf('bob@example.com'), 'cloud-beta')).toBe(true)
    expect(await plugin.hasEarlyAccess(h.idOf('ada@example.com'), 'alpha')).toBe(true)
    expect(onApprove).toHaveBeenCalledTimes(2)
    expect(onApprove.mock.calls[0]![0]).toMatchObject({ actor: { email: 'boss@example.com' } })
    expect(onRequest).not.toHaveBeenCalled()
  })

  it('leaves an already approved entry alone and fires nothing', async () => {
    const onApprove = vi.fn()
    const h = await setup(earlyAccess({ features: FEATURES, hooks: { onApprove } }))
    const body = { feature: 'alpha' as const, email: 'ada@example.com' }
    await h.auth.api.earlyAccessGrant({ headers: h.adminHeaders, body })

    const again = await h.auth.api.earlyAccessGrant({ headers: h.adminHeaders, body })

    expect(again).toMatchObject({ changed: false, entry: { status: 'approved' } })
    expect(onApprove).toHaveBeenCalledTimes(1)
  })

  it('fires onApprove once when grants race', async () => {
    const onApprove = vi.fn()
    const h = await setup(earlyAccess({ features: FEATURES, hooks: { onApprove } }))

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        h.auth.api.earlyAccessGrant({
          headers: h.adminHeaders,
          body: { feature: 'alpha', email: 'ada@example.com' },
        }),
      ),
    )

    expect(results.filter((r) => r.changed)).toHaveLength(1)
    expect(onApprove).toHaveBeenCalledTimes(1)
    expect((await h.auth.api.earlyAccessStats({ headers: h.adminHeaders })).total).toBe(1)
  })

  it('answers 404 for an unknown user and 400 unless exactly one of userId or email is sent', async () => {
    const h = await setup(earlyAccess({ features: FEATURES }))
    const grant = (body: Record<string, unknown>) =>
      statusOf(h.auth.api.earlyAccessGrant({ headers: h.adminHeaders, body: body as never }))

    expect(await grant({ feature: 'alpha', email: 'nobody@example.com' })).toBe(404)
    expect(await grant({ feature: 'alpha', userId: 'missing' })).toBe(404)
    expect(await grant({ feature: 'alpha' })).toBe(400)
    expect(await grant({ feature: 'alpha', userId: 'x', email: 'ada@example.com' })).toBe(400)
  })
})

describe('lifecycle and hooks', () => {
  it('fires each hook once with the entry and the acting admin', async () => {
    const hooks = { onApprove: vi.fn(), onReject: vi.fn(), onRevoke: vi.fn() }
    const h = await setup(earlyAccess({ features: FEATURES, hooks }))
    const a = await adaRequests(h, 'alpha')
    const b = await adaRequests(h, 'cloud-beta')

    await h.auth.api.earlyAccessApprove({ headers: h.adminHeaders, body: { id: a } })
    await h.auth.api.earlyAccessRevoke({ headers: h.adminHeaders, body: { id: a } })
    await h.auth.api.earlyAccessReject({ headers: h.adminHeaders, body: { id: b } })

    for (const [name, status] of [
      ['onApprove', 'approved'],
      ['onRevoke', 'revoked'],
      ['onReject', 'rejected'],
    ] as const) {
      expect(hooks[name], name).toHaveBeenCalledTimes(1)
      expect(hooks[name].mock.calls[0]![0], name).toMatchObject({
        entry: { status, userId: h.idOf('ada@example.com') },
        actor: { email: 'boss@example.com' },
      })
    }
  })

  it('fires onApprove once even when approvals race', async () => {
    const onApprove = vi.fn()
    const h = await setup(earlyAccess({ features: FEATURES, hooks: { onApprove } }))
    const id = await adaRequests(h)

    const outcomes = await Promise.all(
      Array.from({ length: 5 }, () =>
        statusOf(h.auth.api.earlyAccessApprove({ headers: h.adminHeaders, body: { id } })),
      ),
    )

    expect(outcomes.filter((s) => s === 200)).toHaveLength(1)
    expect(outcomes.filter((s) => s === 409)).toHaveLength(4)
    expect(onApprove).toHaveBeenCalledTimes(1)
  })

  it('only moves along the allowed transitions', async () => {
    const h = await setup(earlyAccess({ features: FEATURES }))
    const id = await adaRequests(h)
    const call = (name: 'Approve' | 'Reject' | 'Revoke') =>
      statusOf(h.auth.api[`earlyAccess${name}`]({ headers: h.adminHeaders, body: { id } }))

    expect(await call('Revoke')).toBe(409) // pending cannot be revoked
    expect(await call('Reject')).toBe(200)
    expect(await call('Approve')).toBe(409) // a rejection is final; grant overrides it
    expect(await call('Revoke')).toBe(409)
    expect(
      await statusOf(
        h.auth.api.earlyAccessApprove({ headers: h.adminHeaders, body: { id: 'nope' } }),
      ),
    ).toBe(404)
  })

  it('keeps the transition when a hook throws', async () => {
    const onApprove = vi.fn().mockRejectedValue(new Error('provisioning down'))
    const h = await setup(earlyAccess({ features: FEATURES, hooks: { onApprove } }))
    const id = await adaRequests(h)

    const res = await h.auth.api.earlyAccessApprove({ headers: h.adminHeaders, body: { id } })

    expect(res.entry).toMatchObject({ status: 'approved' })
    expect(onApprove).toHaveBeenCalledTimes(1)
  })

  it('bulk-approves, bulk-rejects and bulk-revokes, reporting skipped and missing ids', async () => {
    const hooks = { onApprove: vi.fn(), onReject: vi.fn(), onRevoke: vi.fn() }
    const h = await setup(earlyAccess({ features: FEATURES, hooks }))
    const a = await adaRequests(h, 'alpha')
    const b = await adaRequests(h, 'cloud-beta')
    await h.auth.api.earlyAccessRequest({ headers: h.bob, body: { feature: 'alpha' } })
    const { entries } = await h.auth.api.earlyAccessList({ headers: h.adminHeaders, query: {} })
    const c = entries.find((e) => e.userId === h.idOf('bob@example.com'))!.id
    await h.auth.api.earlyAccessReject({ headers: h.adminHeaders, body: { id: c } })
    hooks.onReject.mockClear()

    const approved = await h.auth.api.earlyAccessBulkApprove({
      headers: h.adminHeaders,
      body: { ids: [a, b, b, c, 'missing'] },
    })
    expect(approved.updated.map((e) => e.id)).toEqual([a, b])
    expect(approved.skipped).toEqual([{ id: c, status: 'rejected' }])
    expect(approved.notFound).toEqual(['missing'])
    expect(hooks.onApprove).toHaveBeenCalledTimes(2)

    const revoked = await h.auth.api.earlyAccessBulkRevoke({
      headers: h.adminHeaders,
      body: { ids: [a, b] },
    })
    expect(revoked.updated).toHaveLength(2)
    expect(hooks.onRevoke).toHaveBeenCalledTimes(2)

    // Both are revoked now, so none of them can be rejected.
    const rejected = await h.auth.api.earlyAccessBulkReject({
      headers: h.adminHeaders,
      body: { ids: [a, b] },
    })
    expect(rejected.updated).toHaveLength(0)
    expect(hooks.onReject).not.toHaveBeenCalled()

    expect(await h.auth.api.earlyAccessStats({ headers: h.adminHeaders })).toEqual({
      total: 3,
      pending: 0,
      approved: 0,
      rejected: 1,
      revoked: 2,
    })
  })
})

describe('bulk grant', () => {
  it('grants each account once, and reports the skipped and the failed ones', async () => {
    const onApprove = vi.fn((_payload: { entry: { userId: string } }) => {})
    const h = await setup(earlyAccess({ features: FEATURES, hooks: { onApprove } }))
    const ada = h.idOf('ada@example.com')
    const bob = h.idOf('bob@example.com')
    // Ada has access already; Bob only asked for it.
    await h.auth.api.earlyAccessGrant({
      headers: h.adminHeaders,
      body: { feature: 'alpha', userId: ada },
    })
    await h.auth.api.earlyAccessRequest({ headers: h.bob, body: { feature: 'alpha' } })
    onApprove.mockClear()

    const grant = () =>
      h.auth.api.earlyAccessBulkGrant({
        headers: h.adminHeaders,
        body: { feature: 'alpha', userIds: [ada, bob, bob, 'ghost'] },
      })
    expect((await grant()).results).toEqual([
      { userId: ada, status: 'skipped' },
      { userId: bob, status: 'granted' },
      { userId: 'ghost', status: 'failed', error: expect.any(String) },
    ])
    expect(onApprove.mock.calls.map(([payload]) => payload.entry.userId)).toEqual([bob])

    expect((await grant()).results.map((r) => r.status)).toEqual(['skipped', 'skipped', 'failed'])
    expect(onApprove).toHaveBeenCalledTimes(1)
  })

  it('reports a failed onApprove next to the saved grant', async () => {
    const h = await setup(
      earlyAccess({
        features: FEATURES,
        hooks: {
          onApprove: () => {
            throw new Error('mailer down')
          },
        },
      }),
    )
    const { results } = await h.auth.api.earlyAccessBulkGrant({
      headers: h.adminHeaders,
      body: { feature: 'alpha', userIds: [h.idOf('ada@example.com')] },
    })
    expect(results).toMatchObject([{ status: 'granted', hookError: expect.any(String) }])
    expect(await h.auth.api.earlyAccessStats({ headers: h.adminHeaders })).toMatchObject({
      approved: 1,
    })
  })

  it('keeps required fields: a grant without them is refused, and with them stores them', async () => {
    const h = await setup(
      earlyAccess({
        features: FEATURES,
        additionalFields: { seats: { type: 'number', required: true } },
      }),
    )
    const userIds = [h.idOf('ada@example.com'), h.idOf('bob@example.com')]
    const grant = (extra: Record<string, unknown>) =>
      h.auth.api.earlyAccessBulkGrant({
        headers: h.adminHeaders,
        body: { feature: 'alpha', userIds, ...extra } as never,
      })

    expect(await statusOf(grant({}))).toBe(400)
    expect((await grant({ seats: 3 })).results.map((r) => r.status)).toEqual(['granted', 'granted'])
    const { entries } = await h.auth.api.earlyAccessList({ headers: h.adminHeaders, query: {} })
    expect(entries.map((entry) => (entry as unknown as { seats: number }).seats)).toEqual([3, 3])
  })
})

const calls = (h: Awaited<ReturnType<typeof setup>>, headers?: Headers) => ({
  config: () => h.auth.api.earlyAccessConfig({ headers }),
  list: () => h.auth.api.earlyAccessList({ headers, query: {} }),
  stats: () => h.auth.api.earlyAccessStats({ headers }),
  approve: () => h.auth.api.earlyAccessApprove({ headers, body: { id: 'x' } }),
  reject: () => h.auth.api.earlyAccessReject({ headers, body: { id: 'x' } }),
  revoke: () => h.auth.api.earlyAccessRevoke({ headers, body: { id: 'x' } }),
  grant: () => h.auth.api.earlyAccessGrant({ headers, body: { feature: 'alpha', userId: 'x' } }),
  bulkApprove: () => h.auth.api.earlyAccessBulkApprove({ headers, body: { ids: ['x'] } }),
  bulkReject: () => h.auth.api.earlyAccessBulkReject({ headers, body: { ids: ['x'] } }),
  bulkRevoke: () => h.auth.api.earlyAccessBulkRevoke({ headers, body: { ids: ['x'] } }),
  bulkGrant: () =>
    h.auth.api.earlyAccessBulkGrant({ headers, body: { feature: 'alpha', userIds: ['x'] } }),
  runAction: () =>
    h.auth.api.earlyAccessRunAction({ headers, body: { actionId: 'noop', ids: ['x'] } }),
})

describe('admin access', () => {
  it('answers 403 to a signed-in non-admin on every admin endpoint', async () => {
    const h = await setup(earlyAccess({ features: FEATURES }))
    for (const [name, call] of Object.entries(calls(h, h.ada))) {
      expect(await statusOf(call()), name).toBe(403)
    }
  })

  it('answers 401 to a request without a session', async () => {
    const h = await setup(earlyAccess({ features: FEATURES }))
    for (const [name, call] of Object.entries(calls(h))) {
      expect(await statusOf(call()), name).toBe(401)
    }
  })

  it('does not let a non-admin approve their own request', async () => {
    const plugin = earlyAccess({ features: FEATURES })
    const h = await setup(plugin)
    const id = await adaRequests(h)

    expect(await statusOf(h.auth.api.earlyAccessApprove({ headers: h.ada, body: { id } }))).toBe(
      403,
    )
    expect(await plugin.hasEarlyAccess(h.idOf('ada@example.com'), 'alpha')).toBe(false)
  })

  it('accepts a custom admin predicate instead of the role', async () => {
    const h = await createHarness(
      earlyAccess({
        features: FEATURES,
        isAdmin: ({ user }) => user.email.endsWith('@niway.dev'),
      }),
    )
    const staff = await h.sessionFor('ops@niway.dev')
    const other = await h.sessionFor('ops@example.com', 'admin')

    expect((await h.auth.api.earlyAccessStats({ headers: staff })).total).toBe(0)
    expect(await statusOf(h.auth.api.earlyAccessStats({ headers: other }))).toBe(403)
  })
})

describe('list', () => {
  it('shows who asked, filters, sorts and paginates', async () => {
    const h = await setup(earlyAccess({ features: FEATURES }))
    await h.auth.api.earlyAccessRequest({ headers: h.ada, body: { feature: 'alpha' } })
    await h.auth.api.earlyAccessRequest({ headers: h.ada, body: { feature: 'cloud-beta' } })
    await h.auth.api.earlyAccessRequest({ headers: h.bob, body: { feature: 'alpha' } })
    const list = (query: Record<string, string | number>) =>
      h.auth.api.earlyAccessList({ headers: h.adminHeaders, query: query as never })

    const all = await list({})
    expect(all.total).toBe(3)
    expect(all.entries.map((e) => e.user?.email).toSorted()).toEqual([
      'ada@example.com',
      'ada@example.com',
      'bob@example.com',
    ])
    expect(all.entries[0]!.user).toMatchObject({ name: 'Person' })

    expect((await list({ feature: 'alpha' })).total).toBe(2)
    expect((await list({ userId: h.idOf('bob@example.com') })).total).toBe(1)
    expect((await list({ status: 'approved' })).total).toBe(0)
    const page = await list({ limit: 1, offset: 1, sortBy: 'feature', sortDirection: 'asc' })
    expect(page).toMatchObject({ total: 3, limit: 1, offset: 1 })
    expect(page.entries[0]!.feature).toBe('alpha')
    expect(await statusOf(list({ sortBy: 'requestKey' }))).toBe(400)
    expect(await statusOf(list({ feature: 'beta' }))).toBe(400)
  })
})

const withFields = (onRequest = vi.fn()) =>
  earlyAccess({
    features: FEATURES,
    additionalFields: {
      plan: { type: ['free', 'pro'], required: true, label: 'Plan' },
      company: { type: 'string' },
      seats: { type: 'number' },
    },
    hooks: { onRequest },
  })

it('validates, stores, lists and passes them to hooks', async () => {
  const onRequest = vi.fn()
  const h = await setup(withFields(onRequest))

  await h.auth.api.earlyAccessRequest({
    headers: h.ada,
    body: { feature: 'alpha', plan: 'pro', company: 'Analytical Engines', seats: 4 } as never,
  })

  const expected = { plan: 'pro', company: 'Analytical Engines', seats: 4 }
  expect(onRequest.mock.calls[0]![0].entry).toMatchObject(expected)
  const { entries } = await h.auth.api.earlyAccessList({ headers: h.adminHeaders, query: {} })
  expect(entries[0]).toMatchObject(expected)
})

describe('custom names and extra fields', () => {
  it('renames the table and columns without changing the API shape', async () => {
    const plugin = earlyAccess({
      features: FEATURES,
      schema: {
        earlyAccess: {
          modelName: 'feature_access',
          fields: { feature: 'feature_name', createdAt: 'asked_at', userId: 'account_id' },
        },
      },
    })
    const h = await setup(plugin)

    await h.auth.api.earlyAccessRequest({ headers: h.ada, body: { feature: 'alpha' } })

    const names = (
      h.sqlite.prepare('PRAGMA table_info(feature_access)').all() as { name: string }[]
    ).map((c) => c.name)
    expect(names).toEqual(expect.arrayContaining(['feature_name', 'asked_at', 'account_id']))
    expect(names).not.toContain('feature')
    expect(
      h.sqlite.prepare("SELECT name FROM sqlite_master WHERE name = 'earlyAccess'").all(),
    ).toEqual([])

    const { entries } = await h.auth.api.earlyAccessList({ headers: h.adminHeaders, query: {} })
    expect(entries[0]).toMatchObject({ feature: 'alpha', status: 'pending' })
    expect(await plugin.hasEarlyAccess(h.idOf('ada@example.com'), 'alpha')).toBe(false)
    await h.auth.api.earlyAccessGrant({
      headers: h.adminHeaders,
      body: { feature: 'alpha', email: 'ada@example.com' },
    })
    expect(await plugin.hasEarlyAccess(h.idOf('ada@example.com'), 'alpha')).toBe(true)
  })

  it('deletes a user’s requests with the user', async () => {
    const h = await setup(earlyAccess({ features: FEATURES }))
    await h.auth.api.earlyAccessRequest({ headers: h.ada, body: { feature: 'alpha' } })
    h.sqlite.exec('PRAGMA foreign_keys = ON')

    h.sqlite.prepare('DELETE FROM user WHERE email = ?').run('ada@example.com')

    expect((await h.auth.api.earlyAccessStats({ headers: h.adminHeaders })).total).toBe(0)
  })

  it('refuses an extra field that shadows a field the kit owns', () => {
    for (const name of ['status', 'requestKey', 'email']) {
      expect(() =>
        earlyAccess({ features: FEATURES, additionalFields: { [name]: { type: 'string' } } }),
      ).toThrow(/collides/)
    }
  })

  it('rejects a bad enum value, a wrong type and a missing required field', async () => {
    const h = await setup(withFields())
    const request = (body: Record<string, unknown>) =>
      statusOf(
        h.auth.api.earlyAccessRequest({
          headers: h.ada,
          body: { feature: 'alpha', ...body } as never,
        }),
      )

    expect(await request({ plan: 'enterprise' })).toBe(400)
    expect(await request({ plan: 'free', seats: 'many' })).toBe(400)
    expect(await request({})).toBe(400)
    expect(await request({ plan: 'free' })).toBe(200)
  })

  it('describes the features, fields and actions to the panel', async () => {
    const h = await setup(withFields())
    const config = await h.auth.api.earlyAccessConfig({ headers: h.adminHeaders })
    expect(config).toMatchObject({
      model: 'earlyAccess',
      features: ['cloud-beta', 'alpha'],
      statuses: ['pending', 'approved', 'rejected', 'revoked'],
    })
    expect(config.fields).toContainEqual({
      name: 'plan',
      label: 'Plan',
      type: 'enum',
      required: true,
      options: ['free', 'pro'],
    })
  })
})

const withActions = async () => {
  const seen: string[] = []
  const h = await setup(
    earlyAccess({
      features: FEATURES,
      actions: [
        {
          id: 'tag',
          label: 'Tag',
          bulk: true,
          handler: (entry) => void seen.push(entry.feature),
        },
        {
          id: 'invite',
          label: 'Send invite',
          handler: (entry) => void seen.push(`invite:${entry.feature}`),
        },
        {
          id: 'boom',
          label: 'Boom',
          handler: () => {
            throw new Error('exploded')
          },
        },
      ],
    }),
  )
  const a = await adaRequests(h, 'alpha')
  const b = await adaRequests(h, 'cloud-beta')
  return { ...h, seen, ids: [a, b] }
}

describe('admin actions', () => {
  it('describes the actions without their handlers', async () => {
    const h = await withActions()
    const config = await h.auth.api.earlyAccessConfig({ headers: h.adminHeaders })
    expect(config.actions).toEqual([
      { id: 'tag', label: 'Tag', bulk: true },
      { id: 'invite', label: 'Send invite', bulk: false },
      { id: 'boom', label: 'Boom', bulk: false },
    ])
  })

  it('runs a bulk action on every selected entry and refuses a multi-selection for a single one', async () => {
    const h = await withActions()
    const { results } = await h.auth.api.earlyAccessRunAction({
      headers: h.adminHeaders,
      body: { actionId: 'tag', ids: h.ids },
    })
    expect(results.every((r) => r.ok)).toBe(true)
    expect(h.seen.toSorted()).toEqual(['alpha', 'cloud-beta'])

    h.seen.length = 0
    const refused = h.auth.api.earlyAccessRunAction({
      headers: h.adminHeaders,
      body: { actionId: 'invite', ids: h.ids },
    })
    expect(await statusOf(refused)).toBe(400)
    expect(h.seen).toEqual([])
  })

  it('reports a failing handler per entry and 404s an unknown action', async () => {
    const h = await withActions()
    const { results } = await h.auth.api.earlyAccessRunAction({
      headers: h.adminHeaders,
      body: { actionId: 'boom', ids: [h.ids[0]!] },
    })
    expect(results).toEqual([{ id: h.ids[0], ok: false, error: 'exploded' }])
    expect(
      await statusOf(
        h.auth.api.earlyAccessRunAction({
          headers: h.adminHeaders,
          body: { actionId: 'nope', ids: h.ids },
        }),
      ),
    ).toBe(404)
  })

  it('rejects duplicate or malformed action ids at startup', () => {
    const action = { label: 'x', handler: () => {} }
    expect(() =>
      earlyAccess({
        features: FEATURES,
        actions: [
          { id: 'a', ...action },
          { id: 'a', ...action },
        ],
      }),
    ).toThrow(/duplicate/)
    expect(() =>
      earlyAccess({ features: FEATURES, actions: [{ id: 'Not Kebab', ...action }] }),
    ).toThrow(/kebab-case/)
  })
})

describe('reference fields', () => {
  const withReference = () =>
    earlyAccess({
      features: FEATURES,
      // Not `user`: the model already references it through `userId`, and a second
      // relation to one model is refused at startup.
      additionalFields: { teamId: { type: 'string', references: { model: 'session' } } },
    })

  it('refuses a reference field on a user request but lets an admin grant set it', async () => {
    const h = await setup(withReference())
    const sessionId = (h.sqlite.prepare('SELECT id FROM session LIMIT 1').get() as { id: string })
      .id

    const asked = await h.post(
      '/early-access/request',
      { feature: 'alpha', teamId: sessionId },
      { origin: h.ORIGIN, cookie: h.ada.get('cookie')! },
    )
    expect(asked.status).toBe(400)
    expect((await h.auth.api.earlyAccessStats({ headers: h.adminHeaders })).total).toBe(0)

    const granted = await h.auth.api.earlyAccessGrant({
      headers: h.adminHeaders,
      body: { feature: 'alpha', email: 'ada@example.com', teamId: sessionId } as never,
    })
    expect(granted.entry).toMatchObject({ teamId: sessionId })
  })

  it('refuses a required reference field at startup', () => {
    expect(() =>
      earlyAccess({
        features: FEATURES,
        additionalFields: {
          teamId: { type: 'string', required: true, references: { model: 'user' } },
        },
      }),
    ).toThrow(/untrusted input/)
  })
})

describe('server-only fields', () => {
  it('refuses a server-only field on a user request, lets a grant set it and a hook patch it', async () => {
    const h = await setup(
      earlyAccess({
        features: FEATURES,
        additionalFields: { provisionedAt: { type: 'date', input: false } },
        hooks: {
          onApprove: async ({ entry }, ctx) => {
            // A value the admin set on grant wins over the hook's default.
            if (entry.provisionedAt) return
            await ctx.patch({ provisionedAt: new Date('2026-12-20T00:00:00Z') })
          },
        },
      }),
    )

    const asked = await h.post(
      '/early-access/request',
      { feature: 'alpha', provisionedAt: '2026-01-01T00:00:00Z' },
      { origin: h.ORIGIN, cookie: h.ada.get('cookie')! },
    )
    expect(asked.status).toBe(400)

    const id = await adaRequests(h)
    await h.auth.api.earlyAccessApprove({ headers: h.adminHeaders, body: { id } })
    const { entries } = await h.auth.api.earlyAccessList({ headers: h.adminHeaders, query: {} })
    expect(new Date(entries[0]!.provisionedAt as Date).toISOString()).toBe(
      '2026-12-20T00:00:00.000Z',
    )

    const granted = await h.auth.api.earlyAccessGrant({
      headers: h.adminHeaders,
      body: {
        feature: 'cloud-beta',
        email: 'bob@example.com',
        provisionedAt: '2026-11-01T00:00:00Z',
      } as never,
    })
    expect(granted.entry).toMatchObject({ feature: 'cloud-beta' })
    expect(new Date(granted.entry.provisionedAt as Date).toISOString()).toBe(
      '2026-11-01T00:00:00.000Z',
    )
  })

  it('refuses a required server-only field at startup', () => {
    expect(() =>
      earlyAccess({
        features: FEATURES,
        additionalFields: { provisionedAt: { type: 'date', required: true, input: false } },
      }),
    ).toThrow(/server-only/)
  })
})

describe('hook outcomes and retry', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 2))

  it('reports a failed grant hook and gives a re-approval after a revoke a new event id', async () => {
    const events: { id: string; attempt: number }[] = []
    let failing = true
    const h = await setup(
      earlyAccess({
        features: FEATURES,
        hooks: {
          onApprove: async (_payload, ctx) => {
            events.push(ctx.event!)
            if (failing) throw new Error('invite failed')
          },
        },
      }),
    )
    const id = await adaRequests(h)

    const approved = await h.auth.api.earlyAccessApprove({ headers: h.adminHeaders, body: { id } })
    await tick()
    await h.auth.api.earlyAccessRevoke({ headers: h.adminHeaders, body: { id } })
    await tick()
    failing = false
    const granted = await h.auth.api.earlyAccessGrant({
      headers: h.adminHeaders,
      body: { feature: 'alpha', userId: h.idOf('ada@example.com') },
    })

    expect(approved.hookError).toBe('invite failed')
    expect(granted).toMatchObject({ changed: true, entry: { lastHookStatus: 'ok' } })
    expect(granted.hookError).toBeUndefined()
    expect(events).toHaveLength(2)
    expect(events[0]!.id).toMatch(new RegExp(`^early-access:${id}:onApprove:\\d+$`))
    expect(events[1]!.id).not.toBe(events[0]!.id)
  })

  it('refuses to retry a hook once the entry left the status it announced', async () => {
    const onApprove = vi.fn(async () => {
      throw new Error('invite failed')
    })
    const h = await setup(earlyAccess({ features: FEATURES, hooks: { onApprove } }))
    const id = await adaRequests(h)
    await h.auth.api.earlyAccessApprove({ headers: h.adminHeaders, body: { id } })
    // A change outside the kit (a migration, a manual fix) leaves the failure in place.
    h.sqlite.prepare(`UPDATE earlyAccess SET status = 'revoked' WHERE id = ?`).run(id)

    const retry = await h.auth.api.earlyAccessRetryHook({
      headers: h.adminHeaders,
      body: { ids: [id] },
    })

    expect(retry.results).toEqual([
      { id, hook: 'onApprove', ok: false, error: 'Entry is revoked now' },
    ])
    expect(onApprove).toHaveBeenCalledTimes(1)
  })

  it('retries onRequest with the requesting user, and a later success does not hide it', async () => {
    const users: { email: string }[] = []
    let failing = true
    const onApprove = vi.fn()
    const h = await setup(
      earlyAccess({
        features: FEATURES,
        autoApprove: true,
        hooks: {
          onRequest: async ({ user }) => {
            users.push(user)
            if (failing) throw new Error('CRM down')
          },
          onApprove,
        },
      }),
    )
    const id = await adaRequests(h)

    const failed = await h.auth.api.earlyAccessList({
      headers: h.adminHeaders,
      query: { hookStatus: 'failed' },
    })
    expect(onApprove).toHaveBeenCalledTimes(1)
    expect(failed.entries.map((entry) => [entry.id, entry.lastHookName])).toEqual([
      [id, 'onRequest'],
    ])

    failing = false
    const retry = await h.auth.api.earlyAccessRetryHook({
      headers: h.adminHeaders,
      body: { ids: [id] },
    })

    expect(retry.results).toEqual([{ id, hook: 'onRequest', ok: true }])
    expect(users.map((user) => user.email)).toEqual(['ada@example.com', 'ada@example.com'])
  })

  it('clears a failure that can no longer be retried once a transition with no hook moves on', async () => {
    const onApprove = vi.fn(async () => {
      throw new Error('invite failed')
    })
    const h = await setup(earlyAccess({ features: FEATURES, hooks: { onApprove } }))
    const id = await adaRequests(h)
    await h.auth.api.earlyAccessApprove({ headers: h.adminHeaders, body: { id } })

    const revoked = await h.auth.api.earlyAccessRevoke({ headers: h.adminHeaders, body: { id } })
    const retry = await h.auth.api.earlyAccessRetryHook({
      headers: h.adminHeaders,
      body: { ids: [id] },
    })

    expect(revoked.entry).toMatchObject({
      status: 'revoked',
      lastHookStatus: null,
      lastHookName: null,
    })
    expect(retry.results).toEqual([{ id, ok: false, error: 'No failed hook to retry' }])
    expect(onApprove).toHaveBeenCalledTimes(1)
  })

  it('reports failures from a bulk decision', async () => {
    const onReject = vi.fn(async () => {
      throw new Error('mail down')
    })
    const h = await setup(earlyAccess({ features: FEATURES, hooks: { onReject } }))
    const id = await adaRequests(h)

    const result = await h.auth.api.earlyAccessBulkReject({
      headers: h.adminHeaders,
      body: { ids: [id] },
    })

    expect(result.hookFailures).toEqual([{ id, hook: 'onReject', error: 'mail down' }])
    expect(result.updated[0]).toMatchObject({ status: 'rejected', lastHookStatus: 'failed' })
  })
})

describe('batch size', () => {
  it('refuses a maxBatchSize outside 1..500 at construction', () => {
    for (const value of [0, -1, 1.5, 501]) {
      expect(() => earlyAccess({ features: FEATURES, maxBatchSize: value }), String(value)).toThrow(
        /maxBatchSize/,
      )
    }
  })

  it('applies maxBatchSize to bulk decisions, run-action and retry-hook, and reports it in /config', async () => {
    const h = await setup(
      earlyAccess({
        features: FEATURES,
        maxBatchSize: 1,
        actions: [{ id: 'tag', label: 'Tag', bulk: true, handler: () => {} }],
      }),
    )
    const headers = h.adminHeaders
    expect((await h.auth.api.earlyAccessConfig({ headers })).maxBatchSize).toBe(1)
    const over = { ids: ['a', 'b'] }
    const bulkCalls = {
      bulkApprove: () => h.auth.api.earlyAccessBulkApprove({ headers, body: over }),
      bulkReject: () => h.auth.api.earlyAccessBulkReject({ headers, body: over }),
      bulkRevoke: () => h.auth.api.earlyAccessBulkRevoke({ headers, body: over }),
      bulkGrant: () =>
        h.auth.api.earlyAccessBulkGrant({
          headers,
          body: { feature: 'alpha', userIds: over.ids },
        }),
      runAction: () =>
        h.auth.api.earlyAccessRunAction({ headers, body: { actionId: 'tag', ...over } }),
      retryHook: () => h.auth.api.earlyAccessRetryHook({ headers, body: over }),
    }
    for (const [name, call] of Object.entries(bulkCalls))
      expect(await statusOf(call()), name).toBe(400)

    const id = await adaRequests(h)
    const result = await h.auth.api.earlyAccessBulkApprove({ headers, body: { ids: [id] } })
    expect(result.updated).toHaveLength(1)
  })

  it('defaults to 100', async () => {
    const h = await setup(earlyAccess({ features: FEATURES }))
    expect((await h.auth.api.earlyAccessConfig({ headers: h.adminHeaders })).maxBatchSize).toBe(100)
  })
})

describe('access policies', () => {
  const bodyOf = async (promise: Promise<unknown>) => {
    try {
      await promise
    } catch (error) {
      return (error as { body?: Record<string, unknown> }).body
    }
    return undefined
  }

  it('lets a policy chain decide who is an admin, with the denying policy in the 403', async () => {
    const h = await setup(
      earlyAccess({
        features: FEATURES,
        access: { policies: [policies.emailDomains(['niway.dev'])] },
      }),
    )
    const ops = await h.verifiedSessionFor('ops@niway.dev')
    expect((await h.auth.api.earlyAccessStats({ headers: ops })).total).toBe(0)
    // The `admin` role no longer counts: the chain replaced the default check.
    expect(await bodyOf(h.auth.api.earlyAccessStats({ headers: h.adminHeaders }))).toMatchObject({
      code: 'POLICY_DENIED',
      policy: 'email-domains',
    })
  })

  it('refuses access together with isAdmin, and an invalid chain', () => {
    expect(() =>
      earlyAccess({ features: FEATURES, access: { policies: [] }, isAdmin: () => true }),
    ).toThrow(/either access or isAdmin/)
    expect(() => earlyAccess({ features: FEATURES, access: { policies: [] } })).toThrow()
  })
})

describe('rate limits', () => {
  it('declares request and status rules with the defaults, overridable or off', () => {
    const rules = earlyAccess({ features: FEATURES }).rateLimit
    expect(rules).toHaveLength(2)
    expect(rules[0]).toMatchObject({ window: 60, max: 10 })
    expect(rules[0]!.pathMatcher('/early-access/request')).toBe(true)
    expect(rules[0]!.pathMatcher('/early-access/status')).toBe(false)
    expect(rules[1]).toMatchObject({ window: 60, max: 60 })
    expect(rules[1]!.pathMatcher('/early-access/status')).toBe(true)

    const custom = earlyAccess({ features: FEATURES, rateLimit: { request: { max: 3 } } }).rateLimit
    expect(custom[0]).toMatchObject({ window: 60, max: 3 })
    expect(earlyAccess({ features: FEATURES, rateLimit: false }).rateLimit).toEqual([])
  })

  it('answers 429 on request once the window is used up, when the host enables the limiter', async () => {
    const h = await setup(
      earlyAccess({ features: FEATURES, rateLimit: { request: { window: 60, max: 2 } } }),
      { rateLimit: { enabled: true, storage: 'memory' } },
    )
    const ask = () =>
      h.post(
        '/early-access/request',
        { feature: 'alpha' },
        {
          cookie: h.ada.get('cookie') ?? '',
          'x-forwarded-for': '203.0.113.11',
        },
      )
    const statuses: number[] = []
    for (let i = 0; i < 4; i++) statuses.push((await ask()).status)
    expect(statuses).toEqual([200, 200, 429, 429])
  })
})
