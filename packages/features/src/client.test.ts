import { createHttpClient } from '@admin-kit/core/client'
import { describe, expect, it, vi } from 'vitest'
import { createFeaturesApi, featuresClient } from './client'

function api(body: unknown = {}) {
  const fetch = vi.fn(async (_url: string, _init?: RequestInit) => Response.json(body))
  return { fetch, features: createFeaturesApi(createHttpClient({ fetch })) }
}

describe('createFeaturesApi', () => {
  it('reads the flag map with a GET on /features/me', async () => {
    const { fetch, features } = api({ flags: { a: true }, version: 1 })
    const result = await features.me()

    expect(result.data).toEqual({ flags: { a: true }, version: 1 })
    expect(fetch.mock.calls[0]![0]).toBe('/api/auth/features/me')
    expect(fetch.mock.calls[0]![1]).toMatchObject({ method: 'GET' })
  })

  it('posts opt-in, set-state, grant and revoke as JSON', async () => {
    const { fetch, features } = api()
    await features.optIn('a', true)
    await features.setState({ key: 'a', mode: 'targeted', optInAllowed: true })
    await features.grant({ key: 'a', email: 'ada@example.com' })
    await features.revoke('a', 'u1')

    const calls = fetch.mock.calls.map(([url, init]) => [url, JSON.parse(String(init?.body))])
    expect(calls).toEqual([
      ['/api/auth/features/opt-in', { key: 'a', enabled: true }],
      ['/api/auth/features/set-state', { key: 'a', mode: 'targeted', optInAllowed: true }],
      ['/api/auth/features/grant', { key: 'a', email: 'ada@example.com' }],
      ['/api/auth/features/revoke', { key: 'a', userId: 'u1' }],
    ])
  })

  it('passes the key and paging of grants as a query string', async () => {
    const { fetch, features } = api()
    await features.grants('a', { limit: 10 })
    expect(fetch.mock.calls[0]![0]).toBe('/api/auth/features/grants?key=a&limit=10')
  })

  it('searches people with a GET', async () => {
    const { fetch, features } = api({ people: [] })
    await features.people('ada b')
    expect(fetch.mock.calls[0]![0]).toBe('/api/auth/features/people?q=ada+b')
    expect(fetch.mock.calls[0]![1]).toMatchObject({ method: 'GET' })
  })

  it('reports an HTTP error as a value, not a throw', async () => {
    const fetch = vi.fn(async () =>
      Response.json({ code: 'NOT_AN_ADMIN', message: 'Admin access is required' }, { status: 403 }),
    )
    const result = await createFeaturesApi(createHttpClient({ fetch })).config()
    expect(result.error).toEqual({
      status: 403,
      code: 'NOT_AN_ADMIN',
      message: 'Admin access is required',
    })
  })
})

describe('featuresClient', () => {
  it('declares the GET endpoints so Better Auth does not POST them', () => {
    const plugin = featuresClient()
    expect(plugin.id).toBe('features')
    expect(plugin.pathMethods['/features/me']).toBe('GET')
    expect(Object.keys(plugin.pathMethods)).toHaveLength(7)
  })
})
