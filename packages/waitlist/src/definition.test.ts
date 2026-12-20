import {
  type Filter,
  type HostAdapter,
  type HostUser,
  type KitRuntime,
  type RecordStore,
  executeRoute,
  roleAdminCheck,
} from '@admin-kit/core'
import { testCaptcha } from '@admin-kit/core/providers/captcha'
import { describe, expect, it } from 'vitest'
import { waitlistDefinition } from './definition'
import { waitlist } from './plugin'

// The definition must run on any host. This one keeps rows in memory and takes
// the signed-in user from the request's `x-user` header, with no Better Auth.
type Ctx = { request: Request }
type Row = Record<string, unknown>

const USERS: Record<string, HostUser> = {
  admin: { id: 'u-admin', email: 'admin@example.com', role: 'admin', emailVerified: true },
  member: { id: 'u-member', email: 'member@example.com', role: 'user', emailVerified: true },
}

function matches(row: Row, filter: Filter): boolean {
  const value = row[filter.field]
  switch (filter.operator ?? 'eq') {
    case 'eq':
      return value === filter.value
    case 'ne':
      return value !== filter.value
    case 'in':
      return (filter.value as unknown[]).includes(value)
    case 'contains':
      return String(value ?? '').includes(String(filter.value))
    default:
      throw new Error(`operator ${filter.operator} is not used by these tests`)
  }
}

function memoryHost(): HostAdapter<Ctx> {
  const tables = new Map<string, Row[]>()
  let nextId = 1
  const rows = (model: string) => {
    if (!tables.has(model)) tables.set(model, [])
    return tables.get(model)!
  }
  const where = (list: Row[], filters: Filter[] = []) =>
    list.filter((row) => filters.every((f) => matches(row, f)))
  const getUser = async (ctx: Ctx) => USERS[ctx.request.headers.get('x-user') ?? ''] ?? null
  return {
    id: 'memory',
    getUser,
    store<R>(_ctx: Ctx, model: string): RecordStore<R> {
      const list = rows(model)
      return {
        create: async (data) => {
          const row = { id: String(nextId++), ...data }
          list.push(row)
          return row as R
        },
        findOne: async (filters) => (where(list, filters)[0] as R) ?? null,
        findMany: async (query) => {
          const found = where(list, query.where)
          const sort = query.sortBy
          if (sort) {
            const sign = sort.direction === 'desc' ? -1 : 1
            found.sort((x, y) => (x[sort.field]! > y[sort.field]! ? sign : -sign))
          }
          const offset = query.offset ?? 0
          return found.slice(offset, offset + (query.limit ?? found.length)) as R[]
        },
        count: async (filters) => where(list, filters).length,
        updateWhere: async (filters, patch) => {
          const found = where(list, filters)
          for (const row of found) Object.assign(row, patch)
          return found.length
        },
        deleteWhere: async (filters) => {
          const found = new Set(where(list, filters))
          const kept = list.filter((row) => !found.has(row))
          list.splice(0, list.length, ...kept)
          return found.size
        },
      }
    },
    secret: () => 'test-secret-test-secret-test-secret-123',
    request: (ctx) => ctx.request,
    logger: () => ({ error() {}, warn() {} }),
  }
}

function setup() {
  const host = memoryHost()
  const statusTokens: Record<string, string> = {}
  const definition = waitlistDefinition({
    host,
    hooks: { onJoin: ({ entry, statusToken }) => void (statusTokens[entry.email] = statusToken) },
  })
  const captcha = testCaptcha(true)
  const runtime: KitRuntime<Ctx> = {
    identity: host,
    admin: roleAdminCheck(),
    request: (ctx) => ctx.request,
    logger: host.logger,
    captcha,
  }
  const call = (id: keyof typeof definition.route, input: unknown, headers = {}) =>
    executeRoute(
      definition.route[id] as never,
      runtime,
      { request: new Request('http://localhost/', { headers }) },
      input,
    )
  return { definition, call, captcha, statusTokens }
}

describe('waitlistDefinition without Better Auth', () => {
  it('describes its model and the same twelve routes the plugin mounts', () => {
    const { definition } = setup()
    expect(definition.models.map((m) => m.key)).toEqual(['waitlistEntry'])
    expect(definition.routes.map((r) => `${r.method} ${r.path} ${r.auth}`)).toMatchSnapshot()
    const endpoints = Object.entries(waitlist().endpoints).map(
      ([id, e]) => `${id} ${String(e.options.method)} ${e.path}`,
    )
    expect(endpoints).toEqual(definition.routes.map((r) => `${r.id} ${r.method} ${r.path}`))
  })

  it('joins behind the captcha, then an admin approves the entry', async () => {
    const { call, captcha } = setup()
    await expect(call('waitlistJoin', { email: 'ada@example.com' })).rejects.toMatchObject({
      code: 'CAPTCHA_REQUIRED',
    })
    await expect(
      call('waitlistJoin', { email: 'ada@example.com' }, { 'x-captcha-response': 'tok' }),
    ).resolves.toEqual({ ok: true })
    expect(captcha.tokens).toEqual(['tok'])
    await call('waitlistJoin', { email: 'bob@example.com' }, { 'x-captcha-response': 'tok2' })

    const listed = (await call('waitlistList', {}, { 'x-user': 'admin' })) as {
      entries: { id: string; email: string; status: string; position: number }[]
    }
    expect(listed.entries).toMatchObject([
      { email: 'ada@example.com', status: 'pending', position: 1 },
      { email: 'bob@example.com', status: 'pending', position: 2 },
    ])

    const approved = (await call(
      'waitlistApprove',
      { id: listed.entries[0]!.id },
      { 'x-user': 'admin' },
    )) as { entry: { status: string } }
    expect(approved.entry.status).toBe('approved')
  })

  it('refuses admin routes to a signed-out caller and to a non-admin', async () => {
    const { call } = setup()
    await expect(call('waitlistStats', {})).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(call('waitlistStats', {}, { 'x-user': 'member' })).rejects.toMatchObject({
      code: 'NOT_AN_ADMIN',
    })
  })

  it('answers status to the token holder and the signed-in user, and refuses anyone else', async () => {
    const { call, statusTokens } = setup()
    await expect(call('waitlistStatus', {})).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
    await expect(call('waitlistStatus', { token: 'forged' })).rejects.toMatchObject({
      code: 'INVALID_STATUS_TOKEN',
    })
    await call('waitlistJoin', { email: 'member@example.com' }, { 'x-captcha-response': 't' })
    await expect(
      call('waitlistStatus', { token: statusTokens['member@example.com'] }),
    ).resolves.toMatchObject({ email: 'member@example.com', status: 'pending', position: 1 })
    await expect(call('waitlistStatus', {}, { 'x-user': 'member' })).resolves.toMatchObject({
      email: 'member@example.com',
      status: 'pending',
    })
  })
})
