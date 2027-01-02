import { ADMIN_OPERATIONS } from '@admin-kit/core'
import { people } from '@admin-kit/people'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { banners, type BannersOptions } from './adapters/better-auth'
import { createHarness } from './test-harness'

const HOUR = 3_600_000
const ANNOUNCEMENT = {
  title: 'The new editor is ready',
  body: 'Try it on your next draft.',
  cta: { label: 'Open the editor', href: '/editor' },
}

afterEach(() => {
  vi.useRealTimers()
})

/** Moves the clock `Date` reads, leaving timers alone. */
function at(time: number) {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(time)
}

async function setup(options: BannersOptions = {}, { withPeople = true } = {}) {
  const harness = await createHarness([
    banners(options),
    ...(withPeople ? [people({ tags: true })] : []),
  ])
  const admin = await harness.signUp('boss@example.com', 'admin')
  const call = (path: string, body?: unknown, who: Headers | null = admin.headers) =>
    harness.call(path, body, who)

  async function create(content: Record<string, unknown> = {}) {
    const response = await call('/banners/create', { content: { ...ANNOUNCEMENT, ...content } })
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    return response.body as { id: string; version: number; revision: number }
  }
  async function publish(content: Record<string, unknown> = {}) {
    const draft = await create(content)
    const response = await call('/banners/publish', { id: draft.id, version: draft.version })
    expect(response.status, JSON.stringify(response.body)).toBe(200)
    return response.body as { id: string; version: number; revision: number }
  }
  const active = async (who: Headers | null = null, path = '/') =>
    (await harness.call(`/banners/active?path=${encodeURIComponent(path)}`, undefined, who)).body
  const titles = async (who: Headers | null = null, path = '/') =>
    (await active(who, path)).banners.map((banner: { title: string }) => banner.title)

  return { ...harness, admin, call, create, publish, active, titles }
}

describe('banners: drafts and publication', () => {
  it('keeps a draft, and an edit of a published banner, private until publication', async () => {
    const h = await setup()
    const draft = await h.create()
    expect(await h.titles()).toEqual([])

    const live = (await h.call('/banners/publish', { id: draft.id, version: 1 })).body
    expect(live).toMatchObject({ status: 'live', revision: 1, version: 2 })
    expect(await h.titles()).toEqual([ANNOUNCEMENT.title])

    const edited = await h.call('/banners/update', {
      id: draft.id,
      version: 2,
      content: { ...ANNOUNCEMENT, title: 'Not ready to be read' },
    })
    expect(edited.body).toMatchObject({ hasUnpublishedChanges: true, revision: 1, version: 3 })
    expect(await h.titles()).toEqual([ANNOUNCEMENT.title])

    await h.call('/banners/publish', { id: draft.id, version: 3 })
    expect(await h.titles()).toEqual(['Not ready to be read'])
  })

  it('tells the people who see a banner nothing about who else does, and is not cacheable', async () => {
    const h = await setup()
    await h.publish()
    const response = await h.call('/banners/active?path=/', undefined, null)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(Object.keys(response.body.banners[0]).toSorted()).toEqual(
      ['body', 'cta', 'endsAt', 'id', 'revision', 'title', 'tone'].toSorted(),
    )
    const ada = await h.signUp('ada@example.com')
    for (const path of ['/banners/list', '/banners/config']) {
      expect((await h.call(path)).headers.get('cache-control'), path).toBe('private, no-store')
      // A refusal depends on the caller too.
      for (const who of [null, ada.headers]) {
        const refused = await h.call(path, undefined, who)
        expect(refused.headers.get('cache-control'), path).toBe('private, no-store')
      }
    }
  })

  it('marks a request refused by validation as private too', async () => {
    const h = await setup()
    for (const [path, body] of [
      [`/banners/active?path=${'x'.repeat(5000)}`, undefined],
      ['/banners/dismiss', {}],
    ] as const) {
      const response = await h.call(path, body)
      expect(response.status, path).toBe(400)
      expect(response.headers.get('cache-control'), path).toBe('private, no-store')
    }
  })

  it('refuses links that are not a local path or HTTPS, and bodies over 500 characters', async () => {
    const h = await setup()
    const unsafe = [
      '//evil.example',
      '/\\evil.example',
      '\\\\evil.example',
      'javascript:alert(1)',
      'data:text/html,x',
      'http://example.com',
      'https://',
      'https://user:secret@example.com',
      'editor',
      ' /editor',
      '/edi\ttor',
    ]
    for (const href of unsafe) {
      const response = await h.call('/banners/create', {
        content: { ...ANNOUNCEMENT, cta: { label: 'Go', href } },
      })
      expect(response.status, href).toBe(400)
    }
    const long = { ...ANNOUNCEMENT, body: 'x'.repeat(501) }
    expect((await h.call('/banners/create', { content: long })).status).toBe(400)
    expect(h.sqlite.prepare('SELECT COUNT(*) AS n FROM banner').get()).toEqual({ n: 0 })

    await h.create({ cta: { label: 'Go', href: 'https://example.com/editor?a=1' } })
    await h.create({ cta: null, body: 'x'.repeat(500) })
  })

  it('refuses paths a browser would rewrite, saved or asked for', async () => {
    const h = await setup()
    for (const path of [
      '/\t/docs',
      '/\n/docs',
      '/do\rcs',
      '/docs\\api',
      '//evil.example',
      '/a b',
    ]) {
      const saved = await h.call('/banners/create', {
        content: { ...ANNOUNCEMENT, paths: [path] },
      })
      expect(saved.status, JSON.stringify(path)).toBe(400)
      const asked = await h.call(
        `/banners/active?path=${encodeURIComponent(path)}`,
        undefined,
        null,
      )
      expect(asked.status, JSON.stringify(path)).toBe(400)
    }
    // Encoded, it would not fit what reading it back accepts.
    const long = { ...ANNOUNCEMENT, paths: [`/${'é'.repeat(100)}`] }
    expect((await h.call('/banners/create', { content: long })).status).toBe(400)
  })

  it('refuses dates a MySQL timestamp cannot hold, and stores "no end" as one it can', async () => {
    const h = await setup()
    for (const extra of [
      { endsAt: '2038-01-01T00:00:00.000Z' },
      { startsAt: '2040-01-01T00:00:00.000Z' },
    ]) {
      const response = await h.call('/banners/create', { content: { ...ANNOUNCEMENT, ...extra } })
      expect(response.status, JSON.stringify(extra)).toBe(400)
    }
    await h.create({ endsAt: '2037-12-31T23:59:59.000Z' })
    const live = await h.publish()
    const row = h.sqlite.prepare('SELECT liveUntil FROM banner WHERE id = ?').get(live.id) as {
      liveUntil: string | number
    }
    expect(new Date(row.liveUntil).getTime()).toBeLessThan(Date.parse('2038-01-19T03:14:07Z'))
    expect(await h.titles()).toHaveLength(1)
  })

  it('lists a banner whose draft cannot be read, so it can still be taken down', async () => {
    const h = await setup()
    const live = await h.publish()
    h.sqlite.prepare('UPDATE banner SET draft = ? WHERE id = ?').run('{"title":', live.id)
    const [listed] = (await h.call('/banners/list')).body.banners
    expect(listed).toMatchObject({ id: live.id, draft: null, status: 'live' })
    expect(await h.titles()).toHaveLength(1)

    const withdrawn = await h.call('/banners/withdraw', { id: live.id, version: listed.version })
    expect(withdrawn.body).toMatchObject({ status: 'withdrawn', draft: null })
    expect(await h.titles()).toEqual([])
    const target = { id: live.id, version: withdrawn.body.version }
    expect((await h.call('/banners/publish', target)).body.code).toBe('INVALID_DRAFT')
    expect((await h.call('/banners/archive', target)).body.status).toBe('archived')
  })

  it('refuses a write made over a version someone else already changed', async () => {
    const h = await setup()
    const draft = await h.create()
    const target = { id: draft.id, version: 1 }
    const results = await Promise.all([
      h.call('/banners/update', { ...target, content: { ...ANNOUNCEMENT, title: 'One' } }),
      h.call('/banners/update', { ...target, content: { ...ANNOUNCEMENT, title: 'Two' } }),
    ])
    expect(results.map((r) => r.status).toSorted()).toEqual([200, 409])
    expect((await h.call('/banners/publish', target)).body.code).toBe('BANNER_CHANGED')
    expect((await h.call('/banners/publish', { id: 'nothing', version: 1 })).status).toBe(404)
  })

  it('withdraws and archives; an archived banner is gone for good', async () => {
    const h = await setup()
    const live = await h.publish()
    const withdrawn = await h.call('/banners/withdraw', { id: live.id, version: live.version })
    expect(withdrawn.body.status).toBe('withdrawn')
    expect(await h.titles()).toEqual([])

    const again = { id: live.id, version: withdrawn.body.version }
    expect((await h.call('/banners/withdraw', again)).body.code).toBe('BANNER_NOT_PUBLISHED')

    const archived = await h.call('/banners/archive', again)
    expect(archived.status).toBe(200)
    expect((await h.call('/banners/list')).body.banners).toEqual([])
    const revive = await h.call('/banners/publish', { id: live.id, version: archived.body.version })
    expect(revive.body.code).toBe('BANNER_ARCHIVED')
  })
})

describe('banners: schedule and placement', () => {
  it('includes the start, excludes the end, and says when the answer changes', async () => {
    const h = await setup()
    const now = Date.now()
    const startsAt = new Date(now + HOUR).toISOString()
    const endsAt = new Date(now + 2 * HOUR).toISOString()
    const scheduled = await h.publish({ startsAt, endsAt })
    expect(scheduled).toMatchObject({ status: 'scheduled' })

    at(now + HOUR - 1)
    expect(await h.active()).toMatchObject({ banners: [], nextChangeAt: startsAt })
    at(now + HOUR)
    expect(await h.active()).toMatchObject({ nextChangeAt: endsAt })
    expect(await h.titles()).toHaveLength(1)
    at(now + 2 * HOUR - 1)
    expect(await h.titles()).toHaveLength(1)
    at(now + 2 * HOUR)
    expect(await h.active()).toMatchObject({ banners: [], nextChangeAt: null })
  })

  it('moves the window when a new schedule is published, and refuses one already over', async () => {
    const h = await setup()
    const live = await h.publish()
    const later = new Date(Date.now() + HOUR).toISOString()
    const edit = await h.call('/banners/update', {
      id: live.id,
      version: live.version,
      content: { ...ANNOUNCEMENT, startsAt: later },
    })
    // Saved but not published: still live.
    expect(await h.titles()).toHaveLength(1)
    await h.call('/banners/publish', { id: live.id, version: edit.body.version })
    expect(await h.titles()).toEqual([])

    const past = await h.create({ endsAt: new Date(Date.now() - 1000).toISOString() })
    const refused = await h.call('/banners/publish', { id: past.id, version: 1 })
    expect(refused.body.code).toBe('ENDS_IN_PAST')
    const backwards = await h.call('/banners/create', {
      content: { ...ANNOUNCEMENT, startsAt: later, endsAt: new Date().toISOString() },
    })
    expect(backwards.status).toBe(400)
  })

  it('matches path prefixes on segment boundaries and orders by priority, then newest', async () => {
    const h = await setup()
    const now = Date.now()
    at(now)
    await h.publish({ title: 'Docs only', paths: ['/docs/'], priority: 50 })
    at(now + 1000)
    await h.publish({ title: 'Old', priority: 10 })
    at(now + 2000)
    await h.publish({ title: 'New', priority: 10 })

    expect(await h.titles(null, '/docs')).toEqual(['Docs only', 'New', 'Old'])
    expect(await h.titles(null, '/docs/api?x=1')).toEqual(['Docs only', 'New', 'Old'])
    expect(await h.titles(null, '/docsearch')).toEqual(['New', 'Old'])
    expect((await h.call('/banners/active?path=docs', undefined, null)).status).toBe(400)
  })
})

describe('banners: audiences', () => {
  /** "Beta" is the people tagged `beta`, as a saved People segment. */
  async function betaSetup() {
    const h = await setup()
    const ada = await h.signUp('ada@example.com')
    const bob = await h.signUp('bob@example.com')
    const tag = (await h.call('/people/tags/create', { name: 'beta' })).body.id as string
    await h.call('/people/tags/assign', { tagIds: [tag], userIds: [ada.id] })
    const segment = (
      await h.call('/people/segments/create', {
        name: 'Beta members',
        status: 'all',
        search: '',
        tagIds: [tag],
      })
    ).body.id as string
    return { ...h, ada, bob, tag, segment }
  }

  it('schedules an announcement for Beta and withdraws it', async () => {
    const h = await betaSetup()
    const now = Date.now()
    const startsAt = new Date(now + HOUR).toISOString()
    const endsAt = new Date(now + 2 * HOUR).toISOString()
    const banner = await h.publish({ audience: 'segment', segmentId: h.segment, startsAt, endsAt })
    const seen = async () => ({
      member: (await h.titles(h.ada.headers)).length,
      nonmember: (await h.titles(h.bob.headers)).length,
      anonymous: (await h.titles(null)).length,
    })

    at(now + HOUR - 1)
    expect(await seen()).toEqual({ member: 0, nonmember: 0, anonymous: 0 })
    // Someone it does not target learns nothing, not even when it starts.
    expect((await h.active(h.bob.headers)).nextChangeAt).toBeNull()
    at(now + HOUR)
    expect(await seen()).toEqual({ member: 1, nonmember: 0, anonymous: 0 })
    at(now + 2 * HOUR)
    expect(await seen()).toEqual({ member: 0, nonmember: 0, anonymous: 0 })

    at(now + HOUR)
    await h.call('/banners/withdraw', { id: banner.id, version: banner.version })
    expect(await seen()).toEqual({ member: 0, nonmember: 0, anonymous: 0 })
  })

  it('follows the segment as membership changes, and hides the banner once it is gone', async () => {
    const h = await betaSetup()
    await h.publish({ audience: 'segment', segmentId: h.segment })
    await h.call('/people/tags/assign', { tagIds: [h.tag], userIds: [h.bob.id] })
    expect(await h.titles(h.bob.headers)).toHaveLength(1)

    await h.call('/people/segments/delete', { id: h.segment })
    expect(await h.titles(h.ada.headers)).toEqual([])
    expect(await h.titles(h.bob.headers)).toEqual([])
  })

  it('never targets a segment that matches names or emails people choose themselves', async () => {
    const h = await betaSetup()
    const content = { name: 'By email', status: 'all', search: '@acme.test', tagIds: [] }
    const search = (await h.call('/people/segments/create', content)).body.id as string
    const draft = await h.create({ audience: 'segment', segmentId: search })
    const refused = await h.call('/banners/publish', { id: draft.id, version: 1 })
    expect(refused.body.code).toBe('SEGMENT_NOT_TARGETABLE')

    // A segment that gains a search after publication stops matching.
    await h.publish({ audience: 'segment', segmentId: h.segment })
    expect(await h.titles(h.ada.headers)).toHaveLength(1)
    const updated = await h.call('/people/segments/update', {
      id: h.segment,
      name: 'Beta members',
      status: 'all',
      search: 'ada',
      tagIds: [h.tag],
    })
    expect(updated.status).toBe(200)
    expect(await h.titles(h.ada.headers)).toEqual([])

    const missing = await h.create({ audience: 'segment', segmentId: 'nothing' })
    const gone = await h.call('/banners/publish', { id: missing.id, version: 1 })
    expect(gone.body.code).toBe('SEGMENT_NOT_FOUND')
  })

  it('works without People: no segments, and everything else as usual', async () => {
    const h = await setup({}, { withPeople: false })
    expect((await h.call('/banners/config')).body.segmentsAvailable).toBe(false)
    const draft = await h.create({ audience: 'segment', segmentId: 'any' })
    const refused = await h.call('/banners/publish', { id: draft.id, version: 1 })
    expect(refused.body.code).toBe('SEGMENTS_UNAVAILABLE')

    const ada = await h.signUp('ada@example.com')
    await h.publish({ title: 'Members', audience: 'signed-in' })
    await h.publish({ title: 'Visitors', audience: 'signed-out' })
    expect(await h.titles(ada.headers)).toEqual(['Members'])
    expect(await h.titles(null)).toEqual(['Visitors'])
  })
})

describe('banners: dismissals', () => {
  it('saves one per account and publication, however often it is asked', async () => {
    const h = await setup()
    const ada = await h.signUp('ada@example.com')
    const bob = await h.signUp('bob@example.com')
    const banner = await h.publish()
    const body = { id: banner.id, revision: 1 }

    expect((await h.call('/banners/dismiss', body, null)).status).toBe(401)
    const results = await Promise.all([
      h.call('/banners/dismiss', body, ada.headers),
      h.call('/banners/dismiss', body, ada.headers),
    ])
    expect(results.map((r) => r.status)).toEqual([200, 200])
    expect((await h.call('/banners/dismiss', body, ada.headers)).status).toBe(200)
    expect(h.sqlite.prepare('SELECT COUNT(*) AS n FROM bannerDismissal').get()).toEqual({ n: 1 })
    expect(await h.titles(ada.headers)).toEqual([])
    expect(await h.titles(bob.headers)).toHaveLength(1)

    // Publishing again is a new message: everyone sees it.
    await h.call('/banners/publish', { id: banner.id, version: banner.version })
    expect(await h.titles(ada.headers)).toHaveLength(1)
  })

  it('accepts a dismissal of the current publication only', async () => {
    const h = await setup()
    const ada = await h.signUp('ada@example.com')
    const first = await h.publish()
    const dismiss = (revision: number) =>
      h.call('/banners/dismiss', { id: first.id, revision }, ada.headers)
    const second = (await h.call('/banners/publish', { id: first.id, version: first.version })).body

    expect((await dismiss(1)).body.code).toBe('BANNER_NOT_FOUND')
    const withdrawn = (await h.call('/banners/withdraw', { id: first.id, version: second.version }))
      .body
    expect((await dismiss(2)).body.code).toBe('BANNER_NOT_FOUND')
    await h.call('/banners/archive', { id: first.id, version: withdrawn.version })
    expect((await dismiss(2)).body.code).toBe('BANNER_NOT_FOUND')
    expect(h.sqlite.prepare('SELECT COUNT(*) AS n FROM bannerDismissal').get()).toEqual({ n: 0 })
  })

  it('does not reveal drafts through dismissal', async () => {
    const h = await setup()
    const ada = await h.signUp('ada@example.com')
    const draft = await h.create()
    for (const body of [
      { id: draft.id, revision: 1 },
      { id: 'nothing', revision: 1 },
    ]) {
      const response = await h.call('/banners/dismiss', body, ada.headers)
      expect(response.body.code).toBe('BANNER_NOT_FOUND')
    }
  })
})

describe('banners: permissions', () => {
  const writes = [
    '/banners/create',
    '/banners/update',
    '/banners/publish',
    '/banners/withdraw',
    '/banners/archive',
  ]
  const body = { id: 'x', version: 1, content: ANNOUNCEMENT }

  it('lets only admins reach the admin routes', async () => {
    const h = await setup()
    const ada = await h.signUp('ada@example.com')
    for (const path of ['/banners/config', '/banners/list', ...writes]) {
      const input = writes.includes(path) ? body : undefined
      expect((await h.call(path, input, null)).status, path).toBe(401)
      expect((await h.call(path, input, ada.headers)).status, path).toBe(403)
    }
  })

  it('holds each route to its operation', async () => {
    const h = await setup({
      adminRoles: ['admin', 'viewer', 'writer'],
      permissions: {
        admin: ['*'],
        viewer: ['banners.read'],
        writer: ['banners.read', 'banners.edit'],
      },
    })
    const viewer = await h.signUp('viewer@example.com', 'viewer')
    const writer = await h.signUp('writer@example.com', 'writer')

    expect((await h.call('/banners/list', undefined, viewer.headers)).status).toBe(200)
    for (const path of writes) {
      expect((await h.call(path, body, viewer.headers)).body.code, path).toBe('OPERATION_DENIED')
    }
    const draft = (await h.call('/banners/create', { content: ANNOUNCEMENT }, writer.headers)).body
    for (const path of ['/banners/publish', '/banners/withdraw', '/banners/archive']) {
      const response = await h.call(path, { id: draft.id, version: 1 }, writer.headers)
      expect(response.body.code, path).toBe('OPERATION_DENIED')
    }
    expect((await h.call('/banners/config', undefined, writer.headers)).body.operations).toEqual([
      'banners.read',
      'banners.edit',
    ])
    expect(ADMIN_OPERATIONS).toContain('banners.publish')
  })
})

describe('banners: not installed', () => {
  it('adds no routes and no tables', async () => {
    const h = await createHarness([people()])
    const admin = await h.signUp('boss@example.com', 'admin')
    for (const path of ['/banners/config', '/banners/list', '/banners/active']) {
      expect((await h.call(path, undefined, admin.headers)).status, path).toBe(404)
    }
    expect((await h.call('/people/config', undefined, admin.headers)).status).toBe(200)
    const tables = h.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'banner%'")
      .all()
    expect(tables).toEqual([])
  })
})
