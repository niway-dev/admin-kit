import { composeIdentity } from '@admin-kit/core'
import { betterAuthIdentity, type BetterAuthCtx } from '@admin-kit/core/adapters/better-auth'
import { tokenIdentity } from '@admin-kit/core/adapters/token'
import { describe, expect, it, vi } from 'vitest'
import { earlyAccess } from './plugin'
import { createHarness } from './test-harness'

// A machine (the operator CLI) calls the admin API with a bearer token and no
// Better Auth session; people keep signing in as before.
const OPS = 'ops-token-0123456789abcdef0123456789'
const READER = 'read-token-0123456789abcdef012345678'

const identity = composeIdentity([
  tokenIdentity<BetterAuthCtx>({
    tokens: [
      { name: 'ops-agent', token: OPS },
      { name: 'reporter', token: READER, readOnly: true },
    ],
    request: (ctx) => ctx.request,
  }),
  betterAuthIdentity,
])

const bearerOf = (token: string) => ({ authorization: `Bearer ${token}` })

async function setup() {
  const h = await createHarness(earlyAccess({ features: ['cloud-beta'], identity }))
  const ada = await h.sessionFor('ada@example.com')
  await h.auth.api.earlyAccessRequest({ body: { feature: 'cloud-beta' }, headers: ada })
  const get = (path: string, headers: Record<string, string> = {}) =>
    h.auth.handler(new Request(`${h.ORIGIN}/api/auth${path}`, { headers }))
  const list = async () =>
    (await (await get('/early-access/list', bearerOf(OPS))).json()) as {
      entries: { id: string; status: string; user: { email: string } | null }[]
    }
  const { entries } = await list()
  return { h, ada, get, list, id: entries[0]!.id }
}

describe('earlyAccess() with a token identity', () => {
  it('lists and approves with a bearer token and no session', async () => {
    const { h, list, id } = await setup()
    const approved = await h.post('/early-access/approve', { id }, bearerOf(OPS))
    expect(approved.status).toBe(200)
    // The user details still come from Better Auth's user table.
    expect((await list()).entries).toMatchObject([
      { id, status: 'approved', user: { email: 'ada@example.com' } },
    ])
  })

  it('grants by email, looking the person up in Better Auth', async () => {
    const { h, list } = await setup()
    await h.signUp('grace@example.com')
    const granted = await h.post(
      '/early-access/grant',
      { email: 'grace@example.com', feature: 'cloud-beta' },
      bearerOf(OPS),
    )
    expect(granted.status).toBe(200)
    expect((await list()).entries.map((entry) => entry.user?.email)).toContain('grace@example.com')
  })

  it('refuses a POST from a read-only token that has no session', async () => {
    const { h, get, list, id } = await setup()
    expect((await get('/early-access/list', bearerOf(READER))).status).toBe(200)
    expect((await h.post('/early-access/approve', { id }, bearerOf(READER))).status).toBe(401)
    expect((await list()).entries).toMatchObject([{ id, status: 'pending' }])
  })

  it('answers 401 without a token or a session', async () => {
    const { h, get, id } = await setup()
    expect((await get('/early-access/list')).status).toBe(401)
    expect((await h.post('/early-access/approve', { id })).status).toBe(401)
  })

  it('keeps browser sessions as they were: admins in, other people out', async () => {
    const { h, ada, get, id } = await setup()
    const admin = Object.fromEntries(await h.sessionFor('admin@example.com', 'admin'))
    expect((await get('/early-access/list', admin)).status).toBe(200)
    expect((await get('/early-access/list', Object.fromEntries(ada))).status).toBe(403)
    expect((await h.post('/early-access/approve', { id }, admin)).status).toBe(200)
  })
})

describe('a machine token is not a signed-in person (early access)', () => {
  it('answers 401 on the user routes, writes no row and fires no hook', async () => {
    const onRequest = vi.fn()
    const h = await createHarness(
      earlyAccess({ features: ['cloud-beta'], identity, hooks: { onRequest } }),
    )
    // As on a database that does not enforce foreign keys, where the row would be written.
    h.sqlite.exec('PRAGMA foreign_keys = OFF')
    const rows = () => h.sqlite.prepare('SELECT COUNT(*) AS n FROM earlyAccess').get()

    const requested = await h.post(
      '/early-access/request',
      { feature: 'cloud-beta' },
      bearerOf(OPS),
    )
    expect(requested.status).toBe(401)
    const status = await h.auth.handler(
      new Request(`${h.ORIGIN}/api/auth/early-access/status?feature=cloud-beta`, {
        headers: bearerOf(OPS),
      }),
    )
    expect(status.status).toBe(401)
    expect(rows()).toMatchObject({ n: 0 })
    expect(onRequest).not.toHaveBeenCalled()
  })

  it('does not act as the person whose session comes with the token', async () => {
    const { h, ada } = await setup()
    const both = { ...Object.fromEntries(ada), ...bearerOf(OPS) }
    const requested = await h.post('/early-access/request', { feature: 'cloud-beta' }, both)
    expect(requested.status).toBe(401)
  })
})

describe('earlyAccess() hook retry with an identity', () => {
  it('gives the retried onRequest hook the verified flag of the person', async () => {
    const onRequest = vi.fn().mockRejectedValueOnce(new Error('mail is down'))
    const h = await createHarness(
      earlyAccess({ features: ['cloud-beta'], identity, hooks: { onRequest } }),
    )
    const ada = await h.verifiedSessionFor('ada@example.com')
    await h.auth.api.earlyAccessRequest({ body: { feature: 'cloud-beta' }, headers: ada })
    const { id } = h.sqlite.prepare('SELECT id FROM earlyAccess').get() as { id: string }

    const retried = await h.post('/early-access/retry-hook', { ids: [id] }, bearerOf(OPS))
    expect(await retried.json()).toMatchObject({ results: [{ id, hook: 'onRequest', ok: true }] })
    expect(onRequest).toHaveBeenLastCalledWith(
      expect.objectContaining({
        user: expect.objectContaining({ email: 'ada@example.com', emailVerified: true }),
      }),
      expect.anything(),
    )
  })
})
