// Every feature flag write over real Better Auth requests, for a read-only role.
import { describe, expect, it } from 'vitest'
import { features } from './plugin'
import { createHarness } from './test-harness'

describe('features() with permissions', () => {
  it('lets a read-only role list and refuses configuring, granting and revoking', async () => {
    const plugin = features({
      registry: { 'new-editor': { default: false } },
      adminRoles: ['admin', 'support'],
      permissions: { admin: ['*'], support: ['features.read'] },
    })
    const h = await createHarness(plugin)
    const admin = await h.sessionFor('boss@example.com', 'admin')
    const support = await h.sessionFor('sue@example.com', 'support')
    const call = async (path: string, who: Headers, body?: unknown) => {
      const response = await h.auth.handler(
        new Request(`${h.ORIGIN}/api/auth/features${path}`, {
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

    const key = 'new-editor'
    const userId = (
      h.sqlite.prepare("SELECT id FROM user WHERE email = 'sue@example.com'").get() as {
        id: string
      }
    ).id
    const writes: [string, object][] = [
      ['/set-state', { key, mode: 'on', optInAllowed: false }],
      ['/grant', { key, userId }],
      ['/revoke', { key, userId }],
    ]
    for (const [path, body] of writes) {
      expect(await call(path, support, body), path).toMatchObject({
        status: 403,
        body: { code: 'OPERATION_DENIED' },
      })
    }
    expect((await call('/people?q=boss', support)).status).toBe(403)
    expect(await plugin.isEnabled(userId, key)).toBe(false)
    expect((await call('/config', support)).body).toMatchObject({ operations: ['features.read'] })

    expect((await call('/set-state', admin, writes[0]![1])).status).toBe(200)
    expect(await plugin.isEnabled(userId, key)).toBe(true)
  })
})
