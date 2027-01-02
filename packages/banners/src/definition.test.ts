import {
  type AddonDefinition,
  type HostAdapter,
  type HostUser,
  executeRoute,
} from '@admin-kit/core'
import { memoryCtx, memoryHost, type MemoryCtx } from '@admin-kit/core/testing'
import { describe, expect, it, vi } from 'vitest'
import { bannersDefinition } from './definition'
import type { SegmentSource } from './service'

const boss: HostUser = { id: 'boss', email: 'boss@example.com', role: 'admin' }
const ada: HostUser = { id: 'ada', email: 'ada@example.com' }

const content = { title: 'Hello', body: 'World' }

/** The definition on the in-memory host, with an optional People stand-in wired next to it. */
function setup(
  options: { segments?: Partial<SegmentSource<MemoryCtx>>; host?: HostAdapter<MemoryCtx> } = {},
) {
  const errors = vi.fn()
  const logger = () => ({ error: errors, warn: vi.fn() })
  const base = options.host ?? memoryHost({ users: { boss, ada } })
  const host = { ...base, logger }
  const definition = bannersDefinition<MemoryCtx>({ host })
  if (options.segments) {
    const provider = { id: 'people', models: {}, routes: [], api: options.segments }
    definition.wire(new Map([['people', provider as unknown as AddonDefinition<MemoryCtx>]]))
  }
  const runtime = {
    identity: host,
    admin: ({ user }: { user: HostUser }) => user.role === 'admin',
    request: (ctx: MemoryCtx) => ctx.request,
    logger,
  }
  const call = <T = any>(
    id: keyof typeof definition.route,
    input: unknown = {},
    who: string | null = 'boss',
  ): Promise<T> =>
    executeRoute(
      definition.route[id] as never,
      runtime,
      memoryCtx(who ? { 'x-user': who } : {}),
      input,
    ) as Promise<T>
  async function publish(extra: Record<string, unknown> = {}) {
    const draft = await call('bannersCreate', { content: { ...content, ...extra } })
    return call('bannersPublish', { id: draft.id, version: draft.version })
  }
  return { definition, call, publish, errors, host }
}

describe('bannersDefinition', () => {
  it('declares who may reach each route and which answers are private', () => {
    const { definition } = setup()
    expect(
      definition.routes.map((route) => [route.path, route.auth, route.operation ?? null]),
    ).toEqual([
      ['/banners/active', 'optional-user', null],
      ['/banners/dismiss', 'user', null],
      ['/banners/config', 'admin', 'banners.read'],
      ['/banners/list', 'admin', 'banners.read'],
      ['/banners/create', 'admin', 'banners.edit'],
      ['/banners/update', 'admin', 'banners.edit'],
      ['/banners/publish', 'admin', 'banners.publish'],
      ['/banners/withdraw', 'admin', 'banners.publish'],
      ['/banners/archive', 'admin', 'banners.publish'],
    ])
    expect(definition.routes.filter((route) => route.noStore).map((route) => route.path)).toEqual([
      '/banners/active',
      '/banners/dismiss',
      '/banners/config',
      '/banners/list',
    ])
  })

  it('hides a segment banner, and says so in the log, when the segment cannot be checked', async () => {
    const h = setup({
      segments: {
        getSegment: async () => ({ search: '' }),
        isInSegment: vi.fn(async () => {
          throw new Error('directory down')
        }),
      },
    })
    await h.publish({ audience: 'segment', segmentId: 'beta' })
    await h.publish({ title: 'Also for Beta', audience: 'segment', segmentId: 'beta' })
    await h.publish({ title: 'For all' })

    const answer = await h.call('bannersActive', { path: '/' }, 'ada')
    expect(answer.banners.map((banner: { title: string }) => banner.title)).toEqual(['For all'])
    // Asked once for the two banners that share the segment.
    expect(h.errors).toHaveBeenCalledTimes(1)
  })

  it('treats a dismissal another request recorded first as done', async () => {
    const memory = memoryHost({ users: { boss, ada } })
    let racing = false
    const host: HostAdapter<MemoryCtx> = {
      ...memory,
      store: <R>(ctx: MemoryCtx, model: string) => {
        const store = memory.store<R>(ctx, model)
        if (model !== 'bannerDismissal') return store
        return {
          ...store,
          create: async (data) => {
            await store.create(data)
            if (racing) throw new Error('UNIQUE constraint failed')
            return data as R
          },
        }
      },
    }
    const h = setup({ host })
    const banner = await h.publish()
    racing = true
    await expect(h.call('bannersDismiss', { id: banner.id, revision: 1 }, 'ada')).resolves.toEqual({
      dismissed: true,
    })
  })

  it('skips a stored banner it can no longer read instead of failing the page', async () => {
    const h = setup()
    const banner = await h.publish()
    await h.host
      .store(memoryCtx({}), 'banner')
      .updateWhere([{ field: 'id', value: banner.id }], { published: '{"title":' })
    await h.publish({ title: 'Still here' })
    const answer = await h.call('bannersActive', {}, null)
    expect(answer.banners.map((item: { title: string }) => item.title)).toEqual(['Still here'])
  })
})
