import { composeIdentity } from '@admin-kit/core'
import { betterAuthIdentity, type BetterAuthCtx } from '@admin-kit/core/adapters/better-auth'
import { tokenIdentity } from '@admin-kit/core/adapters/token'
import { bearer } from 'better-auth/plugins'
import { describe, expect, it, vi } from 'vitest'
import { features } from './plugin'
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
const setState = { key: 'new-editor', mode: 'on', optInAllowed: false }

const plugin = () => features({ registry: { 'new-editor': { default: false } }, identity })

async function setup<const X extends Parameters<typeof createHarness>[1]>(options?: X) {
  const featuresPlugin = plugin()
  const h = await createHarness(featuresPlugin, options)
  const get = (path: string, headers: Record<string, string> = {}) =>
    h.auth.handler(new Request(`${h.ORIGIN}/api/auth${path}`, { headers }))
  return { h, get, featuresPlugin }
}

describe('features() with a token identity', () => {
  it('reads and changes flags with a bearer token and no session', async () => {
    const { h, get, featuresPlugin } = await setup()
    expect((await get('/features/list', bearerOf(OPS))).status).toBe(200)

    expect((await h.post('/features/set-state', setState, bearerOf(OPS))).status).toBe(200)
    expect(await featuresPlugin.isEnabled(null, 'new-editor')).toBe(true)
  })

  it('grants by email, looking the person up in Better Auth', async () => {
    const { h, get } = await setup()
    await h.signUp('grace@example.com')
    const granted = await h.post(
      '/features/grant',
      { key: 'new-editor', email: 'grace@example.com' },
      bearerOf(OPS),
    )
    expect(granted.status).toBe(200)
    const grants = await get('/features/grants?key=new-editor', bearerOf(OPS))
    expect(JSON.stringify(await grants.json())).toContain('grace@example.com')
  })

  it('refuses a POST from a read-only token that has no session', async () => {
    const { h, get, featuresPlugin } = await setup()
    expect((await get('/features/list', bearerOf(READER))).status).toBe(200)
    expect((await h.post('/features/set-state', setState, bearerOf(READER))).status).toBe(401)
    expect(await featuresPlugin.isEnabled(null, 'new-editor')).toBe(false)
  })

  it('answers 401 without a token or a session', async () => {
    const { h, get } = await setup()
    expect((await get('/features/list')).status).toBe(401)
    expect((await h.post('/features/set-state', setState)).status).toBe(401)
  })

  it('keeps browser sessions as they were: admins in, other people out', async () => {
    const { h, get } = await setup()
    const admin = Object.fromEntries(await h.sessionFor('admin@example.com', 'admin'))
    const person = Object.fromEntries(await h.sessionFor('person@example.com'))
    expect((await get('/features/list', admin)).status).toBe(200)
    expect((await get('/features/list', person)).status).toBe(403)
    expect((await h.post('/features/set-state', setState, admin)).status).toBe(200)
  })

  it("works next to Better Auth's bearer() plugin, for tokens and session tokens", async () => {
    const { h, get } = await setup({ extraPlugins: [bearer()] })
    expect((await get('/features/list', bearerOf(OPS))).status).toBe(200)
    expect((await h.post('/features/set-state', setState, bearerOf(OPS))).status).toBe(200)

    const signedUp = await h.signUp('admin@example.com')
    h.sqlite.prepare("UPDATE user SET role = 'admin' WHERE email = ?").run('admin@example.com')
    const sessionToken = signedUp.get('set-auth-token')!
    expect((await get('/features/list', bearerOf(sessionToken))).status).toBe(200)
    expect((await get('/features/list', bearerOf('x'.repeat(40)))).status).toBe(401)
  })
})

describe('a machine token is not a signed-in person (features)', () => {
  it('is anonymous on /features/me and refused on the user routes', async () => {
    const onOptIn = vi.fn()
    const h = await createHarness(
      features({
        registry: { 'new-editor': { default: false, labs: true } },
        identity,
        hooks: { onOptIn },
      }),
    )
    // As on a database that does not enforce foreign keys, where rows would be written.
    h.sqlite.exec('PRAGMA foreign_keys = OFF')
    const get = (path: string) =>
      h.auth.handler(new Request(`${h.ORIGIN}/api/auth${path}`, { headers: bearerOf(OPS) }))
    const targeted = { key: 'new-editor', mode: 'targeted', optInAllowed: true }
    expect((await h.post('/features/set-state', targeted, bearerOf(OPS))).status).toBe(200)
    // A grant row under the token's id: an anonymous caller does not see it.
    h.sqlite.exec(
      'INSERT INTO featureGrant (id, userId, key, source, createdAt) ' +
        "VALUES ('g1', 'token:ops-agent', 'new-editor', 'granted', 0)",
    )

    const mine = await get('/features/me')
    expect(mine.status).toBe(200)
    expect(await mine.json()).toMatchObject({ flags: { 'new-editor': false } })
    expect((await get('/features/labs')).status).toBe(401)
    const optIn = await h.post(
      '/features/opt-in',
      { key: 'new-editor', enabled: true },
      bearerOf(OPS),
    )
    expect(optIn.status).toBe(401)
    expect(h.sqlite.prepare('SELECT COUNT(*) AS n FROM featureGrant').get()).toMatchObject({ n: 1 })
    expect(onOptIn).not.toHaveBeenCalled()
  })
})
