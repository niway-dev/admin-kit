import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { createDb, schema, type Db } from '../db'
import { createApp } from './app'
import { createAuth } from './auth'

const ORIGIN = 'http://localhost:3000'
const PASSWORD = 'correct-horse-battery'

type App = ReturnType<typeof createApp>

const call = (app: App, method: 'GET' | 'POST', path: string, body?: unknown, cookie?: string) =>
  app.request(`${ORIGIN}/api${path}`, {
    method,
    headers: {
      origin: ORIGIN,
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })

const cookieOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ')

// The whole early-access loop through the playground's HTTP API, the same
// routes the panel and the public components use, ending at the gated route.
describe('playground early access, end to end', () => {
  let app: App
  let db: Db
  let adminCookie: string
  let adaCookie: string

  async function signUp(email: string) {
    const res = await call(app, 'POST', '/auth/sign-up/email', {
      name: email,
      email,
      password: PASSWORD,
    })
    return cookieOf(res)
  }

  beforeAll(async () => {
    db = await createDb('file::memory:')
    app = createApp(
      createAuth(db, { baseURL: ORIGIN, secret: 'test-secret-test-secret-test-secret' }),
    )
    adminCookie = await signUp('boss@example.com')
    await db
      .update(schema.user)
      .set({ role: 'admin' })
      .where(eq(schema.user.email, 'boss@example.com'))
    adaCookie = await signUp('ada@example.com')
  })

  it('keeps the gated route closed until an admin approves, and closes it again on revoke', async () => {
    const demo = (cookie?: string) => call(app, 'GET', '/early-access/demo', undefined, cookie)

    expect((await demo()).status).toBe(401)
    expect((await demo(adaCookie)).status).toBe(403)

    const request = await call(
      app,
      'POST',
      '/auth/early-access/request',
      { feature: 'cloud-beta' },
      adaCookie,
    )
    expect(await request.json()).toEqual({ status: 'pending', alreadyRequested: false })
    expect((await demo(adaCookie)).status).toBe(403)

    // The list and the decision are admin-only.
    expect((await call(app, 'GET', '/auth/early-access/list', undefined, adaCookie)).status).toBe(
      403,
    )
    const list = await call(app, 'GET', '/auth/early-access/list', undefined, adminCookie)
    const { entries } = (await list.json()) as {
      entries: { id: string; feature: string; user: { email: string } }[]
    }
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ feature: 'cloud-beta', user: { email: 'ada@example.com' } })

    const approve = await call(
      app,
      'POST',
      '/auth/early-access/approve',
      { id: entries[0]!.id },
      adminCookie,
    )
    expect(approve.status).toBe(200)
    const open = await demo(adaCookie)
    expect(open.status).toBe(200)
    expect(await open.json()).toMatchObject({ feature: 'cloud-beta' })

    const revoke = await call(
      app,
      'POST',
      '/auth/early-access/revoke',
      { id: entries[0]!.id },
      adminCookie,
    )
    expect(revoke.status).toBe(200)
    expect((await demo(adaCookie)).status).toBe(403)

    const grant = await call(
      app,
      'POST',
      '/auth/early-access/grant',
      { feature: 'cloud-beta', email: 'ada@example.com' },
      adminCookie,
    )
    expect(grant.status).toBe(200)
    expect((await demo(adaCookie)).status).toBe(200)
  })

  it('rejects a feature the plugin was not configured with', async () => {
    const res = await call(
      app,
      'POST',
      '/auth/early-access/request',
      { feature: 'beta' },
      adaCookie,
    )
    expect(res.status).toBe(400)
  })
})
