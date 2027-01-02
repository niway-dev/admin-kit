// Host-configured permissions over real Better Auth requests.
import { composeIdentity } from '@admin-kit/core'
import { betterAuthIdentity, type BetterAuthCtx } from '@admin-kit/core/adapters/better-auth'
import { tokenIdentity } from '@admin-kit/core/adapters/token'
import { describe, expect, it, vi } from 'vitest'
import { people } from './adapters/better-auth'
import { createHarness } from './test-harness'

const TOKEN = 'cli-token-cli-token-cli-token-cli-token'

type Options = NonNullable<Parameters<typeof people>[0]>

async function setup(options: Options = {}) {
  const harness = await createHarness(people(options))
  const admin = await harness.sessionFor('boss@example.com', 'admin')
  const support = await harness.sessionFor('sue@example.com', 'support')
  await harness.signUp('bob@example.com', 'Bob')

  const row = (email: string) =>
    harness.sqlite.prepare('SELECT id, banned, role FROM user WHERE email = ?').get(email) as {
      id: string
      banned: number | null
      role: string | null
    }
  const setRole = (email: string, role: string) =>
    harness.sqlite.prepare('UPDATE user SET role = ? WHERE email = ?').run(role, email)

  const call = async (path: string, who: Headers, body?: unknown) => {
    const headers = new Headers(who)
    headers.set('origin', harness.ORIGIN)
    headers.set('content-type', 'application/json')
    const response = await harness.auth.handler(
      new Request(`${harness.ORIGIN}/api/auth${path}`, {
        method: body ? 'POST' : 'GET',
        headers,
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    )
    return { status: response.status, body: (await response.json()) as any }
  }

  return { ...harness, admin, support, call, row, setRole }
}

const gift = vi.fn()

const restricted: Options = {
  adminRoles: ['admin', 'support', 'cli'],
  permissions: {
    admin: ['*'],
    support: ['people.read', 'people.invite'],
    cli: ['people.read'],
  },
  actions: [{ id: 'gift', label: 'Gift', handler: gift }],
}

describe('people() with permissions', () => {
  it('lets support read and invite, and refuses a direct block that only an admin may do', async () => {
    const { call, admin, support, row } = await setup(restricted)
    const ada = await call('/people/invitations/create', support, { emails: ['ada@example.com'] })
    expect(ada.status).toBe(200)
    expect(ada.body.created).toHaveLength(1)
    expect((await call('/people/list', support)).status).toBe(200)

    const bob = row('bob@example.com')
    const denied = await call('/people/set-status', support, { userId: bob.id, status: 'blocked' })
    expect(denied).toMatchObject({ status: 403, body: { code: 'OPERATION_DENIED' } })
    expect(row('bob@example.com').banned).toBeFalsy()

    const allowed = await call('/people/set-status', admin, { userId: bob.id, status: 'blocked' })
    expect(allowed.status).toBe(200)
    expect(row('bob@example.com').banned).toBeTruthy()
  })

  it('refuses revoking and custom actions, and reports only what the caller may run', async () => {
    const { call, admin, support, row } = await setup(restricted)
    const created = await call('/people/invitations/create', support, {
      emails: ['ada@example.com'],
    })
    const ids = [created.body.created[0].id]
    const run = { actionId: 'gift', userIds: [row('bob@example.com').id] }

    expect((await call('/people/invitations/revoke', support, { ids })).status).toBe(403)
    expect((await call('/people/run-action', support, run)).status).toBe(403)
    expect(gift).not.toHaveBeenCalled()

    expect((await call('/people/config', support)).body).toMatchObject({
      operations: ['people.read', 'people.invite'],
      actions: [],
      canSetStatus: false,
    })
    expect((await call('/people/config', admin)).body).toMatchObject({
      operations: ['people.read', 'people.invite', 'people.revoke', 'people.status'],
      actions: [{ id: 'gift' }],
      canSetStatus: true,
    })
    expect((await call('/people/run-action', admin, run)).status).toBe(200)
    expect(gift).toHaveBeenCalledTimes(1)
  })

  it('applies a demotion on the next request of an open session', async () => {
    const { call, admin, row, setRole } = await setup(restricted)
    const block = { userId: row('bob@example.com').id, status: 'blocked' }
    expect((await call('/people/config', admin)).body.canSetStatus).toBe(true)

    setRole('boss@example.com', 'support')

    expect((await call('/people/set-status', admin, block)).status).toBe(403)
    expect(row('bob@example.com').banned).toBeFalsy()
  })

  it('joins the grants of a comma-separated role and denies a role with none', async () => {
    const { call, support, setRole } = await setup({
      adminRoles: ['support', 'auditor', 'intern'],
      permissions: { support: ['people.invite'], auditor: ['people.read'] },
    })
    const invite = () =>
      call('/people/invitations/create', support, { emails: ['ada@example.com'] })

    setRole('sue@example.com', 'support')
    expect((await call('/people/list', support)).status).toBe(403)
    setRole('sue@example.com', 'support, auditor')
    expect((await call('/people/list', support)).status).toBe(200)
    expect((await invite()).status).toBe(200)
    // Passes the admin check by `adminRoles`, but the map names no `intern`.
    setRole('sue@example.com', 'intern')
    expect(await invite()).toMatchObject({ status: 403, body: { code: 'OPERATION_DENIED' } })
  })

  it('gives a machine caller only what its role lists, never the wildcard', async () => {
    const token = tokenIdentity<BetterAuthCtx>({
      tokens: [{ name: 'cli', token: TOKEN }],
      request: (ctx) => ctx.request,
      role: 'cli',
    })
    const { call, row } = await setup({
      ...restricted,
      identity: composeIdentity([token, betterAuthIdentity]),
    })
    const bearer = new Headers({ authorization: `Bearer ${TOKEN}` })

    expect((await call('/people/list', bearer)).status).toBe(200)
    const block = { userId: row('bob@example.com').id, status: 'blocked' }
    expect((await call('/people/set-status', bearer, block)).status).toBe(403)
    const invite = { emails: ['ada@example.com'] }
    expect((await call('/people/invitations/create', bearer, invite)).status).toBe(403)

    const wildcard = await setup({
      adminRoles: ['admin'],
      permissions: { admin: ['*'] },
      identity: composeIdentity([
        tokenIdentity<BetterAuthCtx>({
          tokens: [{ name: 'cli', token: TOKEN }],
          request: (ctx) => ctx.request,
        }),
        betterAuthIdentity,
      ]),
    })
    expect((await wildcard.call('/people/list', bearer)).status).toBe(403)
    expect((await wildcard.call('/people/list', wildcard.admin)).status).toBe(200)
  })

  it('keeps the access policies as the outer gate', async () => {
    const { call, admin } = await setup({
      access: {
        mode: 'all',
        policies: [{ id: 'nobody', check: () => false }],
      },
      permissions: { admin: ['*'] },
    })
    expect(await call('/people/list', admin)).toMatchObject({
      status: 403,
      body: { code: 'POLICY_DENIED' },
    })
  })

  it('changes nothing for a host without a map', async () => {
    const { call, support, row } = await setup({ adminRoles: ['admin', 'support'] })
    const config = await call('/people/config', support)
    expect(config.body).toMatchObject({ canSetStatus: true })
    expect(config.body).not.toHaveProperty('operations')
    const block = { userId: row('bob@example.com').id, status: 'blocked' }
    expect((await call('/people/set-status', support, block)).status).toBe(200)
  })

  it('refuses a malformed map at startup', () => {
    expect(() => people({ permissions: {} })).toThrow(/at least one role/)
    expect(() => people({ permissions: { support: [] } })).toThrow(/at least one operation/)
    expect(() => people({ permissions: { support: ['people.destroy' as never] } })).toThrow(
      /unknown operation/,
    )
  })
})
