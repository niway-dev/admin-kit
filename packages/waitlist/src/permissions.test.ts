// Every waitlist write over real Better Auth requests, for a read-only role.
import { describe, expect, it, vi } from 'vitest'
import { waitlist } from './plugin'
import { createHarness } from './test-harness'

describe('waitlist() with permissions', () => {
  it('lets a read-only role list and refuses every decision, action and retry', async () => {
    const onApprove = vi.fn()
    const handler = vi.fn()
    const plugin = waitlist({
      adminRoles: ['admin', 'support'],
      permissions: { admin: ['*'], support: ['waitlist.read'] },
      hooks: { onApprove },
      actions: [{ id: 'gift', label: 'Gift', handler }],
    })
    const h = await createHarness(plugin)
    const admin = await h.sessionFor('boss@example.com', 'admin')
    const support = await h.sessionFor('sue@example.com', 'support')
    await h.auth.api.waitlistJoin({ body: { email: 'ada@example.com' } })
    const call = async (path: string, who: Headers, body?: unknown) => {
      const response = await h.auth.handler(
        new Request(`${h.ORIGIN}/api/auth/waitlist${path}`, {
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

    const id = (await call('/list', support)).body.entries[0].id as string
    const writes: [string, object][] = [
      ['/approve', { id }],
      ['/reject', { id }],
      ['/bulk-approve', { ids: [id] }],
      ['/bulk-reject', { ids: [id] }],
      ['/run-action', { actionId: 'gift', ids: [id] }],
      ['/retry-hook', { ids: [id] }],
    ]
    for (const [path, body] of writes) {
      expect(await call(path, support, body), path).toMatchObject({
        status: 403,
        body: { code: 'OPERATION_DENIED' },
      })
    }
    expect((await call('/list', support)).body.entries[0].status).toBe('pending')
    expect(onApprove).not.toHaveBeenCalled()
    expect(handler).not.toHaveBeenCalled()
    expect((await call('/config', support)).body).toMatchObject({
      operations: ['waitlist.read'],
      actions: [],
    })

    expect((await call('/approve', admin, { id })).status).toBe(200)
    expect(onApprove).toHaveBeenCalledTimes(1)
  })
})
