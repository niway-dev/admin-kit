import { type HostUser, type KitRuntime, executeRoute, roleAdminCheck } from '@admin-kit/core'
import { type MemoryCtx, memoryCtx, memoryHost } from '@admin-kit/core/testing'
import { earlyAccess, earlyAccessDefinition } from '@admin-kit/early-access'
import { describe, expect, it, vi } from 'vitest'
import { featuresDefinition } from './definition'
import { features } from './plugin'

// Early access and features on an in-memory host, with no Better Auth: the
// read-through goes through `wire(siblings)` instead of Better Auth's plugin list.

const USERS: Record<string, HostUser> = {
  admin: { id: 'u-admin', email: 'admin@example.com', role: 'admin', emailVerified: true },
  ada: { id: 'u-ada', email: 'ada@example.com', role: 'user', emailVerified: true },
}
const REGISTRY = { 'new-editor': { default: false }, dark: { default: false } }

function setup(options: { directory?: boolean } = {}) {
  const host = memoryHost({ users: USERS, ...options })
  const ea = earlyAccessDefinition({ host, features: ['new-editor', 'unrelated'] })
  const flags = featuresDefinition({ host, registry: REGISTRY })
  const runtime: KitRuntime<MemoryCtx> = {
    identity: host,
    admin: roleAdminCheck(),
    request: (ctx) => ctx.request,
    logger: host.logger,
  }
  const run = (route: unknown, input: unknown, as?: keyof typeof USERS) =>
    executeRoute(route as never, runtime, memoryCtx(as ? { 'x-user': as } : {}), input)
  return { ea, flags, run }
}

describe('features read-through without Better Auth', () => {
  it('counts an approved early-access entry as a grant once wired', async () => {
    const { ea, flags, run } = setup()
    flags.wire(new Map([[ea.id, ea]]))

    await run(ea.route.earlyAccessGrant, { feature: 'new-editor', userId: 'u-ada' }, 'admin')
    expect(await run(flags.route.featuresMe, undefined, 'ada')).toMatchObject({
      flags: { 'new-editor': true, dark: false },
    })

    const { entries } = (await run(ea.route.earlyAccessList, {}, 'admin')) as {
      entries: { id: string }[]
    }
    await run(ea.route.earlyAccessRevoke, { id: entries[0]!.id }, 'admin')
    expect(await run(flags.route.featuresMe, undefined, 'ada')).toMatchObject({
      flags: { 'new-editor': false },
    })
  })

  it('ignores early access when it is not wired', async () => {
    const { ea, flags, run } = setup()
    await run(ea.route.earlyAccessGrant, { feature: 'new-editor', userId: 'u-ada' }, 'admin')
    expect(await run(flags.route.featuresMe, undefined, 'ada')).toMatchObject({
      flags: { 'new-editor': false },
    })
  })

  it('never reads early access when it shares no key with the registry', async () => {
    const { flags, run } = setup()
    const approvedFeatures = vi.fn(async () => new Set<string>())
    flags.wire(
      new Map([
        [
          'early-access',
          {
            id: 'early-access',
            models: [],
            routes: [],
            api: { features: ['other'], approvedFeatures },
          },
        ],
      ]),
    )
    await run(flags.route.featuresMe, undefined, 'ada')
    expect(approvedFeatures).not.toHaveBeenCalled()
  })
})

describe('user lookups on a host without a directory', () => {
  it('lists without user details and refuses a grant it cannot resolve', async () => {
    const { ea, flags, run } = setup({ directory: false })
    await run(ea.route.earlyAccessRequest, { feature: 'new-editor' }, 'ada')
    expect(await run(ea.route.earlyAccessList, {}, 'admin')).toMatchObject({
      entries: [{ userId: 'u-ada', user: null }],
    })
    await expect(
      run(ea.route.earlyAccessGrant, { feature: 'new-editor', email: 'ada@example.com' }, 'admin'),
    ).rejects.toMatchObject({ code: 'USER_LOOKUP_UNAVAILABLE' })
    await expect(
      run(flags.route.featuresGrant, { key: 'dark', userId: 'u-ada' }, 'admin'),
    ).rejects.toMatchObject({ code: 'USER_LOOKUP_UNAVAILABLE' })
  })

  it('keeps the email field on a host that finds people but cannot grant to their id', async () => {
    const host = { ...memoryHost({ users: USERS }), findUserById: undefined }
    const flags = featuresDefinition({ host, registry: REGISTRY })
    const { run } = setup()
    expect(await run(flags.route.featuresConfig, undefined, 'admin')).toMatchObject({
      peopleSearch: false,
    })
    await expect(run(flags.route.featuresPeople, { q: 'ada' }, 'admin')).rejects.toMatchObject({
      code: 'USER_LOOKUP_UNAVAILABLE',
    })
  })

  it('offers the people search only when the host has one', async () => {
    const without = setup({ directory: false })
    expect(await without.run(without.flags.route.featuresConfig, undefined, 'admin')).toMatchObject(
      { peopleSearch: false },
    )
    await expect(
      without.run(without.flags.route.featuresPeople, { q: 'ada' }, 'admin'),
    ).rejects.toMatchObject({ code: 'USER_LOOKUP_UNAVAILABLE' })

    const { flags, run } = setup()
    expect(await run(flags.route.featuresConfig, undefined, 'admin')).toMatchObject({
      peopleSearch: true,
    })
    expect(await run(flags.route.featuresPeople, { q: 'ADA' }, 'admin')).toEqual({
      people: [{ id: 'u-ada', email: 'ada@example.com', name: null }],
    })
  })

  it('resolves grants and list details through the directory when the host has one', async () => {
    const { ea, flags, run } = setup()
    await run(flags.route.featuresGrant, { key: 'dark', email: 'ada@example.com' }, 'admin')
    expect(await run(flags.route.featuresGrants, { key: 'dark' }, 'admin')).toMatchObject({
      grants: [{ userId: 'u-ada', user: { email: 'ada@example.com' } }],
    })
    await expect(
      run(ea.route.earlyAccessGrant, { feature: 'new-editor', userId: 'nobody' }, 'admin'),
    ).rejects.toMatchObject({ code: 'USER_NOT_FOUND' })
  })
})

describe('the Better Auth plugins mount the same routes as their definitions', () => {
  it.each([
    ['early access', earlyAccess({ features: ['a'] })],
    ['features', features({ registry: { a: { default: false } } })],
  ])('%s', (_name, plugin) => {
    const endpoints = Object.entries(plugin.endpoints).map(
      ([id, e]) => `${id} ${String(e.options.method)} ${e.path}`,
    )
    expect(endpoints).toEqual(plugin.definition.routes.map((r) => `${r.id} ${r.method} ${r.path}`))
  })
})

describe('history of one person', () => {
  it('dates a grant that took over an opt-in when it was granted, not when they opted in', async () => {
    vi.useFakeTimers({ now: new Date('2026-03-01') })
    try {
      const host = memoryHost({ users: USERS })
      const flags = featuresDefinition({
        host,
        registry: { dark: { default: false, labs: true } },
      })
      const { run } = setup()
      await run(
        flags.route.featuresSetState,
        { key: 'dark', mode: 'targeted', optInAllowed: true },
        'admin',
      )
      await run(flags.route.featuresOptIn, { key: 'dark', enabled: true }, 'ada')
      const ada = { userId: 'u-ada', email: 'ada@example.com', createdAt: new Date('2026-01-01') }
      expect(await flags.api.historyForUser(memoryCtx(), ada)).toMatchObject([
        { event: 'opted-in', subject: 'dark', occurredAt: new Date('2026-03-01') },
      ])

      vi.setSystemTime(new Date('2026-03-05'))
      await run(flags.route.featuresGrant, { key: 'dark', userId: 'u-ada' }, 'admin')

      expect(await flags.api.historyForUser(memoryCtx(), ada)).toMatchObject([
        { event: 'granted', actorId: 'u-admin', occurredAt: new Date('2026-03-05') },
      ])
    } finally {
      vi.useRealTimers()
    }
  })
})
