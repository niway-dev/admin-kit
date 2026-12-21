import { createClient } from '@libsql/client'
import { drizzle } from 'drizzle-orm/libsql'
import { describe, expect, it } from 'vitest'
import type { ModelDefinition } from '../ports'
import { createDrizzleStore, defineDrizzleSqliteTables, sqliteMigrationSql } from './drizzle'

const MODELS: ModelDefinition[] = [
  {
    key: 'entry',
    defaultName: 'entry',
    fields: {
      email: { type: 'string', required: true, unique: true },
      status: { type: 'string', required: true, defaultValue: 'pending' },
      position: { type: 'number', required: true, index: true },
      verified: { type: 'boolean', required: false },
      createdAt: { type: 'date', required: true, defaultValue: () => new Date(1_000) },
      decidedAt: { type: 'date', required: false },
      userId: {
        type: 'string',
        required: false,
        references: { model: 'user', field: 'id', onDelete: 'set null' },
      },
    },
    indexes: [{ fields: ['status', 'position'] }],
  },
]

// The host renames the table and one column, Better Auth's convention.
const OVERRIDES = { entry: { modelName: 'kit_entries', fields: { createdAt: 'created_at' } } }

async function setup() {
  const client = createClient({ url: ':memory:' })
  for (const statement of sqliteMigrationSql(MODELS, OVERRIDES)) await client.execute(statement)
  let next = 0
  const store = createDrizzleStore({
    db: drizzle(client),
    tables: defineDrizzleSqliteTables(MODELS, OVERRIDES),
    generateId: () => `id-${++next}`,
  }).store<Record<string, unknown>>(null, 'entry')
  return { client, store }
}

describe('createDrizzleStore on SQLite', () => {
  it('writes through the renamed table and columns, with defaults and typed values', async () => {
    const { client, store } = await setup()
    const row = await store.create({ email: 'ada@example.com', position: 1, verified: true })
    expect(row).toEqual({
      id: 'id-1',
      email: 'ada@example.com',
      status: 'pending',
      position: 1,
      verified: true,
      createdAt: new Date(1_000),
      decidedAt: null,
      userId: null,
    })
    const raw = await client.execute('select created_at, verified from kit_entries')
    expect(raw.rows[0]).toMatchObject({ created_at: 1_000, verified: 1 })
  })

  it('filters with every operator, sorts, pages and counts', async () => {
    const { store } = await setup()
    for (const [i, email] of ['ada@example.com', 'bob@test.dev', 'cy_x@example.com'].entries()) {
      await store.create({ email, position: i + 1, decidedAt: i === 0 ? null : new Date(i * 10) })
    }
    const emails = (rows: Record<string, unknown>[]) => rows.map((row) => row.email)
    expect(await store.count()).toBe(3)
    expect(await store.count([{ field: 'decidedAt', value: null }])).toBe(1)
    expect(await store.count([{ field: 'decidedAt', operator: 'ne', value: null }])).toBe(2)
    expect(await store.count([{ field: 'email', operator: 'contains', value: 'example' }])).toBe(2)
    // `_` is a literal, not a LIKE wildcard.
    expect(await store.count([{ field: 'email', operator: 'contains', value: 'y_x' }])).toBe(1)
    expect(await store.count([{ field: 'email', operator: 'contains', value: 'a_a' }])).toBe(0)
    expect(await store.count([{ field: 'position', operator: 'in', value: [] as never }])).toBe(0)
    expect(await store.count([{ field: 'position', operator: 'gte', value: 2 }])).toBe(2)
    expect(await store.count([{ field: 'decidedAt', operator: 'lt', value: new Date(15) }])).toBe(1)
    expect(
      emails(await store.findMany({ sortBy: { field: 'position', direction: 'desc' }, offset: 1 })),
    ).toEqual(['bob@test.dev', 'ada@example.com'])
    expect(
      emails(
        await store.findMany({
          sortBy: { field: 'position', direction: 'asc' },
          limit: 1,
          offset: 1,
        }),
      ),
    ).toEqual(['bob@test.dev'])
    expect(await store.findOne([{ field: 'email', value: 'nobody@example.com' }])).toBeNull()
    await expect(
      store.deleteWhere([{ field: 'email', operator: 'like' as never, value: '%' }]),
    ).rejects.toThrow(/unsupported filter operator "like"/)
    expect(await store.count()).toBe(3)
  })

  it('pages by id when no sort is given, and counts on an empty patch', async () => {
    const { store } = await setup()
    for (const id of ['c', 'a', 'b']) await store.create({ id, email: `${id}@x.dev`, position: 1 })
    const ids = (rows: Record<string, unknown>[]) => rows.map((row) => row.id)
    expect(ids(await store.findMany({ limit: 2 }))).toEqual(['a', 'b'])
    expect(ids(await store.findMany({ offset: 2 }))).toEqual(['c'])
    // Detached on purpose: the store methods must not depend on `this`.
    const { updateWhere } = store
    expect(await updateWhere([{ field: 'position', value: 1 }], {})).toBe(3)
    expect(await updateWhere([{ field: 'position', value: 1 }], { email: undefined })).toBe(3)
  })

  it('reports exactly the rows a compare-and-set changed, even when two race', async () => {
    const { store } = await setup()
    const { id } = await store.create({ email: 'ada@example.com', position: 1 })
    const approve = () =>
      store.updateWhere(
        [
          { field: 'id', value: id as string },
          { field: 'status', value: 'pending' },
        ],
        { status: 'approved' },
      )
    const changed = await Promise.all([approve(), approve(), approve()])
    expect(changed.toSorted()).toEqual([0, 0, 1])
    expect(await store.deleteWhere([{ field: 'status', value: 'approved' }])).toBe(1)
    expect(await store.deleteWhere([{ field: 'status', value: 'approved' }])).toBe(0)
  })

  it('enforces the unique column and rejects a field the model does not have', async () => {
    const { store } = await setup()
    await store.create({ email: 'ada@example.com', position: 1 })
    await expect(store.create({ email: 'ada@example.com', position: 2 })).rejects.toThrow()
    await expect(store.create({ email: 'b@example.com', position: 2, nope: 1 })).rejects.toThrow(
      /has no field "nope"/,
    )
    await expect(store.findOne([{ field: 'nope', value: 1 }])).rejects.toThrow(/has no field/)
  })
})

describe('sqliteMigrationSql', () => {
  it('creates the renamed table, its indexes and no foreign key', () => {
    expect(sqliteMigrationSql(MODELS, OVERRIDES)).toMatchInlineSnapshot(`
      [
        "CREATE TABLE IF NOT EXISTS "kit_entries" ("id" text PRIMARY KEY NOT NULL, "email" text NOT NULL, "status" text NOT NULL DEFAULT 'pending', "position" integer NOT NULL, "verified" integer, "created_at" integer NOT NULL, "decidedAt" integer, "userId" text);",
        "CREATE UNIQUE INDEX IF NOT EXISTS "kit_entries_email_uidx" ON "kit_entries" ("email");",
        "CREATE INDEX IF NOT EXISTS "kit_entries_position_idx" ON "kit_entries" ("position");",
        "CREATE INDEX IF NOT EXISTS "kit_entries_userId_idx" ON "kit_entries" ("userId");",
        "CREATE INDEX IF NOT EXISTS "kit_entries_status_position_idx" ON "kit_entries" ("status", "position");",
      ]
    `)
  })
})
