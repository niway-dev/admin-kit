import { type HostUser, type KitRuntime, executeRoute, roleAdminCheck } from '@admin-kit/core'
import { type MemoryCtx, memoryCtx, memoryHost } from '@admin-kit/core/testing'
import { describe, expect, it } from 'vitest'
import { earlyAccessDefinition } from './definition'

// Early access on an in-memory host with no Better Auth: each route through
// `executeRoute`, the way any transport would run it.

const USERS: Record<string, HostUser> = {
  admin: { id: 'u-admin', email: 'admin@example.com', role: 'admin', emailVerified: true },
  ada: { id: 'u-ada', email: 'ada@example.com', role: 'user', emailVerified: true },
}

function setup() {
  const host = memoryHost({ users: USERS })
  const definition = earlyAccessDefinition({ host, features: ['alpha', 'beta'] })
  const runtime: KitRuntime<MemoryCtx> = {
    identity: host,
    admin: roleAdminCheck(),
    request: (ctx) => ctx.request,
    logger: host.logger,
  }
  const call = (id: keyof typeof definition.route, input: unknown, as?: keyof typeof USERS) =>
    executeRoute(
      definition.route[id] as never,
      runtime,
      memoryCtx(as ? { 'x-user': as } : {}),
      input,
    )
  return { definition, call }
}

describe('earlyAccessDefinition without Better Auth', () => {
  it('runs request, approve, reject and revoke through their own routes', async () => {
    const { definition, call } = setup()
    await expect(call('earlyAccessRequest', { feature: 'alpha' })).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    })
    await call('earlyAccessRequest', { feature: 'alpha' }, 'ada')
    await call('earlyAccessRequest', { feature: 'beta' }, 'ada')
    expect(await call('earlyAccessStatus', { feature: 'alpha' }, 'ada')).toMatchObject({
      status: 'pending',
    })

    const { entries } = (await call(
      'earlyAccessList',
      { sortBy: 'feature', sortDirection: 'asc' },
      'admin',
    )) as {
      entries: { id: string; feature: string; user: { email: string } | null }[]
    }
    const [alpha, beta] = entries
    expect(alpha).toMatchObject({ feature: 'alpha', user: { email: 'ada@example.com' } })

    await call('earlyAccessApprove', { id: alpha!.id }, 'admin')
    await call('earlyAccessReject', { id: beta!.id }, 'admin')
    await expect(call('earlyAccessReject', { id: alpha!.id }, 'admin')).rejects.toMatchObject({
      code: 'ENTRY_WRONG_STATUS',
      message: 'Entry is approved, so it cannot be rejected',
    })
    await expect(call('earlyAccessApprove', { id: beta!.id }, 'admin')).rejects.toMatchObject({
      message: 'Entry is rejected, so it cannot be approved',
    })
    expect(await definition.api.approvedFeatures(memoryCtx(), 'u-ada', ['alpha', 'beta'])).toEqual(
      new Set(['alpha']),
    )

    await call('earlyAccessRevoke', { id: alpha!.id }, 'admin')
    expect(await call('earlyAccessStatus', { feature: 'alpha' }, 'ada')).toMatchObject({
      status: 'revoked',
    })
    await expect(call('earlyAccessApprove', { id: 'missing' }, 'admin')).rejects.toMatchObject({
      code: 'ENTRY_NOT_FOUND',
    })
  })

  it('fails a retry that needs the user on a host without a directory', async () => {
    const host = memoryHost({ users: USERS, directory: false })
    const definition = earlyAccessDefinition({
      host,
      features: ['alpha'],
      hooks: {
        onRequest: () => {
          throw new Error('mail down')
        },
      },
    })
    const ada = memoryCtx({ 'x-user': 'ada' })
    await definition.service.request(ada, USERS.ada!, { feature: 'alpha' })
    const { entries } = await definition.service.list(memoryCtx(), {})
    expect(entries[0]).toMatchObject({ lastHookStatus: 'failed', user: null })
    expect(
      await definition.service.retryHooks(memoryCtx(), [entries[0]!.id], USERS.admin!),
    ).toEqual({
      results: [
        {
          id: entries[0]!.id,
          hook: 'onRequest',
          ok: false,
          error: 'This host cannot look up the linked user',
        },
      ],
    })
  })

  it('refuses admin routes to a non-admin', async () => {
    const { call } = setup()
    await expect(call('earlyAccessStats', undefined, 'ada')).rejects.toMatchObject({
      code: 'NOT_AN_ADMIN',
    })
  })
})
