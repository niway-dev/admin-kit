import { composeIdentity } from '@admin-kit/core'
import { betterAuthIdentity, type BetterAuthCtx } from '@admin-kit/core/adapters/better-auth'
import { tokenIdentity } from '@admin-kit/core/adapters/token'
import { describe, expect, it } from 'vitest'
import { waitlist } from './plugin'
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
  const h = await createHarness(waitlist({ identity }))
  await h.auth.api.waitlistJoin({ body: { email: 'ada@example.com' } })
  const get = (path: string, headers: Record<string, string> = {}) =>
    h.auth.handler(new Request(`${h.ORIGIN}/api/auth${path}`, { headers }))
  const list = async () =>
    (await (await get('/waitlist/list', bearerOf(OPS))).json()) as {
      entries: { id: string; status: string }[]
    }
  const { entries } = await list()
  return { h, get, list, id: entries[0]!.id }
}

describe('waitlist() with a token identity', () => {
  it('lists and approves with a bearer token and no session', async () => {
    const { h, get, list, id } = await setup()
    expect((await get('/waitlist/stats', bearerOf(OPS))).status).toBe(200)

    const approved = await h.post('/waitlist/approve', { id }, bearerOf(OPS))
    expect(approved.status).toBe(200)
    expect((await list()).entries).toMatchObject([{ id, status: 'approved' }])
  })

  it('refuses a POST from a read-only token that has no session', async () => {
    const { h, get, list, id } = await setup()
    expect((await get('/waitlist/list', bearerOf(READER))).status).toBe(200)
    expect((await h.post('/waitlist/approve', { id }, bearerOf(READER))).status).toBe(401)
    expect((await list()).entries).toMatchObject([{ id, status: 'pending' }])
  })

  it('answers 401 without a token or a session, and to an unknown token', async () => {
    const { h, get, id } = await setup()
    expect((await get('/waitlist/list')).status).toBe(401)
    expect((await get('/waitlist/list', bearerOf('x'.repeat(40)))).status).toBe(401)
    expect((await h.post('/waitlist/approve', { id })).status).toBe(401)
  })

  it('keeps browser sessions as they were: admins in, other people out', async () => {
    const { h, get, id } = await setup()
    const admin = Object.fromEntries(await h.sessionFor('admin@example.com', 'admin'))
    const person = Object.fromEntries(await h.sessionFor('person@example.com'))
    expect((await get('/waitlist/list', admin)).status).toBe(200)
    expect((await get('/waitlist/list', person)).status).toBe(403)
    expect((await h.post('/waitlist/approve', { id }, admin)).status).toBe(200)
  })

  it('falls through to the admin session when a read-only token is refused', async () => {
    const { h, id } = await setup()
    const admin = Object.fromEntries(await h.sessionFor('admin@example.com', 'admin'))
    const approved = await h.post('/waitlist/approve', { id }, { ...admin, ...bearerOf(READER) })
    expect(approved.status).toBe(200)
  })
})

describe('a machine token is not a signed-in person (waitlist)', () => {
  it('is asked to sign in on /waitlist/status, like a caller with no session', async () => {
    const { get } = await setup()
    expect((await get('/waitlist/status', bearerOf(OPS))).status).toBe(401)
  })
})
