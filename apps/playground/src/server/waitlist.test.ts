import { eq } from 'drizzle-orm'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createDb, schema, type Db } from '../db'
import { createApp } from './app'
import { createAuth } from './auth'

const ORIGIN = 'http://localhost:3000'
const PASSWORD = 'correct-horse-battery'

type App = ReturnType<typeof createApp>

const call = (app: App, method: 'GET' | 'POST', path: string, body?: unknown, cookie?: string) =>
  app.request(`${ORIGIN}/api/auth${path}`, {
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

// The whole product loop through the playground's HTTP API, the same routes
// the panel and a landing-page form use.
describe('playground waitlist, end to end', () => {
  let app: App
  let db: Db
  let adminCookie: string
  let auth: ReturnType<typeof createAuth>

  beforeAll(async () => {
    db = await createDb('file::memory:')
    auth = createAuth(db, { baseURL: ORIGIN, secret: 'test-secret-test-secret-test-secret' })
    app = createApp(auth)
    const res = await call(app, 'POST', '/sign-up/email', {
      name: 'Boss',
      email: 'boss@example.com',
      password: PASSWORD,
    })
    adminCookie = cookieOf(res)
    await db
      .update(schema.user)
      .set({ role: 'admin' })
      .where(eq(schema.user.email, 'boss@example.com'))
  })

  it('takes a person from join to completed', async () => {
    const join = await call(app, 'POST', '/waitlist/join', {
      email: 'Ada@Example.com',
      source: 'landing',
      company: 'Analytical Engines',
    })
    expect(await join.json()).toEqual({ ok: true })

    // Joining again answers the same, so the form reveals nobody's membership.
    const again = await call(app, 'POST', '/waitlist/join', { email: 'ada@example.com' })
    expect(await again.json()).toEqual({ ok: true })

    // Status never answers for an arbitrary email.
    const status = await call(app, 'GET', '/waitlist/status?email=ada@example.com')
    expect(status.status).toBe(401)

    // The list is admin-only.
    expect((await call(app, 'GET', '/waitlist/list')).status).toBe(401)

    const list = await call(app, 'GET', '/waitlist/list', undefined, adminCookie)
    const { entries } = (await list.json()) as { entries: { id: string; company: string }[] }
    expect(entries).toHaveLength(1)
    expect(entries[0]!.company).toBe('Analytical Engines')

    const approve = await call(
      app,
      'POST',
      '/waitlist/approve',
      { id: entries[0]!.id },
      adminCookie,
    )
    expect(approve.status).toBe(200)

    const run = await call(
      app,
      'POST',
      '/waitlist/run-action',
      { actionId: 'log-contact', ids: [entries[0]!.id] },
      adminCookie,
    )
    expect(await run.json()).toEqual({ results: [{ id: entries[0]!.id, ok: true }] })

    // Signing up with the same email, once it is verified, completes the entry
    // and links the user.
    await call(app, 'POST', '/sign-up/email', {
      name: 'Ada',
      email: 'ada@example.com',
      password: PASSWORD,
    })
    const context = await auth.$context
    await context.internalAdapter.updateUserByEmail('ada@example.com', { emailVerified: true })

    const stats = await call(app, 'GET', '/waitlist/stats', undefined, adminCookie)
    expect(await stats.json()).toEqual({
      total: 1,
      pending: 0,
      approved: 0,
      rejected: 0,
      completed: 1,
    })

    const [row] = await db.select().from(schema.waitlistEntry)
    const [ada] = await db
      .select()
      .from(schema.user)
      .where(eq(schema.user.email, 'ada@example.com'))
    expect(row).toMatchObject({ status: 'completed', userId: ada!.id })
  })
})

describe('playground waitlist referrals, end to end', () => {
  /** The playground over HTTP, keeping the status links its onJoin logs. */
  async function start(waitlistReferrals?: boolean) {
    const links = new Map<string, string>()
    let last = ''
    vi.spyOn(console, 'info').mockImplementation((line: string) => {
      last = /waitlist: (\S+) joined/.exec(line)?.[1] ?? last
      const token = /status page \/waitlist\?token=(\S+)/.exec(line)?.[1]
      if (token) links.set(last, token)
    })
    const db = await createDb('file::memory:')
    const auth = createAuth(db, {
      baseURL: ORIGIN,
      secret: 'test-secret-test-secret-test-secret',
      waitlistReferrals,
    })
    const app = createApp(auth)
    const join = async (email: string, referral?: string) =>
      (await call(app, 'POST', '/waitlist/join', { email, referral })).json()
    const status = async (email: string) =>
      (await call(app, 'GET', `/waitlist/status?token=${links.get(email)}`)).json() as Promise<{
        position: number
        referral?: { code: string; verifiedReferrals: number; rank: number | null }
      }>
    const verifiedSignUp = async (email: string) => {
      await call(app, 'POST', '/sign-up/email', { name: 'Friend', email, password: PASSWORD })
      const context = await auth.$context
      await context.internalAdapter.updateUserByEmail(email, { emailVerified: true })
    }
    return { join, status, verifiedSignUp }
  }

  afterEach(() => vi.restoreAllMocks())

  it('ranks Ada first once the person Ada referred verifies', async () => {
    const h = await start()
    await h.join('cyd@example.com')
    await h.join('ada@example.com')
    const { code } = (await h.status('ada@example.com')).referral!

    expect(await h.join('bob@example.com', code)).toEqual({ ok: true })
    expect(await h.join('bob@example.com', code)).toEqual({ ok: true })
    expect(await h.join('ada@example.com', code)).toEqual({ ok: true })
    await h.verifiedSignUp('bob@example.com')

    expect(await h.status('ada@example.com')).toMatchObject({
      position: 2,
      referral: { verifiedReferrals: 1, rank: 1 },
    })
  })

  it('serves the same app with referrals off', async () => {
    const h = await start(false)
    expect(await h.join('ada@example.com', 'AAAAAAAAAAAAAAAA')).toEqual({ ok: true })
    const status = await h.status('ada@example.com')
    expect(status.position).toBe(1)
    expect(status).not.toHaveProperty('referral')
  })
})
