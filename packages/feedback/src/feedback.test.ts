import { composeIdentity } from '@admin-kit/core'
import { betterAuthIdentity, type BetterAuthCtx } from '@admin-kit/core/adapters/better-auth'
import { tokenIdentity } from '@admin-kit/core/adapters/token'
import { betterAuth } from 'better-auth'
import { admin } from 'better-auth/plugins'
import { describe, expect, it, vi } from 'vitest'
import { feedback, type FeedbackOptions } from './plugin'
import { createHarness } from './test-harness'

const TOKEN = 'machine-token-machine-token-machine-token'

type Harness = { authOptions?: Parameters<typeof createHarness>[1] }

async function setup(options: FeedbackOptions = {}, { authOptions }: Harness = {}) {
  const h = await createHarness(feedback(options), authOptions)
  const call = async (path: string, headers: Headers = new Headers(), body?: unknown) => {
    const response = await h.auth.handler(
      new Request(`${h.ORIGIN}/api/auth${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          ...Object.fromEntries(headers),
          ...(body === undefined ? {} : { 'content-type': 'application/json', origin: h.ORIGIN }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    )
    const text = await response.text()
    return {
      status: response.status,
      headers: response.headers,
      body: text ? JSON.parse(text) : null,
      text,
    }
  }
  const moderator = await h.sessionFor('boss@example.com', 'admin')
  const ada = await h.sessionFor('ada@example.com')
  const bob = await h.sessionFor('bob@example.com')
  const rows = (table: 'feedbackItem' | 'feedbackVote') =>
    h.sqlite.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[]
  const userId = (email: string) =>
    String(
      (h.sqlite.prepare('SELECT id FROM user WHERE email = ?').get(email) as { id: string }).id,
    )

  const idea = { title: 'Export as CSV', body: 'Internal: our client Acme needs it.' }
  const submit = (headers: Headers, patch: Record<string, unknown> = {}) =>
    call('/feedback/submit', headers, { ...idea, ...patch })
  /** Ada's idea, published with wording of the moderator's. */
  async function shared() {
    await submit(ada)
    const [item] = (await call('/feedback/list', moderator)).body.items
    const published = await call('/feedback/publish', moderator, {
      id: item.id,
      title: 'CSV export',
      body: 'Download your data as a file.',
    })
    expect(published.status).toBe(200)
    return String(item.id)
  }
  const vote = (headers: Headers, itemId: string, voted = true) =>
    call('/feedback/vote', headers, { itemId, voted })
  const publicList = (headers?: Headers, query = '') => call(`/feedback/public${query}`, headers)

  return { ...h, call, moderator, ada, bob, rows, userId, idea, submit, shared, vote, publicList }
}

const from = (headers: Headers) => {
  const copy = new Headers(headers)
  copy.set('x-forwarded-for', '203.0.113.41')
  return copy
}

describe('feedback inbox', () => {
  it('is not cacheable where the answer depends on who asks, refusals included', async () => {
    const t = await setup()
    const id = await t.shared()
    const answers = [
      await t.submit(t.ada),
      await t.publicList(t.ada),
      await t.vote(t.bob, id),
      await t.call('/feedback/config', t.moderator),
      await t.call('/feedback/list', t.moderator),
      await t.call('/feedback/config', t.ada),
      await t.call('/feedback/list'),
      await t.call('/feedback/submit', t.ada, {}),
      await t.publicList(t.ada, '?limit=nope'),
      await t.call('/feedback/vote', t.ada, {}),
    ]
    for (const [index, answer] of answers.entries()) {
      expect(answer.headers.get('cache-control'), String(index)).toBe('private, no-store')
    }
  })

  it('keeps a submission private until a moderator publishes it, and counts one vote each', async () => {
    const t = await setup()

    expect(await t.submit(t.ada)).toMatchObject({ status: 200, body: { ok: true } })
    for (const who of [new Headers(), t.ada, t.bob]) {
      expect((await t.publicList(who)).body).toMatchObject({ items: [], total: 0 })
    }
    const inbox = (await t.call('/feedback/list', t.moderator)).body
    expect(inbox.items).toMatchObject([
      {
        title: 'Export as CSV',
        status: 'open',
        published: false,
        votes: 0,
        submitter: { email: 'ada@example.com' },
      },
    ])
    const id = String(inbox.items[0].id)
    // A private item cannot be voted on, and answers like one that does not exist.
    expect(await t.vote(t.bob, id)).toMatchObject({
      status: 404,
      body: { code: 'FEEDBACK_NOT_FOUND' },
    })

    await t.call('/feedback/publish', t.moderator, {
      id,
      title: 'CSV export',
      body: 'Download your data as a file.',
    })
    expect((await t.vote(t.bob, id)).body).toEqual({ itemId: id, voted: true, votes: 1 })
    expect((await t.vote(t.bob, id)).body).toEqual({ itemId: id, voted: true, votes: 1 })
    expect((await t.publicList(t.bob)).body.items).toEqual([
      {
        id,
        title: 'CSV export',
        body: 'Download your data as a file.',
        category: null,
        status: 'open',
        votes: 1,
        voted: true,
      },
    ])
    expect((await t.publicList(t.ada)).body.items[0]).toMatchObject({ votes: 1, voted: false })

    expect((await t.vote(t.bob, id, false)).body).toEqual({ itemId: id, voted: false, votes: 0 })
    expect((await t.vote(t.bob, id, false)).body).toEqual({ itemId: id, voted: false, votes: 0 })

    await t.vote(t.bob, id)
    const shipped = await t.call('/feedback/set-status', t.moderator, { id, status: 'shipped' })
    expect(shipped.body).toMatchObject({ status: 'shipped', published: true, votes: 1 })

    // Signed out: the approved wording and the total, nothing about anybody.
    const anonymous = await t.publicList()
    expect(anonymous.body).toMatchObject({
      signedIn: false,
      items: [{ status: 'shipped', votes: 1, voted: false }],
    })
    for (const secret of [
      'Acme',
      'Export as CSV',
      '@example.com',
      t.userId('ada@example.com'),
      t.userId('bob@example.com'),
    ]) {
      expect(anonymous.text).not.toContain(secret)
    }
  })

  it('stores one vote when the same person votes many times at once', async () => {
    const t = await setup()
    const id = await t.shared()

    const answers = await Promise.all(Array.from({ length: 12 }, () => t.vote(t.bob, id)))

    expect(answers.map((answer) => answer.status)).toEqual(Array(12).fill(200))
    expect(t.rows('feedbackVote')).toHaveLength(1)
    await t.vote(t.ada, id)
    expect((await t.publicList()).body.items[0].votes).toBe(2)
  })

  it('treats a lost insert race as the vote it wanted', async () => {
    const t = await setup()
    const id = await t.shared()
    await t.vote(t.bob, id)
    // Both requests read "no vote yet": the second insert meets the unique key.
    const { adapter } = await t.auth.$context
    const findOne = adapter.findOne.bind(adapter)
    let missed = false
    const spy = vi.spyOn(adapter, 'findOne').mockImplementation(async (query) => {
      if (query.model !== 'feedbackVote' || missed) return findOne(query)
      missed = true
      return null
    })

    const answer = await t.vote(t.bob, id)
    spy.mockRestore()

    expect(missed).toBe(true)
    expect(answer).toMatchObject({ status: 200, body: { voted: true, votes: 1 } })
    expect(t.rows('feedbackVote')).toHaveLength(1)
  })

  it('hides an unpublished item and keeps its votes and wording for later', async () => {
    const t = await setup()
    const id = await t.shared()
    await t.vote(t.bob, id)

    const hidden = await t.call('/feedback/unpublish', t.moderator, { id })
    expect(hidden.body).toMatchObject({ published: false, publicTitle: 'CSV export', votes: 1 })
    expect((await t.publicList(t.bob)).body.items).toEqual([])
    expect((await t.vote(t.bob, id, false)).status).toBe(404)
    expect(t.rows('feedbackVote')).toHaveLength(1)

    await t.call('/feedback/publish', t.moderator, { id, title: 'CSV', body: 'Again.' })
    expect((await t.publicList(t.bob)).body.items).toMatchObject([
      { title: 'CSV', votes: 1, voted: true },
    ])
  })

  it('freezes the votes of a closed item', async () => {
    const t = await setup()
    const id = await t.shared()
    await t.vote(t.bob, id)
    await t.call('/feedback/set-status', t.moderator, { id, status: 'closed' })

    for (const answer of [await t.vote(t.ada, id), await t.vote(t.bob, id, false)]) {
      expect(answer).toMatchObject({ status: 409, body: { code: 'FEEDBACK_CLOSED' } })
    }
    expect((await t.publicList()).body.items[0]).toMatchObject({ status: 'closed', votes: 1 })
  })

  it('answers an empty inbox', async () => {
    const t = await setup({ categories: ['Reports'] })

    expect((await t.call('/feedback/config', t.moderator)).body).toMatchObject({
      categories: ['Reports'],
      counts: { total: 0, published: 0, unreviewed: 0 },
    })
    expect((await t.call('/feedback/list', t.moderator)).body).toMatchObject({
      items: [],
      total: 0,
    })
    expect((await t.publicList()).body).toMatchObject({ items: [], total: 0, signedIn: false })
  })

  it('refuses bad input, stores nothing, and accepts the corrected retry', async () => {
    const t = await setup({ categories: ['Reports', 'Integrations'] })

    expect(await t.submit(t.ada, { category: 'Billing' })).toMatchObject({
      status: 400,
      body: { code: 'INVALID_CATEGORY' },
    })
    for (const patch of [
      { title: '   ' },
      { title: 'x'.repeat(141) },
      { body: '' },
      { body: 'x'.repeat(2001) },
    ]) {
      expect((await t.submit(t.ada, patch)).status).toBe(400)
    }
    expect(t.rows('feedbackItem')).toEqual([])

    // The limits are inclusive, and a caller cannot publish or attribute anything.
    const accepted = await t.submit(t.ada, {
      title: 'x'.repeat(140),
      body: 'y'.repeat(2000),
      category: 'Reports',
      published: true,
      status: 'shipped',
      userId: t.userId('bob@example.com'),
    })
    expect(accepted.status).toBe(200)
    expect(t.rows('feedbackItem')).toMatchObject([
      { status: 'open', published: 0, category: 'Reports', userId: t.userId('ada@example.com') },
    ])
  })

  it('answers a filled honeypot as success and stores nothing', async () => {
    const t = await setup()
    expect(await t.submit(t.ada, { website: 'https://spam.example' })).toMatchObject({
      status: 200,
      body: { ok: true },
    })
    expect(t.rows('feedbackItem')).toEqual([])
  })

  it('filters and pages both lists', async () => {
    const t = await setup({ categories: ['Reports'] })
    for (const title of ['One', 'Two', 'Three']) await t.submit(t.ada, { title })
    await t.submit(t.ada, { title: 'Four', category: 'Reports' })
    const all = (await t.call('/feedback/list', t.moderator)).body.items as { id: string }[]
    for (const item of all) {
      await t.call('/feedback/publish', t.moderator, { id: item.id, title: 'T', body: 'B' })
    }

    const page = (await t.publicList(undefined, '?limit=3&offset=3')).body
    expect(page).toMatchObject({ total: 4, limit: 3, offset: 3 })
    expect(page.items).toHaveLength(1)
    expect((await t.publicList(undefined, '?category=Reports')).body.total).toBe(1)
    expect((await t.publicList(undefined, '?status=shipped')).body.total).toBe(0)
    expect((await t.publicList(undefined, '?limit=51')).status).toBe(400)
    expect((await t.call('/feedback/list?visibility=private', t.moderator)).body.total).toBe(0)
    expect((await t.call('/feedback/list?category=Reports', t.moderator)).body.total).toBe(1)
  })

  it('needs a person to send or vote, and an admin to moderate', async () => {
    const t = await setup()
    const id = await t.shared()

    expect((await t.submit(new Headers())).status).toBe(401)
    expect((await t.vote(new Headers(), id)).status).toBe(401)
    const moderation: [string, unknown?][] = [
      ['/feedback/config'],
      ['/feedback/list'],
      ['/feedback/publish', { id, title: 'T', body: 'B' }],
      ['/feedback/unpublish', { id }],
      ['/feedback/set-status', { id, status: 'closed' }],
    ]
    for (const [path, body] of moderation) {
      expect((await t.call(path, t.bob, body)).status, path).toBe(403)
      expect((await t.call(path, new Headers(), body)).status, path).toBe(401)
    }
    expect((await t.publicList()).body.items[0]).toMatchObject({ status: 'open' })
  })

  it('checks each operation against the permission map', async () => {
    const t = await setup({
      adminRoles: ['admin', 'support'],
      permissions: { admin: ['*'], support: ['feedback.read'] },
    })
    const id = await t.shared()
    const support = await t.sessionFor('sue@example.com', 'support')

    expect((await t.call('/feedback/config', support)).body.operations).toEqual(['feedback.read'])
    expect((await t.call('/feedback/list', support)).status).toBe(200)
    for (const [path, body] of [
      ['/feedback/publish', { id, title: 'T', body: 'B' }],
      ['/feedback/unpublish', { id }],
      ['/feedback/set-status', { id, status: 'closed' }],
    ] as const) {
      expect(await t.call(path, support, body)).toMatchObject({
        status: 403,
        body: { code: 'OPERATION_DENIED' },
      })
    }
  })

  it('gives a machine token only its listed operations, and never a voice or a vote', async () => {
    const token = tokenIdentity<BetterAuthCtx>({
      tokens: [{ name: 'cli', token: TOKEN }],
      request: (ctx) => ctx.request,
      role: 'cli',
    })
    const t = await setup({
      adminRoles: ['admin', 'cli'],
      permissions: { admin: ['*'], cli: ['feedback.read'] },
      identity: composeIdentity([token, betterAuthIdentity]),
    })
    const id = await t.shared()
    const machine = new Headers({ authorization: `Bearer ${TOKEN}` })

    expect((await t.call('/feedback/list', machine)).status).toBe(200)
    expect((await t.call('/feedback/unpublish', machine, { id })).status).toBe(403)
    expect((await t.submit(machine)).status).toBe(401)
    expect((await t.vote(machine, id)).status).toBe(401)
    expect(t.rows('feedbackItem')).toHaveLength(1)
    expect(t.rows('feedbackVote')).toHaveLength(0)
  })

  it('rate limits submissions and votes per address', async () => {
    const t = await setup(
      { rateLimit: { submit: { max: 2 }, vote: { max: 3 } } },
      { authOptions: { rateLimit: { enabled: true, storage: 'memory' } } },
    )
    const statuses = []
    for (let n = 0; n < 3; n++) statuses.push((await t.submit(from(t.ada))).status)
    expect(statuses).toEqual([200, 200, 429])
    expect(t.rows('feedbackItem')).toHaveLength(2)

    const votes = []
    for (let n = 0; n < 4; n++) votes.push((await t.vote(from(t.bob), 'missing')).status)
    expect(votes).toEqual([404, 404, 404, 429])
  })

  it('asks for a captcha on submit only, when one is configured', async () => {
    const t = await setup({
      captcha: { id: 'fake', verify: async ({ token }) => ({ ok: token === 'good' }) },
    })

    expect((await t.submit(t.ada)).body).toMatchObject({ code: 'CAPTCHA_REQUIRED' })
    expect((await t.submit(new Headers([...t.ada, ['x-captcha-response', 'bad']]))).status).toBe(
      403,
    )
    expect((await t.submit(new Headers([...t.ada, ['x-captcha-response', 'good']]))).status).toBe(
      200,
    )
    expect((await t.publicList()).status).toBe(200)
  })

  it('removes what a deleted account wrote and how it voted', async () => {
    const t = await setup()
    const id = await t.shared()
    await t.vote(t.bob, id)

    t.sqlite.prepare('DELETE FROM user WHERE email = ?').run('bob@example.com')
    expect(t.rows('feedbackVote')).toEqual([])
    expect(t.rows('feedbackItem')).toHaveLength(1)
    t.sqlite.prepare('DELETE FROM user WHERE email = ?').run('ada@example.com')
    expect(t.rows('feedbackItem')).toEqual([])
  })

  it('works with renamed tables and columns', async () => {
    const t = await setup({
      schema: {
        feedbackItem: { modelName: 'ideas', fields: { publicTitle: 'shared_title' } },
        feedbackVote: { modelName: 'idea_votes', fields: { itemId: 'idea_id' } },
      },
    })
    await t.submit(t.ada)
    const [item] = (await t.call('/feedback/list', t.moderator)).body.items
    await t.call('/feedback/publish', t.moderator, { id: item.id, title: 'T', body: 'B' })
    expect((await t.vote(t.bob, item.id)).body.votes).toBe(1)
    expect(t.sqlite.prepare('SELECT shared_title FROM ideas').get()).toEqual({ shared_title: 'T' })
    expect(t.sqlite.prepare('SELECT idea_id FROM idea_votes').all()).toHaveLength(1)
  })

  it('adds no routes and no tables to a host that does not install it', async () => {
    const auth = betterAuth({
      baseURL: 'http://localhost:3000',
      secret: 'test-secret-test-secret-test-secret-123',
      emailAndPassword: { enabled: true },
      logger: { disabled: true },
      plugins: [admin()],
    })
    const response = await auth.handler(
      new Request('http://localhost:3000/api/auth/feedback/public'),
    )
    expect(response.status).toBe(404)
    expect(Object.keys((await auth.$context).tables)).not.toContain('feedbackItem')
  })

  it('refuses a configuration that cannot work', () => {
    expect(() => feedback({ categories: ['a', 'a'] })).toThrow(/unique/)
    expect(() => feedback({ categories: [' '] })).toThrow(/1 to 40/)
    expect(() => feedback({ honeypotField: 'title' })).toThrow(/collides/)
    expect(() => feedback({ permissions: { support: ['feedback.delete' as never] } })).toThrow(
      /unknown operation/,
    )
  })
})
