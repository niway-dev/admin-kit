import { describe, expect, it, vi } from 'vitest'
import * as z from 'zod'
import { KitError, roleAdminCheck, type Filter } from '../host'
import { trustedHeaderClientIp } from '../identity'
import type { AddonDefinition, KitRuntime, ModelDefinition } from '../ports'
import {
  type ConvexKitCtx,
  convexHost,
  convexIdentity,
  convexSchemaPort,
  createConvexBridgeStore,
  createConvexHttpHandler,
  createConvexInternalStore,
  createConvexStore,
  defineConvexTables,
  mountConvexHttpRoutes,
} from './convex'
import {
  assertConvexValue,
  fakeConvexDb,
  fakeDefineTable,
  type FakeTable,
  fakeValidators,
} from './convex.fake'
import { memoryRateLimit } from '../providers/rate-limit'
import { testCaptcha } from '../providers/captcha'

const builders = { defineTable: fakeDefineTable, v: fakeValidators }

const created = new Date('2026-01-01T00:00:00Z')
const models: ModelDefinition[] = [
  {
    key: 'entry',
    defaultName: 'entry',
    fields: {
      email: { type: 'string', required: true, unique: true },
      status: { type: ['pending', 'approved'], required: true, defaultValue: 'pending' },
      position: { type: 'number', required: true, index: true },
      active: { type: 'boolean', required: false },
      note: { type: 'string', required: false },
      userId: {
        type: 'string',
        required: false,
        references: { model: 'user', field: 'id', onDelete: 'set null' },
      },
      createdAt: { type: 'date', required: true, index: true, defaultValue: () => created },
      decidedAt: { type: 'date', required: false },
    },
    indexes: [{ fields: ['status', 'position'] }, { fields: ['position'] }],
  },
  {
    key: 'grant',
    defaultName: 'grant',
    fields: {
      userId: { type: 'string', required: false },
      key: { type: 'string', required: true },
    },
    indexes: [{ fields: ['userId', 'key'], unique: true }],
  },
]

const overrides = { entry: { modelName: 'kit_entry', fields: { email: 'address' } } }

type Entry = {
  id: string
  email: string
  status: string
  position: number
  active: boolean | null
  note: string | null
  userId: string | null
  createdAt: Date
  decidedAt: Date | null
}

const schemaOf = (renames = {}) =>
  defineConvexTables(models, builders, renames) as Record<string, FakeTable>

/** The store over the database, or through the bridge and the internal functions. */
function stores(renames: typeof overrides | undefined) {
  const fake = fakeConvexDb(schemaOf(renames))
  let id = 0
  const generateId = () => `id-${String(++id).padStart(2, '0')}`
  const options = { models, generateId, ...(renames ? { overrides: renames } : {}) }
  const internal = createConvexInternalStore(options)
  const bridge = createConvexBridgeStore<{ db: typeof fake.db }, 'read', 'write'>({
    refs: { query: 'read', mutation: 'write' },
    runQuery: async (ctx, ref, args) => {
      expect(ref).toBe('read')
      assertConvexValue(args)
      const result = await internal.query(ctx, args)
      assertConvexValue(result)
      return result
    },
    runMutation: async (ctx, ref, args) => {
      expect(ref).toBe('write')
      assertConvexValue(args)
      const result = await internal.mutation(ctx, args)
      assertConvexValue(result)
      return result
    },
  })
  return { fake, internal, bridge, direct: createConvexStore({ ...options, db: fake.db }) }
}

describe('defineConvexTables', () => {
  it('emits the fields with their validators and one index per lookup', () => {
    const tables = schemaOf()
    expect(Object.keys(tables)).toEqual(['entry', 'grant'])
    const { fields, indexes } = tables.entry!
    expect(fields.id).toEqual({ kind: 'string' })
    expect(fields.createdAt).toEqual({ kind: 'number' })
    expect(fields.status).toEqual({
      kind: 'union',
      members: [
        { kind: 'literal', value: 'pending' },
        { kind: 'literal', value: 'approved' },
      ],
    })
    expect(fields.decidedAt).toEqual({
      kind: 'union',
      optional: true,
      members: [{ kind: 'null' }, { kind: 'number' }],
    })
    // The compound `position` entry repeats the field's own index, so it is emitted once.
    expect(indexes).toEqual({
      by_kit_id: ['id'],
      by_email: ['email'],
      by_position: ['position'],
      by_userId: ['userId'],
      by_createdAt: ['createdAt'],
      by_status_position: ['status', 'position'],
    })
  })

  it('honours renames, in the table and the indexes', () => {
    const tables = schemaOf(overrides)
    expect(Object.keys(tables)).toEqual(['kit_entry', 'grant'])
    expect(tables.kit_entry!.fields.address).toEqual({ kind: 'string' })
    expect(tables.kit_entry!.fields.email).toBeUndefined()
    expect(tables.kit_entry!.indexes.by_address).toEqual(['address'])
    expect(convexSchemaPort(builders).emit(models, overrides)).toHaveProperty('kit_entry')
  })

  it("never takes the name of one of Convex's own indexes", () => {
    const tables = defineConvexTables(
      [
        {
          key: 'odd',
          defaultName: 'odd',
          fields: { seen: { type: 'number', required: true, index: true } },
        },
      ],
      builders,
      { odd: { fields: { seen: 'creation_time' } } },
    ) as Record<string, FakeTable>
    expect(tables.odd!.indexes).toEqual({
      by_kit_id: ['id'],
      by_creation_time_2: ['creation_time'],
    })
  })

  it('keeps index names unique and within 64 characters', () => {
    const long = 'x'.repeat(70)
    const tables = defineConvexTables(
      [
        {
          key: 'odd',
          defaultName: 'odd',
          fields: {
            a_b: { type: 'string', required: true, index: true },
            a: { type: 'string', required: true },
            b: { type: 'string', required: true },
            [long]: { type: 'string', required: true, index: true },
          },
          indexes: [{ fields: ['a', 'b'] }],
        },
      ],
      builders,
    ) as Record<string, FakeTable>
    const names = Object.keys(tables.odd!.indexes)
    expect(names).toContain('by_a_b')
    expect(names).toContain('by_a_b_2')
    expect(names.every((name) => name.length <= 64)).toBe(true)
  })
})

describe.each([
  ['direct', undefined],
  ['direct, renamed', overrides],
  ['bridge', undefined],
  ['bridge, renamed', overrides],
] as const)('Convex store (%s)', (kind, renames) => {
  async function setup() {
    const all = stores(renames)
    const port = kind.startsWith('direct') ? all.direct : all.bridge
    const ctx = { db: all.fake.db }
    const entries = port.store<Entry>(ctx, 'entry')
    for (const [email, position, note] of [
      ['ada@example.com', 2, 'VIP'],
      ['bob@example.com', 1, null],
      ['cyd_%@example.com', 3, 'late'],
    ] as const) {
      await entries.create({ email, position, note })
    }
    const emails = async (where: Filter[]) =>
      (await entries.findMany({ where })).map((row) => row.email.split('@')[0])
    return { ...all, entries, emails, grants: port.store(ctx, 'grant') }
  }

  it('fills defaults and nulls, round-trips dates and hides Convex fields', async () => {
    const { entries } = await setup()
    const row = await entries.findOne([{ field: 'email', value: 'ada@example.com' }])
    expect(row).toEqual({
      id: 'id-01',
      email: 'ada@example.com',
      status: 'pending',
      position: 2,
      active: null,
      note: 'VIP',
      userId: null,
      createdAt: created,
      decidedAt: null,
    })
    expect(await entries.findOne([{ field: 'id', value: 'nope' }])).toBeNull()
  })

  it('applies every operator with SQL null rules', async () => {
    const { emails } = await setup()
    expect(await emails([{ field: 'note', value: null }])).toEqual(['bob'])
    expect(await emails([{ field: 'note', operator: 'ne', value: null }])).toEqual(['ada', 'cyd_%'])
    expect(await emails([{ field: 'note', operator: 'ne', value: 'VIP' }])).toEqual(['cyd_%'])
    expect(await emails([{ field: 'note', operator: 'in', value: ['VIP', 'late'] }])).toEqual([
      'ada',
      'cyd_%',
    ])
    expect(await emails([{ field: 'note', operator: 'in', value: [] }])).toEqual([])
    expect(await emails([{ field: 'note', operator: 'contains', value: 'vip' }])).toEqual(['ada'])
    expect(await emails([{ field: 'email', operator: 'contains', value: '_%' }])).toEqual(['cyd_%'])
    expect(await emails([{ field: 'position', operator: 'lt', value: 2 }])).toEqual(['bob'])
    expect(await emails([{ field: 'position', operator: 'lte', value: 2 }])).toEqual(['ada', 'bob'])
    expect(await emails([{ field: 'position', operator: 'gt', value: 2 }])).toEqual(['cyd_%'])
    expect(await emails([{ field: 'position', operator: 'gte', value: 2 }])).toEqual([
      'ada',
      'cyd_%',
    ])
    expect(await emails([{ field: 'createdAt', value: created }])).toHaveLength(3)
    expect(await emails([{ field: 'createdAt', operator: 'gt', value: created }])).toEqual([])
    expect(await emails([{ field: 'decidedAt', operator: 'lt', value: new Date() }])).toEqual([])
  })

  it('sorts, pages and counts', async () => {
    const { entries } = await setup()
    const positions = async (query: Parameters<typeof entries.findMany>[0]) =>
      (await entries.findMany(query)).map((row) => row.position)
    expect(await positions({ sortBy: { field: 'position', direction: 'asc' } })).toEqual([1, 2, 3])
    expect(
      await positions({ sortBy: { field: 'position', direction: 'desc' }, limit: 1, offset: 1 }),
    ).toEqual([2])
    // Nulls first ascending and last descending.
    expect(await positions({ sortBy: { field: 'note', direction: 'asc' } })).toEqual([1, 2, 3])
    expect(await positions({ sortBy: { field: 'note', direction: 'desc' } })).toEqual([3, 2, 1])
    expect(await positions({ offset: 2 })).toEqual([3])
    expect(await entries.count()).toBe(3)
    expect(await entries.count([{ field: 'status', value: 'pending' }])).toBe(3)
  })

  it('compare-and-sets, and reports exactly the rows it changed', async () => {
    const { entries } = await setup()
    const claim = () =>
      entries.updateWhere(
        [
          { field: 'id', value: 'id-01' },
          { field: 'status', value: 'pending' },
        ],
        { status: 'approved', decidedAt: created, note: undefined },
      )
    expect([await claim(), await claim()]).toEqual([1, 0])
    expect(await entries.findOne([{ field: 'id', value: 'id-01' }])).toMatchObject({
      status: 'approved',
      decidedAt: created,
      note: 'VIP',
    })
    expect(await entries.updateWhere([], { active: true })).toBe(3)
    expect(await entries.updateWhere([], { active: undefined })).toBe(3)
    expect(await entries.deleteWhere([{ field: 'status', value: 'pending' }])).toBe(2)
    expect(await entries.count()).toBe(1)
  })

  it('refuses a duplicate of a unique field or compound index', async () => {
    const { entries, grants } = await setup()
    await expect(entries.create({ email: 'ada@example.com', position: 9 })).rejects.toThrow(
      /unique constraint/,
    )
    await expect(
      entries.updateWhere([{ field: 'id', value: 'id-02' }], { email: 'ada@example.com' }),
    ).rejects.toThrow(/unique constraint/)
    await grants.create({ userId: 'u1', key: 'beta' })
    await grants.create({ userId: 'u1', key: 'other' })
    await expect(grants.create({ userId: 'u1', key: 'beta' })).rejects.toThrow(/unique constraint/)
    // As in SQL, a null never collides.
    await grants.create({ userId: null, key: 'beta' })
    await grants.create({ userId: null, key: 'beta' })
    expect(await grants.count()).toBe(4)
  })

  it('refuses unknown fields, operators and models', async () => {
    const { entries, direct, bridge, fake } = await setup()
    await expect(entries.findOne([{ field: 'nope', value: 1 }])).rejects.toThrow(/no field "nope"/)
    await expect(entries.create({ nope: 1 })).rejects.toThrow(/no field "nope"/)
    await expect(entries.updateWhere([], { nope: 1 })).rejects.toThrow(/no field "nope"/)
    await expect(
      entries.deleteWhere([{ field: 'id', operator: 'like' as never, value: 'x' }]),
    ).rejects.toThrow(/unsupported filter operator/)
    expect(await entries.count()).toBe(3)
    expect(() => direct.store({ db: fake.db }, 'user')).toThrow(/no Convex table/)
    await expect(bridge.store({ db: fake.db }, 'user').count()).rejects.toThrow(/no Convex table/)
  })
})

describe('Convex store internals', () => {
  it('narrows by the index the eq filters cover best', async () => {
    const { fake, direct } = stores(undefined)
    const entries = direct.store({}, 'entry')
    await entries.count([
      { field: 'position', value: 1 },
      { field: 'status', value: 'pending' },
    ])
    await entries.count([{ field: 'id', value: 'x' }])
    await entries.count([{ field: 'userId', value: null }])
    await entries.count([{ field: 'position', operator: 'gt', value: 1 }])
    expect(fake.used).toEqual(['entry.by_status_position', 'entry.by_kit_id'])
  })

  it('keeps reads out of the mutation handler and writes out of the query handler', async () => {
    const { internal, fake } = stores(undefined)
    const ctx = { db: fake.db }
    await expect(internal.query(ctx, { op: 'create' as never, model: 'entry' })).rejects.toThrow(
      /unsupported read/,
    )
    await expect(
      internal.mutation(ctx, { op: 'findMany' as never, model: 'entry' }),
    ).rejects.toThrow(/unsupported write/)
    // A write without filters is refused, not read as "every row".
    await expect(internal.mutation(ctx, { op: 'deleteWhere', model: 'entry' })).rejects.toThrow(
      /list of filters/,
    )
  })

  it('cannot write through a query context', async () => {
    const { fake } = stores(undefined)
    const reader = { query: fake.db.query }
    const store = createConvexStore({ models, db: reader }).store({}, 'grant')
    await expect(store.create({ key: 'beta' })).rejects.toThrow(/cannot write/)
  })

  it('calls ctx.runQuery and ctx.runMutation by default', async () => {
    const ctx = { runQuery: vi.fn(async () => 2), runMutation: vi.fn(async () => 1) }
    const store = createConvexBridgeStore<typeof ctx>({
      refs: { query: 'q', mutation: 'm' },
    }).store(ctx, 'entry')
    expect(await store.count()).toBe(2)
    expect(await store.deleteWhere([{ field: 'createdAt', value: created }])).toBe(1)
    expect(ctx.runQuery).toHaveBeenCalledWith('q', { op: 'count', model: 'entry', where: [] })
    expect(ctx.runMutation).toHaveBeenCalledWith('m', {
      op: 'deleteWhere',
      model: 'entry',
      where: [{ field: 'createdAt', value: { __adminKitDate: created.getTime() } }],
    })
  })
})

describe('top rows of an indexed sort', () => {
  async function seeded(positions: number[]) {
    const { fake, direct } = stores(undefined)
    const entries = direct.store<Entry>({}, 'entry')
    for (const [i, position] of positions.entries()) {
      await entries.create({ email: `p${i}@example.com`, position })
    }
    fake.reads.length = 0
    return { fake, entries }
  }
  const desc = { field: 'position', direction: 'desc' } as const

  it('reads them from the index without collecting the table', async () => {
    const { fake, entries } = await seeded([2, 5, 1])
    expect(await entries.findMany({ sortBy: desc, limit: 1 })).toMatchObject([{ position: 5 }])
    expect(
      await entries.findMany({ sortBy: { field: 'position', direction: 'asc' }, limit: 2 }),
    ).toMatchObject([{ position: 1 }, { position: 2 }])
    expect(fake.reads).toEqual(['entry.take(2)', 'entry.take(3)'])
  })

  it('breaks a tie across the cut by id, as the pages after it do', async () => {
    const { entries } = await seeded([7, 7, 7])
    const page = async (offset: number) =>
      (await entries.findMany({ sortBy: desc, limit: 1, offset }))[0]!.id
    expect([await page(0), await page(1), await page(2)]).toEqual(['id-01', 'id-02', 'id-03'])
  })

  it('collects for a filter, an offset or a nullable field', async () => {
    const { fake, entries } = await seeded([1, 2])
    await entries.findMany({ sortBy: desc, limit: 1, offset: 1 })
    await entries.findMany({
      sortBy: desc,
      limit: 1,
      where: [{ field: 'position', operator: 'gt', value: 0 }],
    })
    await entries.findMany({ sortBy: { field: 'userId', direction: 'desc' }, limit: 1 })
    expect(fake.reads).toEqual(['entry.collect', 'entry.collect', 'entry.collect'])
  })

  it('collects on a db without order and take', async () => {
    const { fake } = await seeded([1, 2])
    const collecting = (table: string) => {
      const { collect } = fake.db.query(table)
      return { collect }
    }
    const bare = {
      query: (table: string) => ({
        ...collecting(table),
        withIndex: () => collecting(table),
      }),
    }
    const store = createConvexStore({ models, db: bare }).store<Entry>({}, 'entry')
    expect(await store.findMany({ sortBy: desc, limit: 1 })).toMatchObject([{ position: 2 }])
    expect(fake.reads).toEqual(['entry.collect'])
  })
})

describe('the bridge date wrapper', () => {
  it('leaves a field named like it alone', async () => {
    const odd: ModelDefinition[] = [
      {
        key: 'odd',
        defaultName: 'odd',
        fields: {
          kitDate: { type: 'string', required: false },
          at: { type: 'date', required: false },
        },
      },
    ]
    const fake = fakeConvexDb(defineConvexTables(odd, builders) as Record<string, FakeTable>)
    const internal = createConvexInternalStore({ models: odd })
    const store = createConvexBridgeStore<object>({
      refs: { query: 'read', mutation: 'write' },
      runQuery: (_ctx, _ref, args) => internal.query(fake, args),
      runMutation: (_ctx, _ref, args) => internal.mutation(fake, args),
    }).store<Record<string, unknown>>({}, 'odd')
    expect(await store.create({ kitDate: 'hello', at: created })).toMatchObject({
      kitDate: 'hello',
      at: created,
    })
    const where: Filter[] = [{ field: 'kitDate', value: 'hello' }]
    expect(await store.updateWhere(where, { kitDate: 'bye' })).toBe(1)
    expect(await store.findOne([])).toMatchObject({ kitDate: 'bye' })
  })
})

describe.each(['direct', 'bridge'] as const)('Convex store with an extra column (%s)', (kind) => {
  const extraFields = { entry: 'extra' }
  const seen = new Date('2026-03-01T00:00:00Z')
  const later = new Date('2026-04-01T00:00:00Z')
  // `email` is stored as `address`, and `address` is also an undeclared field.
  const renames = overrides

  async function setup() {
    const schema = defineConvexTables(models, builders, renames, { extraFields }) as Record<
      string,
      FakeTable
    >
    const fake = fakeConvexDb(schema)
    let id = 0
    const options = { models, overrides: renames, extraFields, generateId: () => `id-${++id}` }
    const internal = createConvexInternalStore(options)
    const port =
      kind === 'direct'
        ? createConvexStore({ ...options, db: fake.db })
        : createConvexBridgeStore<{ db: typeof fake.db }, 'read', 'write'>({
            refs: { query: 'read', mutation: 'write' },
            runQuery: async (ctx, _ref, args) => {
              assertConvexValue(args)
              const result = await internal.query(ctx, args)
              assertConvexValue(result)
              return result
            },
            runMutation: async (ctx, _ref, args) => {
              assertConvexValue(args)
              const result = await internal.mutation(ctx, args)
              assertConvexValue(result)
              return result
            },
          })
    const entries = port.store<Entry & Record<string, unknown>>({ db: fake.db }, 'entry')
    await entries.create({
      email: 'ada@example.com',
      position: 1,
      company: 'Analytical Engines',
      seats: 5,
      seenAt: seen,
      address: 'London',
    })
    await entries.create({ email: 'bob@example.com', position: 2, company: 'Bobco', seats: 2 })
    await entries.create({ email: 'cyd@example.com', position: 3, seats: undefined })
    const emails = async (where: Filter[]) =>
      (await entries.findMany({ where })).map((row) => row.email.split('@')[0])
    return { fake, entries, emails }
  }

  it('stores undeclared fields in the column and spreads them back onto the row', async () => {
    const { fake, entries } = await setup()
    const [ada, , cyd] = fake.documents('kit_entry')
    expect(ada.extra).toEqual({
      company: 'Analytical Engines',
      seats: 5,
      seenAt: { __adminKitDate: seen.getTime() },
      address: 'London',
    })
    expect(ada.address).toBe('ada@example.com')
    expect(cyd).not.toHaveProperty('extra')
    expect(await entries.findOne([{ field: 'email', value: 'ada@example.com' }])).toMatchObject({
      email: 'ada@example.com',
      address: 'London',
      company: 'Analytical Engines',
      seats: 5,
      seenAt: seen,
      createdAt: created,
    })
    const bare = await entries.findOne([{ field: 'email', value: 'cyd@example.com' }])
    expect(bare).not.toHaveProperty('company')
    expect(bare).not.toHaveProperty('extra')
  })

  it('filters on them with the same null and date rules as on a column', async () => {
    const { emails, fake } = await setup()
    expect(await emails([{ field: 'company', value: 'Bobco' }])).toEqual(['bob'])
    expect(await emails([{ field: 'company', operator: 'ne', value: 'Bobco' }])).toEqual(['ada'])
    expect(await emails([{ field: 'company', value: null }])).toEqual(['cyd'])
    expect(await emails([{ field: 'company', operator: 'in', value: ['Bobco'] }])).toEqual(['bob'])
    expect(await emails([{ field: 'company', operator: 'contains', value: 'engines' }])).toEqual([
      'ada',
    ])
    expect(await emails([{ field: 'seats', operator: 'gt', value: 2 }])).toEqual(['ada'])
    expect(await emails([{ field: 'seats', operator: 'lte', value: 2 }])).toEqual(['bob'])
    expect(await emails([{ field: 'seenAt', value: seen }])).toEqual(['ada'])
    expect(await emails([{ field: 'seenAt', operator: 'lt', value: later }])).toEqual(['ada'])
    expect(await emails([{ field: 'constructor', value: null }])).toHaveLength(3)
    // The undeclared `address` never uses the index of the column of that name.
    fake.used.length = 0
    expect(await emails([{ field: 'address', value: 'London' }])).toEqual(['ada'])
    expect(fake.used).toEqual([])
  })

  it('sorts by them, nulls first, without reading an index', async () => {
    const { entries } = await setup()
    const positions = async (query: Parameters<typeof entries.findMany>[0]) =>
      (await entries.findMany(query)).map((row) => row.position)
    expect(await positions({ sortBy: { field: 'seats', direction: 'asc' } })).toEqual([3, 2, 1])
    expect(await positions({ sortBy: { field: 'seats', direction: 'desc' }, limit: 1 })).toEqual([
      1,
    ])
    expect(await positions({ sortBy: { field: 'seenAt', direction: 'desc' }, limit: 1 })).toEqual([
      1,
    ])
    expect(
      await positions({ sortBy: { field: 'company', direction: 'asc' }, limit: 1, offset: 1 }),
    ).toEqual([1])
  })

  it('merges a patch into the column, and clears with null', async () => {
    const { fake, entries } = await setup()
    const ada: Filter[] = [{ field: 'email', value: 'ada@example.com' }]
    expect(await entries.updateWhere(ada, { seats: 8, seenAt: later, company: undefined })).toBe(1)
    expect(await entries.findOne(ada)).toMatchObject({
      company: 'Analytical Engines',
      seats: 8,
      seenAt: later,
      address: 'London',
    })
    // A base and an extra field in one compare-and-set, filtered on an extra one.
    const claim = () =>
      entries.updateWhere([...ada, { field: 'seats', value: 8 }], { seats: null, note: 'VIP' })
    expect([await claim(), await claim()]).toEqual([1, 0])
    expect(await entries.findOne(ada)).toMatchObject({
      seats: null,
      note: 'VIP',
      address: 'London',
    })
    // A base field alone leaves the column as it was.
    const before = structuredClone(fake.documents('kit_entry')[0].extra)
    await entries.updateWhere(ada, { note: 'late' })
    expect(fake.documents('kit_entry')[0].extra).toEqual(before)
    // Each row keeps its own values.
    expect(await entries.updateWhere([], { plan: 'pro' })).toBe(3)
    expect((await entries.findMany({})).map((row) => [row.company, row.plan])).toEqual([
      ['Analytical Engines', 'pro'],
      ['Bobco', 'pro'],
      [undefined, 'pro'],
    ])
    expect(await entries.deleteWhere([{ field: 'company', value: 'Bobco' }])).toBe(1)
    expect(await entries.count()).toBe(2)
  })
})

describe('the extra column', () => {
  it('is emitted only for the models that ask for it', () => {
    const tables = defineConvexTables(models, builders, undefined, {
      extraFields: { entry: 'extra' },
    }) as Record<string, FakeTable>
    expect(tables.entry!.fields.extra).toMatchObject({ kind: 'record', optional: true })
    expect(tables.grant!.fields.extra).toBeUndefined()
    expect(schemaOf().entry!.fields.extra).toBeUndefined()
  })

  it('never lets a stored value shadow a field of the model', async () => {
    const extraFields = { entry: 'extra' }
    const fake = fakeConvexDb(
      defineConvexTables(models, builders, undefined, { extraFields }) as Record<string, FakeTable>,
    )
    const store = createConvexStore({ models, extraFields, db: fake.db }).store<Entry>({}, 'entry')
    await fake.db.insert('entry', {
      id: 'real',
      email: 'ada@example.com',
      status: 'pending',
      position: 1,
      createdAt: created.getTime(),
      extra: { id: 'fake', status: 'approved', note: 'forged' },
    })
    expect(await store.findOne([])).toMatchObject({ id: 'real', status: 'pending', note: null })
    expect(await store.count([{ field: 'status', value: 'approved' }])).toBe(0)
  })

  it('refuses a name the model uses, and validators that cannot express it', () => {
    for (const extra of ['id', 'email', 'note']) {
      expect(() =>
        defineConvexTables(models, builders, undefined, { extraFields: { entry: extra } }),
      ).toThrow(/already has a column/)
    }
    // The store refuses it too, against the renamed column.
    expect(() =>
      createConvexInternalStore({ models, overrides, extraFields: { entry: 'address' } }),
    ).toThrow(/already has a column/)
    const { any: _any, record: _record, ...older } = fakeValidators
    expect(() =>
      defineConvexTables(models, { defineTable: fakeDefineTable, v: older }, undefined, {
        extraFields: { entry: 'extra' },
      }),
    ).toThrow(/needs v.record and v.any/)
    expect(defineConvexTables(models, { defineTable: fakeDefineTable, v: older })).toHaveProperty(
      'entry',
    )
  })
})

// --- Identity, host and HTTP --------------------------------------------------

type Ctx = ConvexKitCtx<{ tenant: string }>

const identity = convexIdentity<Ctx>({
  getUser: async (ctx) => {
    const role = ctx.request.headers.get('x-role')
    return role ? { id: 'u1', email: 'u1@example.com', role } : null
  },
  findUserById: async (_ctx, id) => ({ id, email: `${id}@example.com`, name: null }),
})
const logger = { error: vi.fn(), warn: vi.fn() }
const store = { id: 'none', store: () => ({}) as never }
const host = convexHost<Ctx>({ store, identity, secret: 's'.repeat(32), logger })
const runtime: KitRuntime<Ctx> = {
  identity: host,
  admin: roleAdminCheck(),
  request: host.request,
  logger: host.logger,
}

const handled = vi.fn(async () => {
  throw new KitError('CONFLICT', 'ENTRY_WRONG_STATUS', 'Entry is approved')
})
const addon: AddonDefinition<Ctx> = {
  id: 'demo',
  models: [],
  routes: [
    {
      id: 'echo',
      method: 'GET',
      path: '/demo/echo',
      auth: 'public',
      input: z.object({ q: z.string() }),
      handler: async ({ ctx, input }) => ({ ...(input as object), tenant: ctx.tenant }),
    },
    {
      id: 'conflict',
      method: 'POST',
      path: '/demo/conflict',
      auth: 'admin',
      input: z.object({}).strict(),
      handler: handled,
    },
    {
      id: 'private',
      method: 'GET',
      path: '/demo/private',
      auth: 'admin',
      noStore: true,
      handler: async ({ request }) => {
        if (request?.headers.has('x-crash')) throw new Error('boom')
        return { ok: true }
      },
    },
    {
      id: 'crash',
      method: 'POST',
      path: '/demo/crash',
      auth: 'public',
      handler: async () => {
        throw new Error('secret database detail')
      },
    },
    {
      id: 'guarded',
      method: 'POST',
      path: '/demo/guarded',
      auth: 'public',
      captcha: true,
      rateLimit: { key: 'demo', window: 60, max: 2 },
      handler: async () => undefined,
    },
  ],
}

const handle = createConvexHttpHandler({ addons: [addon], runtime })
const call = (
  path: string,
  init: RequestInit & { role?: string; type?: string } = {},
  target = handle,
) =>
  target(
    { tenant: 't1' },
    new Request(`https://x.convex.site${path}`, {
      ...init,
      headers: {
        ...(init.method === 'POST' ? { 'content-type': init.type ?? 'application/json' } : {}),
        ...(init.role ? { 'x-role': init.role } : {}),
        ...(init.headers as Record<string, string>),
      },
    }),
  )
const answer = async (response: Promise<Response>) => {
  const result = await response
  return { status: result.status, body: await result.json() }
}

describe('convexIdentity and convexHost', () => {
  it('passes the lookups through and reads the request from the context', async () => {
    const ctx: Ctx = { tenant: 't1', request: new Request('https://x.test') }
    expect(identity.id).toBe('convex')
    expect(host.id).toBe('convex:convex+none')
    expect(await host.findUserById!(ctx, 'u2')).toMatchObject({ email: 'u2@example.com' })
    expect(host.searchUsers).toBeUndefined()
    expect(host.request(ctx)).toBe(ctx.request)
    expect(host.secret(ctx)).toHaveLength(32)
    expect(() => convexHost({ store, identity, secret: 'short' }).secret(ctx)).toThrow(/32/)
  })
})

describe('createConvexHttpHandler', () => {
  it('matches method and path under the base path, and parses the query', async () => {
    expect(await answer(call('/api/admin-kit/demo/echo?q=a&q=b'))).toEqual({
      status: 200,
      body: { q: 'a', tenant: 't1' },
    })
    for (const path of ['/demo/echo', '/api/admin-kit/demo/nope', '/api/admin-kit/demo/crash']) {
      expect((await call(path)).status, path).toBe(404)
    }
    const rooted = createConvexHttpHandler({ addons: [addon], runtime, basePath: '/' })
    expect((await call('/demo/echo?q=a', {}, rooted)).status).toBe(200)
  })

  it('checks the caller before the body and maps KitError to its status', async () => {
    const post = { method: 'POST', body: 'not json' }
    expect(await answer(call('/api/admin-kit/demo/conflict', post))).toMatchObject({
      status: 401,
      body: { code: 'UNAUTHORIZED' },
    })
    expect(
      await answer(call('/api/admin-kit/demo/conflict', { ...post, role: 'user' })),
    ).toMatchObject({ status: 403, body: { code: 'NOT_AN_ADMIN' } })
    expect(
      await answer(call('/api/admin-kit/demo/conflict', { ...post, role: 'admin' })),
    ).toMatchObject({ status: 400, body: { code: 'INVALID_JSON' } })
    expect(
      await answer(
        call('/api/admin-kit/demo/conflict', {
          method: 'POST',
          body: '{}',
          type: 'text/plain',
          role: 'admin',
        }),
      ),
    ).toMatchObject({ status: 400, body: { code: 'UNSUPPORTED_MEDIA_TYPE' } })
    expect(handled).not.toHaveBeenCalled()
    expect(
      await answer(call('/api/admin-kit/demo/conflict', { method: 'POST', role: 'admin' })),
    ).toMatchObject({ status: 409, body: { code: 'ENTRY_WRONG_STATUS' } })
  })

  it('marks every answer of a noStore route as private, errors included', async () => {
    for (const [init, status] of [
      [{ role: 'admin' }, 200],
      [{}, 401],
      [{ role: 'user' }, 403],
      [{ role: 'admin', headers: { 'x-crash': '1' } }, 500],
    ] as const) {
      const response = await call('/api/admin-kit/demo/private', init)
      expect(response.status).toBe(status)
      expect(response.headers.get('cache-control'), String(status)).toBe('private, no-store')
    }
  })

  it('does not leak an unexpected error', async () => {
    expect(await answer(call('/api/admin-kit/demo/crash', { method: 'POST' }))).toEqual({
      status: 500,
      body: { code: 'INTERNAL_SERVER_ERROR', message: 'Internal server error' },
    })
    expect(logger.error).toHaveBeenCalled()
    const onError = vi.fn()
    const reporting = createConvexHttpHandler({ addons: [addon], runtime, onError })
    await call('/api/admin-kit/demo/crash', { method: 'POST' }, reporting)
    expect(onError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ tenant: 't1' }),
    )
  })

  it('enforces a permissions map and refuses a malformed one', async () => {
    const mapped = createConvexHttpHandler({
      addons: [addon],
      runtime: { ...runtime, permissions: { admin: ['waitlist.read'] } },
    })
    const post = { method: 'POST', body: '{}', role: 'admin' }
    expect(await answer(call('/api/admin-kit/demo/conflict', post, mapped))).toMatchObject({
      status: 403,
      body: { code: 'OPERATION_DENIED' },
    })
    expect(() =>
      createConvexHttpHandler({ addons: [addon], runtime: { ...runtime, permissions: {} } }),
    ).toThrow(/at least one role/)
  })

  it('runs the rate limit and captcha', async () => {
    const guarded = createConvexHttpHandler({
      addons: [addon],
      runtime: {
        ...runtime,
        captcha: testCaptcha((input) => input.token === 'ok'),
        rateLimit: memoryRateLimit(),
        clientIp: trustedHeaderClientIp('x-ip'),
      },
    })
    const post = (body: object) =>
      call('/api/admin-kit/demo/guarded', { method: 'POST', body: JSON.stringify(body) }, guarded)
    expect((await post({})).status).toBe(400)
    expect(await answer(post({ captchaToken: 'ok' }))).toEqual({ status: 200, body: null })
    const limited = await post({ captchaToken: 'ok' })
    expect(limited.status).toBe(429)
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0)
  })

  it('refuses a configuration that cannot be safe', () => {
    const build =
      (addons: AddonDefinition<Ctx>[], extra: Partial<KitRuntime<Ctx>> = {}) =>
      () =>
        createConvexHttpHandler({ addons, runtime: { ...runtime, ...extra } })
    expect(build([addon], { rateLimit: memoryRateLimit() })).toThrow(/needs clientIp/)
    expect(build([addon], { admin: undefined as never })).toThrow(/needs runtime.admin/)
    expect(build([addon, addon])).toThrow(/mounted twice/)
    expect(build([addon, { ...addon, id: 'again' }])).toThrow(/two routes/)
  })
})

describe('mountConvexHttpRoutes', () => {
  it('registers every route with one httpAction, wiring the add-ons once', async () => {
    const wire = vi.fn()
    const route = vi.fn()
    const httpAction = vi.fn(
      (handler: (ctx: any, request: Request) => Promise<Response>) => handler,
    )
    mountConvexHttpRoutes({ route }, { addons: [{ ...addon, wire }], runtime, httpAction })
    expect(wire).toHaveBeenCalledTimes(1)
    expect(httpAction).toHaveBeenCalledTimes(1)
    expect(route.mock.calls.map(([spec]) => `${spec.method} ${spec.path}`)).toEqual([
      'GET /api/admin-kit/demo/echo',
      'POST /api/admin-kit/demo/conflict',
      'GET /api/admin-kit/demo/private',
      'POST /api/admin-kit/demo/crash',
      'POST /api/admin-kit/demo/guarded',
    ])
    const { handler } = route.mock.calls[0]![0]
    const response = await handler(
      { tenant: 't2' },
      new Request('https://x.test/api/admin-kit/demo/echo?q=a'),
    )
    expect(await response.json()).toEqual({ q: 'a', tenant: 't2' })
  })
})
