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

// The Labs loop through the playground's HTTP API: an admin allows opt-in,
// a person opts in, the gated route opens, and the kill switch closes it.
describe('playground features, end to end', () => {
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

  const setState = (mode: 'on' | 'off' | 'targeted', optInAllowed: boolean) =>
    call(
      app,
      'POST',
      '/auth/features/set-state',
      { key: 'new-editor', mode, optInAllowed },
      adminCookie,
    )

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

  it('opens the gated route after an opt-in and closes it with the kill switch', async () => {
    const demo = (cookie?: string) => call(app, 'GET', '/features/demo', undefined, cookie)

    expect((await demo()).status).toBe(401)
    expect((await demo(adaCookie)).status).toBe(403)

    // Opt-in is refused until an admin allows it.
    const early = await call(
      app,
      'POST',
      '/auth/features/opt-in',
      { key: 'new-editor', enabled: true },
      adaCookie,
    )
    expect(early.status).toBe(403)

    expect((await setState('targeted', true)).status).toBe(200)
    const labs = await call(app, 'GET', '/auth/features/labs', undefined, adaCookie)
    expect(await labs.json()).toMatchObject({
      labs: [{ key: 'new-editor', available: true, optedIn: false }],
    })

    const optIn = await call(
      app,
      'POST',
      '/auth/features/opt-in',
      { key: 'new-editor', enabled: true },
      adaCookie,
    )
    expect(await optIn.json()).toEqual({ optedIn: true, granted: false })
    const open = await demo(adaCookie)
    expect(open.status).toBe(200)
    expect(await open.json()).toMatchObject({ feature: 'new-editor' })

    expect((await setState('off', true)).status).toBe(200)
    expect((await demo(adaCookie)).status).toBe(403)
  })

  it('serves the flag map, to a signed-out caller too', async () => {
    const signedOut = await call(app, 'GET', '/auth/features/me')
    expect(await signedOut.json()).toEqual({
      flags: { 'new-editor': false, 'maintenance-banner': false },
      version: 1,
    })
  })

  it('keeps the admin routes admin-only', async () => {
    expect((await call(app, 'GET', '/auth/features/list', undefined, adaCookie)).status).toBe(403)
    expect((await call(app, 'GET', '/auth/features/list', undefined, adminCookie)).status).toBe(200)
  })
})
