import { createHttpClient } from '@admin-kit/core/client'
import {
  createDrizzleStore,
  defineDrizzleSqliteTables,
  sqliteMigrationSql,
} from '@admin-kit/core/adapters/drizzle'
import { createHonoAdapter, honoHost, type HonoKitCtx } from '@admin-kit/core/adapters/hono'
import { tokenIdentity } from '@admin-kit/core/adapters/token'
import { createWaitlistApi } from '@admin-kit/waitlist/client'
import { buildModels, waitlistDefinition } from '@admin-kit/waitlist/definition'
import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { describe, expect, it, vi } from 'vitest'

// A machine calls the admin API with a bearer token and no browser session.
const OPS = 'ops-token-0123456789abcdef0123456789'
const READER = 'read-token-0123456789abcdef012345678'

async function setup() {
  const client = createClient({ url: ':memory:' })
  const models = buildModels({})
  for (const statement of sqliteMigrationSql(models)) await client.execute(statement)
  const onApprove = vi.fn()
  const host = honoHost({
    store: createDrizzleStore({ db: drizzle(client), tables: defineDrizzleSqliteTables(models) }),
    identity: tokenIdentity<HonoKitCtx>({
      tokens: [
        { name: 'ops-agent', token: OPS },
        { name: 'reporter', token: READER, readOnly: true },
      ],
      request: (ctx) => ctx.request,
    }),
    secret: 'a-test-secret-that-is-at-least-32-chars',
    logger: { error: vi.fn(), warn: vi.fn() },
  })
  const app = createHonoAdapter({
    host,
    addons: [waitlistDefinition({ host, hooks: { onApprove } })],
  })

  /** The kit's browser client, sending `token` as the CLI does. */
  const as = (token?: string) =>
    createWaitlistApi(
      createHttpClient({
        baseURL: 'http://kit.test',
        basePath: '/api/admin-kit',
        fetch: (url, init) =>
          app.request(url, {
            ...init,
            headers: {
              ...(init?.headers as Record<string, string>),
              ...(token ? { authorization: `Bearer ${token}` } : {}),
            },
          }),
      }),
    )

  return { as, onApprove }
}

describe('tokenIdentity on Hono + Drizzle', () => {
  it('lets a named token list and approve, and a read-only token only list', async () => {
    const { as, onApprove } = await setup()
    expect((await as().join({ email: 'ada@example.com' })).error).toBeNull()

    expect((await as().list()).error).toMatchObject({ status: 401 })
    expect((await as('x'.repeat(40)).list()).error).toMatchObject({ status: 401 })

    const reader = await as(READER).list()
    expect(reader.data!.entries.map((entry) => entry.email)).toEqual(['ada@example.com'])
    const id = reader.data!.entries[0]!.id
    expect((await as(READER).approve(id)).error).toMatchObject({ status: 401 })
    expect(onApprove).not.toHaveBeenCalled()

    expect((await as(OPS).list()).data!.entries[0]).toMatchObject({ status: 'pending' })
    expect((await as(OPS).approve(id)).data).toMatchObject({ entry: { status: 'approved' } })
    expect(onApprove).toHaveBeenCalledTimes(1)
  })
})
