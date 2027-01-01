// Every early access write over real Better Auth requests, for a read-only role.
import { describe, expect, it, vi } from 'vitest'
import { earlyAccess } from './plugin'
import { createHarness } from './test-harness'

describe('earlyAccess() with permissions', () => {
  it('lets a read-only role list and refuses decisions, grants, revocations and actions', async () => {
    const handler = vi.fn()
    const plugin = earlyAccess({
      features: ['alpha'],
      adminRoles: ['admin', 'support'],
      permissions: { admin: ['*'], support: ['early-access.read'] },
      actions: [{ id: 'gift', label: 'Gift', handler }],
    })
    const h = await createHarness(plugin)
    const admin = await h.sessionFor('boss@example.com', 'admin')
    const support = await h.sessionFor('sue@example.com', 'support')
    const ada = await h.verifiedSessionFor('ada@example.com')
    await h.auth.api.earlyAccessRequest({ headers: ada, body: { feature: 'alpha' } })
    const call = async (path: string, who: Headers, body?: unknown) => {
      const response = await h.auth.handler(
        new Request(`${h.ORIGIN}/api/auth/early-access${path}`, {
          method: body ? 'POST' : 'GET',
          headers: {
            cookie: who.get('cookie')!,
            origin: h.ORIGIN,
            'content-type': 'application/json',
          },
          ...(body ? { body: JSON.stringify(body) } : {}),
        }),
      )
      return { status: response.status, body: (await response.json()) as any }
    }

    const [entry] = (await call('/list', support)).body.entries
    const writes: [string, object][] = [
      ['/approve', { id: entry.id }],
      ['/reject', { id: entry.id }],
      ['/revoke', { id: entry.id }],
      ['/grant', { userId: entry.userId, feature: 'alpha' }],
      ['/bulk-approve', { ids: [entry.id] }],
      ['/bulk-reject', { ids: [entry.id] }],
      ['/bulk-revoke', { ids: [entry.id] }],
      ['/run-action', { actionId: 'gift', ids: [entry.id] }],
      ['/retry-hook', { ids: [entry.id] }],
    ]
    for (const [path, body] of writes) {
      expect(await call(path, support, body), path).toMatchObject({
        status: 403,
        body: { code: 'OPERATION_DENIED' },
      })
    }
    expect((await call('/list', support)).body.entries[0].status).toBe('pending')
    expect(handler).not.toHaveBeenCalled()
    expect((await call('/config', support)).body).toMatchObject({
      operations: ['early-access.read'],
      actions: [],
    })

    expect((await call('/approve', admin, { id: entry.id })).status).toBe(200)
  })
})
