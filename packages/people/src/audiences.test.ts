import { describe, expect, it } from 'vitest'
import { people } from './adapters/better-auth'
import { createHarness } from './test-harness'

async function setup(
  options: Parameters<typeof people>[0] = { tags: true },
  authOptions: Parameters<typeof createHarness>[1] = {},
) {
  const plugin = people(options)
  const harness = await createHarness(plugin, authOptions)
  const admin = await harness.sessionFor('boss@example.com', 'admin')
  await harness.signUp('ada@example.com', 'Ada')
  await harness.signUp('bob@example.com', 'Bob')
  const idOf = (email: string) =>
    (harness.sqlite.prepare('SELECT id FROM user WHERE email = ?').get(email) as { id: string }).id
  const call = async (path: string, body?: unknown, headers: Headers = admin) => {
    const response = await harness.auth.handler(
      new Request(`${harness.ORIGIN}/api/auth${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          cookie: headers.get('cookie') ?? '',
          origin: harness.ORIGIN,
          'content-type': 'application/json',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    )
    const text = await response.text()
    return { status: response.status, body: (text ? JSON.parse(text) : null) as any }
  }
  const tag = async (name: string) =>
    (await call('/people/tags/create', { name })).body.id as string
  const ada = idOf('ada@example.com')
  const bob = idOf('bob@example.com')
  return { ...harness, plugin, admin, call, idOf, tag, ada, bob }
}

const emails = (result: { body: any }) => result.body.users.map((u: any) => u.email).toSorted()

describe('people() without tags', () => {
  it('has no tables, routes, config flags or provider for them', async () => {
    const h = await setup({})
    const tables = h.sqlite
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'people%'")
      .all()
    expect(tables).toEqual([{ name: 'peopleInvitation' }])
    for (const path of ['/people/tags', '/people/segments', '/people/segments/targets']) {
      expect((await h.call(path)).status, path).toBe(404)
    }
    expect((await h.call('/people/tags/create', { name: 'Beta' })).status).toBe(404)
    const config = await h.call('/people/config')
    expect(config.body).not.toHaveProperty('tagsEnabled')
    const list = await h.call('/people/list')
    expect(list.body.users[0]).not.toHaveProperty('tagIds')
    expect(h.plugin.definition.api).not.toHaveProperty('isInSegment')
    expect(await h.plugin.isInSegment(h.ada, 'anything')).toBe(false)
  })
})

describe('tags', () => {
  it('assigns a tag once, however often and however concurrently it is asked', async () => {
    const h = await setup()
    const beta = await h.tag('Beta')
    const body = { tagIds: [beta], userIds: [h.ada, h.bob, 'ghost'] }

    const results = await Promise.all([
      h.call('/people/tags/assign', body),
      h.call('/people/tags/assign', body),
    ])
    expect(results.map((r) => r.status)).toEqual([200, 200])
    expect(results.reduce((sum, r) => sum + r.body.assigned, 0)).toBe(2)
    expect(results[0]!.body.notFound).toEqual(['ghost'])
    expect((await h.call('/people/tags/assign', body)).body).toEqual({
      assigned: 0,
      already: 2,
      notFound: ['ghost'],
    })
    expect(h.sqlite.prepare('SELECT COUNT(*) AS n FROM peopleUserTag').get()).toEqual({ n: 2 })

    const listed = await h.call('/people/list?search=ada')
    expect(listed.body.users[0].tagIds).toEqual([beta])

    expect(
      (await h.call('/people/tags/unassign', { tagIds: [beta], userIds: [h.ada] })).body,
    ).toEqual({ removed: 1 })
    expect(emails(await h.call(`/people/list?tags=${beta}`))).toEqual(['bob@example.com'])
  })

  it('keeps one tag per name, renames it and deletes it with its memberships', async () => {
    const h = await setup()
    const beta = await h.tag('Beta')
    const duplicate = await h.call('/people/tags/create', { name: '  beta ' })
    expect(duplicate.status).toBe(409)
    expect(duplicate.body.code).toBe('TAG_EXISTS')
    const vip = await h.tag('VIP')
    expect((await h.call('/people/tags/rename', { id: vip, name: 'BETA' })).status).toBe(409)
    expect((await h.call('/people/tags/rename', { id: vip, name: 'Gold' })).body).toEqual({
      id: vip,
      name: 'Gold',
    })
    expect((await h.call('/people/tags/rename', { id: 'nope', name: 'x' })).status).toBe(404)

    await h.call('/people/tags/assign', { tagIds: [beta], userIds: [h.ada] })
    expect((await h.call('/people/tags/delete', { id: beta })).body).toEqual({ deleted: true })
    expect((await h.call('/people/tags')).body.tags).toEqual([{ id: vip, name: 'Gold' }])
    expect(h.sqlite.prepare('SELECT COUNT(*) AS n FROM peopleUserTag').get()).toEqual({ n: 0 })
    const gone = await h.call('/people/tags/assign', { tagIds: [beta], userIds: [h.ada] })
    expect(gone.status).toBe(404)
    expect(gone.body.code).toBe('TAG_NOT_FOUND')
  })

  it('filters by every tag, status and search before paging', async () => {
    const h = await setup()
    const beta = await h.tag('Beta')
    const vip = await h.tag('VIP')
    for (const email of ['cleo@example.com', 'dan@example.com']) await h.signUp(email)
    const others = [h.idOf('cleo@example.com'), h.idOf('dan@example.com')]
    await h.call('/people/tags/assign', { tagIds: [beta], userIds: [h.ada, h.bob, ...others] })
    await h.call('/people/tags/assign', { tagIds: [vip], userIds: [h.ada] })
    await h.call('/people/set-status', { userId: h.bob, status: 'blocked' })

    const query = `tags=${beta}&status=active&limit=2`
    const first = await h.call(`/people/list?${query}`)
    const second = await h.call(`/people/list?${query}&offset=2`)
    expect(first.body).toMatchObject({ total: 3, incomplete: false, nextCursor: null })
    expect(first.body.users).toHaveLength(2)
    expect([...emails(first), ...emails(second)].toSorted()).toEqual([
      'ada@example.com',
      'cleo@example.com',
      'dan@example.com',
    ])
    expect(emails(await h.call(`/people/list?tags=${beta},${vip}`))).toEqual(['ada@example.com'])
    expect(emails(await h.call(`/people/list?tags=${beta}&search=CLE`))).toEqual([
      'cleo@example.com',
    ])
    expect((await h.call(`/people/segments/targets?${query}`)).body.total).toBe(3)

    const eleven = Array.from({ length: 11 }, (_, i) => `t${i}`).join(',')
    expect((await h.call(`/people/list?tags=${eleven}`)).body.code).toBe('TOO_MANY_TAGS')
  })

  it('matches nobody for a deleted or unknown tag', async () => {
    const h = await setup()
    const beta = await h.tag('Beta')
    const vip = await h.tag('VIP')
    await h.call('/people/tags/assign', { tagIds: [beta, vip], userIds: [h.ada] })
    const segment = (await h.call('/people/segments/create', { name: 'Both', tagIds: [beta, vip] }))
      .body
    expect(await h.plugin.isInSegment(h.ada, segment.id)).toBe(true)

    await h.call('/people/tags/delete', { id: vip })
    // The segment keeps requiring the tag: it must not widen to everyone with Beta.
    expect(await h.plugin.isInSegment(h.ada, segment.id)).toBe(false)
    expect((await h.call(`/people/list?tags=${beta},${vip}`)).body.total).toBe(0)
    expect((await h.call(`/people/segments/targets?tags=${vip}`)).body).toEqual({
      userIds: [],
      people: [],
      total: 0,
    })
  })

  it('says a large audience is incomplete and refuses to act on it', async () => {
    const h = await setup()
    const beta = await h.tag('Beta')
    const now = new Date().toISOString()
    const user = h.sqlite.prepare(
      'INSERT INTO user (id, email, name, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 0, ?, ?)',
    )
    const member = h.sqlite.prepare(
      'INSERT INTO peopleUserTag (id, tagId, userId, membershipKey, createdAt) VALUES (?, ?, ?, ?, ?)',
    )
    h.sqlite.exec('BEGIN')
    for (let i = 0; i < 1001; i++) {
      const id = `bulk-${i}`
      user.run(id, `${id}@example.com`, id, now, now)
      member.run(`m-${i}`, beta, id, `${beta}:${id}`, now)
    }
    h.sqlite.exec('COMMIT')

    for (const query of [`tags=${beta}`, 'status=all']) {
      const targets = await h.call(`/people/segments/targets?${query}`)
      expect(targets.status, query).toBe(409)
      expect(targets.body.code, query).toBe('INCOMPLETE_RESULTS')
    }
    expect((await h.call(`/people/list?tags=${beta}`)).body).toMatchObject({
      total: 1000,
      incomplete: true,
    })
    expect((await h.call('/people/segments/targets?search=bulk-99')).body.total).toBe(11)
  })
})

describe('segments', () => {
  it('saves, updates and deletes a filter, and answers membership from it', async () => {
    const h = await setup()
    const beta = await h.tag('Beta')
    await h.call('/people/tags/assign', { tagIds: [beta], userIds: [h.ada, h.bob] })

    const created = await h.call('/people/segments/create', {
      name: 'Active beta',
      status: 'active',
      tagIds: [beta],
    })
    expect(created.body).toMatchObject({ status: 'active', search: '', tagIds: [beta] })
    const id = created.body.id as string
    expect((await h.call('/people/segments/create', { name: 'active BETA' })).body.code).toBe(
      'SEGMENT_EXISTS',
    )
    expect(
      (await h.call('/people/segments/create', { name: 'Ghost', tagIds: ['nope'] })).status,
    ).toBe(404)

    expect(await h.plugin.isInSegment(h.ada, id)).toBe(true)
    expect(await h.plugin.isInSegment(h.idOf('boss@example.com'), id)).toBe(false)
    expect(await h.plugin.isInSegment('ghost', id)).toBe(false)
    expect(await h.plugin.isInSegment(h.ada, 'missing-segment')).toBe(false)
    await h.call('/people/set-status', { userId: h.ada, status: 'blocked' })
    expect(await h.plugin.isInSegment(h.ada, id)).toBe(false)

    const updated = await h.call('/people/segments/update', {
      id,
      name: 'Bobs',
      search: 'bob',
      tagIds: [beta],
    })
    expect(updated.body).toMatchObject({ name: 'Bobs', status: 'all', search: 'bob' })
    expect(await h.plugin.isInSegment(h.bob, id)).toBe(true)
    expect((await h.call('/people/segments')).body.segments).toEqual([updated.body])

    expect((await h.call('/people/segments/delete', { id })).body).toEqual({ deleted: true })
    expect(await h.plugin.isInSegment(h.bob, id)).toBe(false)
  })
})

describe('permissions', () => {
  it('reads with people.read and writes only with people.tags, on every route', async () => {
    const h = await setup({
      tags: true,
      adminRoles: ['admin', 'support'],
      permissions: { admin: ['*'], support: ['people.read'] },
    })
    const beta = await h.tag('Beta')
    const support = await h.sessionFor('sam@example.com', 'support')
    const outsider = await h.sessionFor('eve@example.com')

    for (const path of ['/people/tags', '/people/segments', '/people/segments/targets']) {
      expect((await h.call(path, undefined, support)).status, path).toBe(200)
      expect((await h.call(path, undefined, outsider)).status, path).toBe(403)
      expect((await h.call(path, undefined, new Headers())).status, path).toBe(401)
    }
    const writes: [string, object][] = [
      ['/people/tags/create', { name: 'x' }],
      ['/people/tags/rename', { id: beta, name: 'x' }],
      ['/people/tags/delete', { id: beta }],
      ['/people/tags/assign', { tagIds: [beta], userIds: [h.ada] }],
      ['/people/tags/unassign', { tagIds: [beta], userIds: [h.ada] }],
      ['/people/segments/create', { name: 'x' }],
      ['/people/segments/update', { id: 'x', name: 'x' }],
      ['/people/segments/delete', { id: 'x' }],
    ]
    for (const [path, body] of writes) {
      expect((await h.call(path, body, support)).status, path).toBe(403)
      expect((await h.call(path, body, outsider)).status, path).toBe(403)
    }
    expect((await h.call('/people/config', undefined, support)).body.operations).toEqual([
      'people.read',
    ])
    expect((await h.call('/people/tags')).body.tags).toHaveLength(1)
  })

  it('refuses more ids than one batch takes', async () => {
    const h = await setup({ tags: true, maxBatchSize: 1 })
    const beta = await h.tag('Beta')
    const over = { tagIds: [beta], userIds: [h.ada, h.bob] }
    expect((await h.call('/people/tags/assign', over)).status).toBe(400)
    expect((await h.call('/people/tags/unassign', over)).status).toBe(400)
  })
})

describe('renamed models', () => {
  it('migrates and works under the host names', async () => {
    const h = await setup({
      tags: true,
      schema: {
        peopleTag: { modelName: 'crm_tag', fields: { nameKey: 'slug' } },
        peopleUserTag: { modelName: 'crm_member', fields: { userId: 'account' } },
        peopleSegment: { modelName: 'crm_segment' },
      },
    })
    const beta = await h.tag('Beta')
    await h.call('/people/tags/assign', { tagIds: [beta], userIds: [h.ada] })
    await h.call('/people/segments/create', { name: 'Beta', tagIds: [beta] })
    expect(emails(await h.call(`/people/list?tags=${beta}`))).toEqual(['ada@example.com'])
    expect(h.sqlite.prepare('SELECT account FROM crm_member').all()).toEqual([{ account: h.ada }])
    expect(h.sqlite.prepare('SELECT slug FROM crm_tag').all()).toEqual([{ slug: 'beta' }])
  })
})
