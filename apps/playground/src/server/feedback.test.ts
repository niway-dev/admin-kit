import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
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

// The feedback loop through the playground's HTTP API, on the committed migrations.
describe('playground feedback, end to end', () => {
  let app: App
  let db: Db
  let boss: string
  let ada: string
  let bob: string

  async function signUp(email: string) {
    const res = await call(app, 'POST', '/sign-up/email', {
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
    boss = await signUp('boss@example.com')
    await db
      .update(schema.user)
      .set({ role: 'admin' })
      .where(eq(schema.user.email, 'boss@example.com'))
    ada = await signUp('ada@example.com')
    bob = await signUp('bob@example.com')
  })

  it('goes from a private idea to a shipped one, counting a repeated vote once', async () => {
    const shared = async (cookie?: string) => {
      const res = await call(app, 'GET', '/feedback/public', undefined, cookie)
      const text = await res.text()
      // Nothing about who sent or voted ever leaves this route.
      expect(text).not.toContain('@example.com')
      expect(text).not.toContain('userId')
      expect(text).not.toContain('private words')
      return JSON.parse(text) as { items: { id: string; votes: number; status: string }[] }
    }
    const vote = async (id: string, voted: boolean) => {
      const res = await call(app, 'POST', '/feedback/vote', { itemId: id, voted }, bob)
      return ((await res.json()) as { votes: number }).votes
    }

    const sent = await call(
      app,
      'POST',
      '/feedback/submit',
      { title: 'Export as CSV', body: 'private words from Ada', category: 'Data' },
      ada,
    )
    expect(sent.status).toBe(200)
    expect((await shared()).items).toEqual([])
    // A signed-in person who is not an admin gets no inbox.
    expect((await call(app, 'GET', '/feedback/list', undefined, ada)).status).toBe(403)

    const inbox = (await (await call(app, 'GET', '/feedback/list', undefined, boss)).json()) as {
      items: { id: string }[]
    }
    const id = inbox.items[0]!.id
    await call(
      app,
      'POST',
      '/feedback/publish',
      { id, title: 'CSV export', body: 'Download your data.' },
      boss,
    )

    expect(await vote(id, true)).toBe(1)
    expect(await vote(id, true)).toBe(1)
    expect((await shared(bob)).items[0]).toMatchObject({ votes: 1, voted: true })
    expect(await vote(id, false)).toBe(0)

    await call(app, 'POST', '/feedback/set-status', { id, status: 'shipped' }, boss)
    expect((await shared()).items[0]).toMatchObject({ status: 'shipped', votes: 0 })
  })
})
