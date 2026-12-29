import { earlyAccess } from '@admin-kit/early-access'
import { policies, type Filter, type HostAdapter, type RecordStore } from '@admin-kit/core'
import { describe, expect, it, vi } from 'vitest'
import { features, type FeatureKeyOf } from './plugin'
import { createFeaturesService } from './service'
import { createHarness } from './test-harness'

const statusOf = async (promise: Promise<unknown>) => {
  try {
    await promise
  } catch (error) {
    return (error as { statusCode?: number }).statusCode
  }
  return 200
}

const codeOf = async (promise: Promise<unknown>) => {
  try {
    await promise
  } catch (error) {
    return (error as { body?: { code?: string } }).body?.code
  }
  return undefined
}

const REGISTRY = {
  'new-editor': { default: false, labs: true },
  'bypass-login': { default: true },
  'maintenance-banner': { default: false },
} as const

const makePlugin = (options: Partial<Parameters<typeof features>[0]> = {}) =>
  features({ registry: REGISTRY, ...options })

async function setup<const P extends ReturnType<typeof features<any>>>(
  plugin: P,
  authOptions?: Parameters<typeof createHarness>[1],
) {
  const h = await createHarness(plugin, authOptions as never)
  const adminHeaders = await h.sessionFor('boss@example.com', 'admin')
  const ada = await h.sessionFor('ada@example.com')
  const bob = await h.sessionFor('bob@example.com')
  const idOf = (email: string) =>
    (h.sqlite.prepare('SELECT id FROM user WHERE email = ?').get(email) as { id: string }).id
  const setState = (key: string, mode: 'on' | 'off' | 'targeted', optInAllowed = false) =>
    (h.auth.api as any).featuresSetState({
      headers: adminHeaders,
      body: { key, mode, optInAllowed },
    })
  return { ...h, adminHeaders, ada, bob, idOf, setState, api: h.auth.api as any }
}

describe('registry', () => {
  it('types the keys from the registry', async () => {
    const plugin = makePlugin()
    const key: FeatureKeyOf<typeof plugin> = 'new-editor'
    expect(key).toBe('new-editor')
    const h = await setup(plugin)

    expect(await plugin.isEnabled(h.idOf('ada@example.com'), 'bypass-login')).toBe(true)
    // @ts-expect-error 'editor' is not in the registry
    await expect(plugin.isEnabled(h.idOf('ada@example.com'), 'editor')).rejects.toThrow(
      /Unknown feature/,
    )
    expect(await plugin.evaluate(null)).toEqual({
      'new-editor': false,
      'bypass-login': true,
      'maintenance-banner': false,
    })
  })

  it('refuses a bad registry at startup', () => {
    expect(() => features({ registry: {} })).toThrow(/at least one/)
    expect(() => features({ registry: { 'Bad Key': { default: false } } })).toThrow(/must match/)
    expect(() => features({ registry: { '1abc': { default: false } } })).toThrow(/must match/)
    expect(() => features({ registry: { ['a'.repeat(101)]: { default: false } } })).toThrow(
      /at most 100/,
    )
    expect(() => features({ registry: { ok: { default: 'yes' as never } } })).toThrow(/boolean/)
    const many = Object.fromEntries(
      Array.from({ length: 101 }, (_, i) => [`key-${i}`, { default: false }]),
    )
    expect(() => features({ registry: many })).toThrow(/at most 100/)
  })

  it('answers 400 UNKNOWN_FEATURE on every endpoint that takes a key', async () => {
    const h = await setup(makePlugin())
    const bad = { key: 'nope' }
    const calls = [
      () => h.api.featuresOptIn({ headers: h.ada, body: { ...bad, enabled: true } }),
      () =>
        h.api.featuresSetState({
          headers: h.adminHeaders,
          body: { ...bad, mode: 'on', optInAllowed: false },
        }),
      () =>
        h.api.featuresGrant({
          headers: h.adminHeaders,
          body: { ...bad, email: 'ada@example.com' },
        }),
      () => h.api.featuresRevoke({ headers: h.adminHeaders, body: { ...bad, userId: 'x' } }),
      () => h.api.featuresGrants({ headers: h.adminHeaders, query: bad }),
    ]
    for (const call of calls) {
      expect(await statusOf(call())).toBe(400)
      expect(await codeOf(call())).toBe('UNKNOWN_FEATURE')
    }
  })
})

describe('GET /features/me', () => {
  it('answers a signed-out caller with modes and defaults only', async () => {
    const h = await setup(makePlugin())
    await h.setState('new-editor', 'on')
    await h.setState('bypass-login', 'off')
    await h.api.featuresGrant({
      headers: h.adminHeaders,
      body: { key: 'maintenance-banner', email: 'ada@example.com' },
    })

    expect(await h.api.featuresMe({})).toEqual({
      flags: { 'new-editor': true, 'bypass-login': false, 'maintenance-banner': false },
      version: 1,
    })
  })

  it('applies a grant for the signed-in person only', async () => {
    const h = await setup(makePlugin())
    await h.api.featuresGrant({
      headers: h.adminHeaders,
      body: { key: 'maintenance-banner', email: 'ada@example.com' },
    })

    expect((await h.api.featuresMe({ headers: h.ada })).flags['maintenance-banner']).toBe(true)
    expect((await h.api.featuresMe({ headers: h.bob })).flags['maintenance-banner']).toBe(false)
  })

  it('keeps the kill switch above a grant', async () => {
    const h = await setup(makePlugin())
    await h.api.featuresGrant({
      headers: h.adminHeaders,
      body: { key: 'maintenance-banner', email: 'ada@example.com' },
    })
    await h.setState('maintenance-banner', 'off')

    expect((await h.api.featuresMe({ headers: h.ada })).flags['maintenance-banner']).toBe(false)
  })

  it('serves the bearer-session contract: a token instead of the cookie', async () => {
    const h = await setup(makePlugin())
    const response = await h.auth.handler(
      new Request(`${h.ORIGIN}/api/auth/features/me`, { headers: { cookie: '' } }),
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      flags: { 'new-editor': false, 'bypass-login': true, 'maintenance-banner': false },
      version: 1,
    })
  })
})

describe('Labs and opt-in', () => {
  it('lists only labs keys, available while opt-in is allowed and the flag is not off', async () => {
    const h = await setup(makePlugin())
    expect(await h.api.featuresLabs({ headers: h.ada })).toEqual({
      labs: [{ key: 'new-editor', available: false, optedIn: false, granted: false }],
      version: 1,
    })

    await h.setState('new-editor', 'targeted', true)
    expect((await h.api.featuresLabs({ headers: h.ada })).labs[0].available).toBe(true)

    await h.setState('new-editor', 'off', true)
    expect((await h.api.featuresLabs({ headers: h.ada })).labs[0].available).toBe(false)
  })

  it('requires a session for labs and opt-in', async () => {
    const h = await setup(makePlugin())
    expect(await statusOf(h.api.featuresLabs({}))).toBe(401)
    expect(
      await statusOf(h.api.featuresOptIn({ body: { key: 'new-editor', enabled: true } })),
    ).toBe(401)
  })

  it('turns the flag on for the person who opted in, and off when they opt out', async () => {
    const onOptIn = vi.fn()
    const h = await setup(makePlugin({ hooks: { onOptIn } }))
    await h.setState('new-editor', 'targeted', true)

    expect(
      await h.api.featuresOptIn({ headers: h.ada, body: { key: 'new-editor', enabled: true } }),
    ).toEqual({
      optedIn: true,
      granted: false,
    })
    expect((await h.api.featuresMe({ headers: h.ada })).flags['new-editor']).toBe(true)
    expect((await h.api.featuresMe({ headers: h.bob })).flags['new-editor']).toBe(false)
    expect(onOptIn).toHaveBeenCalledTimes(1)

    await h.api.featuresOptIn({ headers: h.ada, body: { key: 'new-editor', enabled: false } })
    expect((await h.api.featuresMe({ headers: h.ada })).flags['new-editor']).toBe(false)
    expect(onOptIn).toHaveBeenCalledTimes(2)
  })

  it('answers 403 for a non-labs key, for optInAllowed false and for a switched-off flag', async () => {
    const h = await setup(makePlugin())
    // optInAllowed is false by default
    expect(
      await statusOf(
        h.api.featuresOptIn({ headers: h.ada, body: { key: 'new-editor', enabled: true } }),
      ),
    ).toBe(403)
    // a key that is not labs
    expect(
      await statusOf(
        h.api.featuresOptIn({ headers: h.ada, body: { key: 'bypass-login', enabled: true } }),
      ),
    ).toBe(403)
    // an admin cannot allow opt-in on a non-labs key either
    expect(await statusOf(h.setState('bypass-login', 'targeted', true))).toBe(400)
    // a flag switched off
    await h.setState('new-editor', 'off', true)
    expect(
      await statusOf(
        h.api.featuresOptIn({ headers: h.ada, body: { key: 'new-editor', enabled: true } }),
      ),
    ).toBe(403)
    expect(
      await codeOf(
        h.api.featuresOptIn({ headers: h.ada, body: { key: 'new-editor', enabled: true } }),
      ),
    ).toBe('OPT_IN_NOT_ALLOWED')
  })

  it('ends the experiment for opt-in people when optInAllowed goes false, and restores it later', async () => {
    const h = await setup(makePlugin())
    await h.setState('new-editor', 'targeted', true)
    await h.api.featuresOptIn({ headers: h.ada, body: { key: 'new-editor', enabled: true } })

    await h.setState('new-editor', 'targeted', false)
    expect((await h.api.featuresMe({ headers: h.ada })).flags['new-editor']).toBe(false)

    await h.setState('new-editor', 'targeted', true)
    expect((await h.api.featuresMe({ headers: h.ada })).flags['new-editor']).toBe(true)
  })

  it('stays one row when the same opt-in arrives concurrently', async () => {
    const onOptIn = vi.fn()
    const h = await setup(makePlugin({ hooks: { onOptIn } }))
    await h.setState('new-editor', 'targeted', true)

    await Promise.all(
      Array.from({ length: 5 }, () =>
        h.api.featuresOptIn({ headers: h.ada, body: { key: 'new-editor', enabled: true } }),
      ),
    )
    const rows = h.sqlite.prepare('SELECT * FROM featureGrant').all()
    expect(rows).toHaveLength(1)
  })
})

describe('admin endpoints', () => {
  it('answer 401 without a session and 403 for a non-admin, on every route', async () => {
    const h = await setup(makePlugin())
    const attempts = (headers?: Headers) => [
      () => h.api.featuresConfig({ headers }),
      () => h.api.featuresList({ headers }),
      () => h.api.featuresStats({ headers }),
      () => h.api.featuresGrants({ headers, query: { key: 'new-editor' } }),
      () =>
        h.api.featuresSetState({
          headers,
          body: { key: 'new-editor', mode: 'on', optInAllowed: false },
        }),
      () => h.api.featuresGrant({ headers, body: { key: 'new-editor', email: 'bob@example.com' } }),
      () => h.api.featuresRevoke({ headers, body: { key: 'new-editor', userId: 'x' } }),
    ]
    for (const call of attempts()) expect(await statusOf(call())).toBe(401)
    for (const call of attempts(h.ada)) expect(await statusOf(call())).toBe(403)
  })

  it('honours isAdmin and adminRoles', async () => {
    const custom = await setup(
      makePlugin({ isAdmin: ({ user }) => user.email === 'ada@example.com' }),
    )
    expect(await statusOf(custom.api.featuresStats({ headers: custom.ada }))).toBe(200)
    expect(await statusOf(custom.api.featuresStats({ headers: custom.adminHeaders }))).toBe(403)

    const roles = await setup(makePlugin({ adminRoles: ['admin'] }))
    expect(await statusOf(roles.api.featuresStats({ headers: roles.adminHeaders }))).toBe(200)
  })

  it('describes the registry in config', async () => {
    const h = await setup(makePlugin())
    expect(await h.api.featuresConfig({ headers: h.adminHeaders })).toEqual({
      models: { state: 'featureState', grant: 'featureGrant' },
      features: [
        { key: 'new-editor', default: false, labs: true },
        { key: 'bypass-login', default: true, labs: false },
        { key: 'maintenance-banner', default: false, labs: false },
      ],
      modes: ['on', 'off', 'targeted'],
      peopleSearch: true,
    })
  })

  it('lists state with grant and opt-in counts, and stats', async () => {
    const h = await setup(makePlugin())
    await h.setState('new-editor', 'targeted', true)
    await h.setState('bypass-login', 'off')
    await h.api.featuresOptIn({ headers: h.ada, body: { key: 'new-editor', enabled: true } })
    await h.api.featuresGrant({
      headers: h.adminHeaders,
      body: { key: 'new-editor', email: 'bob@example.com' },
    })

    const { features: listed } = await h.api.featuresList({ headers: h.adminHeaders })
    expect(listed.map((f: any) => [f.key, f.mode, f.optInAllowed, f.grants, f.optIns])).toEqual([
      ['new-editor', 'targeted', true, 1, 1],
      ['bypass-login', 'off', false, 0, 0],
      ['maintenance-banner', 'targeted', false, 0, 0],
    ])
    expect(listed[0].updatedBy).toBe(h.idOf('boss@example.com'))
    expect(listed[2].updatedAt).toBeNull()

    expect(await h.api.featuresStats({ headers: h.adminHeaders })).toEqual({
      total: 3,
      on: 0,
      off: 1,
      targeted: 2,
      grants: 1,
      optIns: 1,
    })
  })

  it('upserts state without duplicating the key and fires onStateChange', async () => {
    const onStateChange = vi.fn()
    const h = await setup(makePlugin({ hooks: { onStateChange } }))
    await h.setState('bypass-login', 'off')
    await h.setState('bypass-login', 'on')
    await Promise.all([
      h.setState('maintenance-banner', 'on'),
      h.setState('maintenance-banner', 'off'),
    ])

    expect(h.sqlite.prepare('SELECT * FROM featureState').all()).toHaveLength(2)
    expect(onStateChange).toHaveBeenCalledTimes(4)
    expect(onStateChange.mock.calls[0]![0]).toMatchObject({
      key: 'bypass-login',
      state: { mode: 'off' },
    })
  })

  it('grants by email or userId, is idempotent, promotes an opt-in and lists grants', async () => {
    const onGrant = vi.fn()
    const h = await setup(makePlugin({ hooks: { onGrant } }))
    await h.setState('new-editor', 'targeted', true)
    await h.api.featuresOptIn({ headers: h.ada, body: { key: 'new-editor', enabled: true } })

    const byEmail = await h.api.featuresGrant({
      headers: h.adminHeaders,
      body: { key: 'new-editor', email: ' ADA@example.com ' },
    })
    expect(byEmail.changed).toBe(true)
    expect(byEmail.grant.source).toBe('granted')
    const again = await h.api.featuresGrant({
      headers: h.adminHeaders,
      body: { key: 'new-editor', userId: h.idOf('ada@example.com') },
    })
    expect(again.changed).toBe(false)
    expect(onGrant).toHaveBeenCalledTimes(1)
    expect(h.sqlite.prepare('SELECT * FROM featureGrant').all()).toHaveLength(1)

    await Promise.all(
      Array.from({ length: 4 }, () =>
        h.api.featuresGrant({
          headers: h.adminHeaders,
          body: { key: 'new-editor', email: 'bob@example.com' },
        }),
      ),
    )
    const { grants, total } = await h.api.featuresGrants({
      headers: h.adminHeaders,
      query: { key: 'new-editor' },
    })
    expect(total).toBe(2)
    expect(grants.map((g: any) => g.user.email).toSorted()).toEqual([
      'ada@example.com',
      'bob@example.com',
    ])
  })

  it('finds people by part of their email or name, for admins only', async () => {
    const h = await setup(makePlugin())
    h.sqlite.prepare("UPDATE user SET name = 'Zoe Lane' WHERE email = 'bob@example.com'").run()
    const find = async (q: string) =>
      (await h.api.featuresPeople({ headers: h.adminHeaders, query: { q } })).people.map(
        (person: any) => person.email,
      )
    expect(await find('ADA@')).toEqual(['ada@example.com'])
    expect(await find('zoe l')).toEqual(['bob@example.com'])
    expect(await find('nobody')).toEqual([])
    expect(await statusOf(find(' a '))).toBe(400)
    expect(await statusOf(h.api.featuresPeople({ query: { q: 'ada' } }))).toBe(401)
    const ada = await h.sessionFor('ada2@example.com')
    expect(await statusOf(h.api.featuresPeople({ headers: ada, query: { q: 'ada' } }))).toBe(403)
  })

  it('rejects a grant with both or neither of userId and email, and an unknown user', async () => {
    const h = await setup(makePlugin())
    const grant = (body: unknown) => h.api.featuresGrant({ headers: h.adminHeaders, body })
    expect(await statusOf(grant({ key: 'new-editor' }))).toBe(400)
    expect(
      await statusOf(grant({ key: 'new-editor', userId: 'a', email: 'ada@example.com' })),
    ).toBe(400)
    expect(await statusOf(grant({ key: 'new-editor', email: 'ghost@example.com' }))).toBe(404)
  })

  it('revokes a grant, leaves an opt-in alone and fires onRevoke once', async () => {
    const onRevoke = vi.fn()
    const h = await setup(makePlugin({ hooks: { onRevoke } }))
    await h.setState('new-editor', 'targeted', true)
    await h.api.featuresGrant({
      headers: h.adminHeaders,
      body: { key: 'maintenance-banner', email: 'ada@example.com' },
    })
    const revoke = (key: string) =>
      h.api.featuresRevoke({
        headers: h.adminHeaders,
        body: { key, userId: h.idOf('ada@example.com') },
      })

    expect(await revoke('maintenance-banner')).toEqual({ revoked: true })
    expect(await revoke('maintenance-banner')).toEqual({ revoked: false })
    expect(onRevoke).toHaveBeenCalledTimes(1)
    expect((await h.api.featuresMe({ headers: h.ada })).flags['maintenance-banner']).toBe(false)

    await h.api.featuresOptIn({ headers: h.ada, body: { key: 'new-editor', enabled: true } })
    expect(await revoke('new-editor')).toEqual({ revoked: false })
    expect((await h.api.featuresMe({ headers: h.ada })).flags['new-editor']).toBe(true)
  })

  it('does not let an opt-out remove an admin grant', async () => {
    const h = await setup(makePlugin())
    await h.setState('new-editor', 'targeted', true)
    await h.api.featuresGrant({
      headers: h.adminHeaders,
      body: { key: 'new-editor', email: 'ada@example.com' },
    })
    expect(
      await h.api.featuresOptIn({ headers: h.ada, body: { key: 'new-editor', enabled: false } }),
    ).toEqual({ optedIn: false, granted: true })
    expect((await h.api.featuresMe({ headers: h.ada })).flags['new-editor']).toBe(true)
  })

  it('deletes grants with the account', async () => {
    const h = await setup(makePlugin())
    await h.api.featuresGrant({
      headers: h.adminHeaders,
      body: { key: 'maintenance-banner', email: 'ada@example.com' },
    })
    h.sqlite.exec('PRAGMA foreign_keys = ON')
    h.sqlite.prepare('DELETE FROM user WHERE email = ?').run('ada@example.com')
    expect(h.sqlite.prepare('SELECT * FROM featureGrant').all()).toHaveLength(0)
  })
})

describe('early-access read-through (spec D5)', () => {
  const both = async () => {
    const ea = earlyAccess({ features: ['new-editor', 'unrelated'] })
    const plugin = makePlugin()
    const h = await setup(plugin, { extraPlugins: [ea] } as never)
    const eaApi = h.auth.api as any
    return { ...h, plugin, ea, eaApi }
  }

  it('counts an approved early-access entry as a grant, and agrees with early access', async () => {
    const h = await both()
    await h.eaApi.earlyAccessRequest({ headers: h.ada, body: { feature: 'new-editor' } })

    // pending is not a grant
    expect((await h.api.featuresMe({ headers: h.ada })).flags['new-editor']).toBe(false)

    await h.eaApi.earlyAccessGrant({
      headers: h.adminHeaders,
      body: { feature: 'new-editor', email: 'ada@example.com' },
    })
    expect(await h.ea.hasEarlyAccess(h.idOf('ada@example.com'), 'new-editor')).toBe(true)
    expect((await h.api.featuresMe({ headers: h.ada })).flags['new-editor']).toBe(true)
    expect(await h.plugin.isEnabled(h.idOf('ada@example.com'), 'new-editor')).toBe(true)
    expect((await h.api.featuresMe({ headers: h.bob })).flags['new-editor']).toBe(false)

    // revoking in early access revokes it here: one source of truth
    const { entries } = await h.eaApi.earlyAccessList({ headers: h.adminHeaders, query: {} })
    await h.eaApi.earlyAccessRevoke({ headers: h.adminHeaders, body: { id: entries[0].id } })
    expect(await h.ea.hasEarlyAccess(h.idOf('ada@example.com'), 'new-editor')).toBe(false)
    expect((await h.api.featuresMe({ headers: h.ada })).flags['new-editor']).toBe(false)
  })

  it('still lets mode off beat an approved early-access entry', async () => {
    const h = await both()
    await h.eaApi.earlyAccessGrant({
      headers: h.adminHeaders,
      body: { feature: 'new-editor', email: 'ada@example.com' },
    })
    await h.setState('new-editor', 'off')
    expect((await h.api.featuresMe({ headers: h.ada })).flags['new-editor']).toBe(false)
  })

  it('ignores early-access keys the registry does not declare', async () => {
    const h = await both()
    await h.eaApi.earlyAccessGrant({
      headers: h.adminHeaders,
      body: { feature: 'unrelated', email: 'ada@example.com' },
    })
    const flags = (await h.api.featuresMe({ headers: h.ada })).flags
    expect(Object.keys(flags).toSorted()).toEqual([
      'bypass-login',
      'maintenance-banner',
      'new-editor',
    ])
  })

  it('works without the early-access plugin installed', async () => {
    const h = await setup(makePlugin())
    expect((await h.api.featuresMe({ headers: h.ada })).flags['new-editor']).toBe(false)
  })
})

describe('rate limits', () => {
  it('declares limits for the user endpoints only, configurable or off', () => {
    const [rule] = makePlugin({ rateLimit: { window: 10, max: 5 } }).rateLimit
    expect(rule).toMatchObject({ window: 10, max: 5 })
    expect(rule!.pathMatcher('/features/me')).toBe(true)
    expect(rule!.pathMatcher('/features/opt-in')).toBe(true)
    expect(rule!.pathMatcher('/features/set-state')).toBe(false)
    expect(makePlugin().rateLimit[0]).toMatchObject({ window: 60, max: 60 })
    expect(makePlugin({ rateLimit: false }).rateLimit).toEqual([])
  })

  it('answers 429 once the window is used up', async () => {
    const h = await setup(makePlugin({ rateLimit: { window: 60, max: 3 } }), {
      rateLimit: { enabled: true, storage: 'memory' },
    } as never)
    const get = () =>
      h.auth.handler(
        new Request(`${h.ORIGIN}/api/auth/features/me`, {
          headers: { 'x-forwarded-for': '203.0.113.9' },
        }),
      )
    const statuses = []
    for (let i = 0; i < 5; i++) statuses.push((await get()).status)
    expect(statuses).toEqual([200, 200, 200, 429, 429])
  })
})

describe('service reads', () => {
  /** A counting fake host: how many store reads does one evaluate cost? */
  function fakeHost() {
    const reads: string[] = []
    const tables: Record<string, Record<string, unknown>[]> = {
      featureState: [{ id: '1', key: 'a', mode: 'targeted', optInAllowed: false }],
      featureGrant: [{ id: '1', userId: 'u1', key: 'a', source: 'granted' }],
    }
    const store = (model: string): RecordStore<any> => ({
      create: async (data) => data,
      findOne: async () => null,
      findMany: async (query) => {
        reads.push(model)
        return (tables[model] ?? []).filter((row) =>
          (query.where ?? []).every((f: Filter) => f.operator === 'in' || row[f.field] === f.value),
        )
      },
      count: async () => 0,
      updateWhere: async () => 0,
      deleteWhere: async () => 0,
    })
    const host: HostAdapter<null> = {
      id: 'fake',
      secret: () => 'test-secret',
      store: (_ctx, model) => store(model),
      getUser: async () => null,
      request: () => null,
      logger: () => ({ error() {}, warn() {} }),
    }
    return { host, reads }
  }

  it('reads state once and the grants once per evaluate', async () => {
    const { host, reads } = fakeHost()
    const service = createFeaturesService<null>({
      host,
      registry: { a: { default: false }, b: { default: true } },
      hooks: {},
    })

    expect(await service.evaluate(null, 'u1')).toEqual({ a: true, b: true })
    expect(reads).toEqual(['featureState', 'featureGrant'])

    reads.length = 0
    expect(await service.evaluate(null, null)).toEqual({ a: false, b: true })
    expect(reads).toEqual(['featureState'])
  })
})

describe('access policies', () => {
  it('lets a policy chain decide who is an admin, with the denying policy in the 403', async () => {
    const h = await setup(
      makePlugin({ access: { policies: [policies.emailDomains(['niway.dev'])] } }),
    )
    const ops = await h.sessionFor('ops@niway.dev')
    h.sqlite.prepare('UPDATE user SET emailVerified = 1 WHERE email = ?').run('ops@niway.dev')
    await expect(h.api.featuresList({ headers: ops })).resolves.toBeDefined()
    let body: Record<string, unknown> | undefined
    try {
      await h.api.featuresList({ headers: h.adminHeaders })
    } catch (error) {
      body = (error as { body?: Record<string, unknown> }).body
    }
    expect(body).toMatchObject({ code: 'POLICY_DENIED', policy: 'email-domains' })
  })

  it('refuses access together with isAdmin', () => {
    expect(() =>
      makePlugin({ access: { policies: [policies.role()] }, isAdmin: () => true }),
    ).toThrow(/either access or isAdmin/)
  })
})
