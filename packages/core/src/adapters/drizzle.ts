/**
 * Drizzle adapters for hosts without Better Auth: a `StorePort` over any
 * Drizzle SQLite database (D1, libSQL, better-sqlite3, Bun) and a `SchemaPort`
 * that turns the add-ons' model definitions into Drizzle tables and SQL.
 *
 * Migrations stay the host's: run the SQL from `sqliteMigrationSql` (or let
 * drizzle-kit diff the tables) with `wrangler d1 migrations` or your tool.
 *
 * @experimental
 */

import {
  type AnyColumn,
  type SQL,
  and,
  asc,
  count,
  desc,
  eq,
  getTableColumns,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  lte,
  ne,
  sql,
} from 'drizzle-orm'
import {
  type SQLiteColumnBuilderBase,
  type SQLiteTableWithColumns,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'
import type { Filter, RecordQuery, RecordStore } from '../host'
import type {
  KitSchemaField,
  ModelDefinition,
  SchemaOverrides,
  SchemaPort,
  StorePort,
} from '../ports'

/** A Drizzle SQLite table the schema port built; its column keys are the kit's field names. @experimental */
// The columns are built from runtime definitions, so their types are not known statically.
export type KitSqliteTable = SQLiteTableWithColumns<any>

/** The tables of a set of models, keyed by model key (`waitlistEntry`, `earlyAccess`, ...). @experimental */
export type KitSqliteTables = Record<string, KitSqliteTable>

type Names = { table: string; column(field: string): string }

function namesOf(model: ModelDefinition, overrides?: SchemaOverrides): Names {
  const override = overrides?.[model.key]
  return {
    table: override?.modelName ?? model.defaultName,
    column: (field) => override?.fields?.[field] ?? field,
  }
}

function columnOf(name: string, field: KitSchemaField): SQLiteColumnBuilderBase {
  let column: any
  if (field.type === 'number') column = integer(name)
  else if (field.type === 'boolean') column = integer(name, { mode: 'boolean' })
  else if (field.type === 'date') column = integer(name, { mode: 'timestamp_ms' })
  else column = text(name)
  if (field.required) column = column.notNull()
  if (typeof field.defaultValue === 'function') column = column.$defaultFn(field.defaultValue)
  else if (field.defaultValue !== undefined) column = column.default(field.defaultValue)
  return column
}

function indexName(table: string, columns: readonly string[], unique: boolean) {
  return `${table}_${columns.join('_')}_${unique ? 'uidx' : 'idx'}`
}

/**
 * The Drizzle SQLite tables of these models, with the host's renames. Every
 * table gets a text `id` primary key. Foreign keys are not declared: a host
 * behind an external identity has no `user` table to point at, so a
 * reference is only an indexed column.
 *
 * @experimental
 */
export function defineDrizzleSqliteTables(
  models: readonly ModelDefinition[],
  overrides?: SchemaOverrides,
): KitSqliteTables {
  return Object.fromEntries(
    models.map((model) => {
      const names = namesOf(model, overrides)
      const columns: Record<string, SQLiteColumnBuilderBase> = {
        id: text('id').primaryKey(),
      }
      for (const [field, def] of Object.entries(model.fields)) {
        columns[field] = columnOf(names.column(field), def)
      }
      const table = sqliteTable(names.table, columns, (t: Record<string, any>) => [
        ...Object.entries(model.fields)
          .filter(([, def]) => def.unique || def.index || def.references)
          .map(([field, def]) =>
            (def.unique ? uniqueIndex : index)(
              indexName(names.table, [names.column(field)], Boolean(def.unique)),
            ).on(t[field]),
          ),
        ...(model.indexes ?? []).map((spec) =>
          (spec.unique ? uniqueIndex : index)(
            indexName(names.table, spec.fields.map(names.column), Boolean(spec.unique)),
          ).on(...(spec.fields.map((field) => t[field]) as [any, ...any[]])),
        ),
      ])
      return [model.key, table as KitSqliteTable]
    }),
  )
}

const quote = (identifier: string) => `"${identifier.replaceAll('"', '""')}"`
const literal = (value: string | number | boolean) =>
  typeof value === 'string'
    ? `'${value.replaceAll("'", "''")}'`
    : typeof value === 'boolean'
      ? String(Number(value))
      : String(value)

/**
 * The `CREATE TABLE` and `CREATE INDEX` statements for these models, matching
 * `defineDrizzleSqliteTables`. Every statement is `IF NOT EXISTS`, so it can
 * seed a fresh database; changing an existing table is a migration you write.
 * A default given as a function (`createdAt`'s current time) has no SQL form:
 * the store fills it on insert, so a row written outside the store must set it.
 *
 * @experimental
 */
export function sqliteMigrationSql(
  models: readonly ModelDefinition[],
  overrides?: SchemaOverrides,
): string[] {
  return models.flatMap((model) => {
    const names = namesOf(model, overrides)
    const columns = Object.entries(model.fields).map(([field, def]) => {
      const type =
        def.type === 'number' || def.type === 'boolean' || def.type === 'date' ? 'integer' : 'text'
      const parts = [quote(names.column(field)), type]
      if (def.required) parts.push('NOT NULL')
      if (def.defaultValue !== undefined && typeof def.defaultValue !== 'function') {
        parts.push(`DEFAULT ${literal(def.defaultValue)}`)
      }
      return parts.join(' ')
    })
    const table = quote(names.table)
    const create = `CREATE TABLE IF NOT EXISTS ${table} (${['"id" text PRIMARY KEY NOT NULL', ...columns].join(', ')});`
    const single = Object.entries(model.fields)
      .filter(([, def]) => def.unique || def.index || def.references)
      .map(([field, def]) => ({ columns: [names.column(field)], unique: Boolean(def.unique) }))
    const composite = (model.indexes ?? []).map((spec) => ({
      columns: spec.fields.map(names.column),
      unique: Boolean(spec.unique),
    }))
    const indexes = [...single, ...composite].map(
      ({ columns: cols, unique }) =>
        `CREATE ${unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS ${quote(indexName(names.table, cols, unique))} ON ${table} (${cols.map(quote).join(', ')});`,
    )
    return [create, ...indexes]
  })
}

/**
 * The schema port: model definitions in, Drizzle SQLite tables out.
 *
 * @experimental
 */
export const drizzleSqliteSchema: SchemaPort<KitSqliteTables> = {
  id: 'drizzle-sqlite',
  emit: (models, overrides) => defineDrizzleSqliteTables(models, overrides),
}

/**
 * The part of a Drizzle database the store uses. Any Drizzle SQLite database
 * fits: `drizzle(env.DB)` on D1, `drizzle(client)` on libSQL.
 *
 * @experimental
 */
// Drizzle's database types differ per driver; the store only needs the query builder.
export type DrizzleDatabase = { select: any; insert: any; update: any; delete: any }

/** @experimental */
export type DrizzleStoreOptions<Ctx> = {
  /** The database, or a function of the context (on Workers, `drizzle(ctx.env.DB)`). */
  db: DrizzleDatabase | ((ctx: Ctx) => DrizzleDatabase)
  /** The tables from `defineDrizzleSqliteTables`, keyed by model key. */
  tables: KitSqliteTables
  /** New row ids. Default: `crypto.randomUUID()`. */
  generateId?: () => string
}

/** `contains` is a LIKE, so the user's `%` and `_` are escaped. */
function likeContains(column: AnyColumn, value: unknown): SQL {
  const escaped = String(value).replace(/[\\%_]/g, (match) => `\\${match}`)
  return sql`${column} like ${`%${escaped}%`} escape '\\'`
}

function conditionOf(columns: Record<string, AnyColumn>, model: string, filter: Filter): SQL {
  const column = columns[filter.field]
  if (!column) throw new Error(`admin-kit: model "${model}" has no field "${filter.field}"`)
  const value = filter.value
  switch (filter.operator ?? 'eq') {
    case 'eq':
      return value === null ? isNull(column) : eq(column, value)
    case 'ne':
      return value === null ? isNotNull(column) : ne(column, value)
    case 'in': {
      const list = value as unknown[]
      return list.length === 0 ? sql`0 = 1` : inArray(column, list)
    }
    case 'contains':
      return likeContains(column, value)
    case 'lt':
      return lt(column, value)
    case 'lte':
      return lte(column, value)
    case 'gt':
      return gt(column, value)
    case 'gte':
      return gte(column, value)
    default:
      // Dropping an unknown operator would widen an update or delete to more rows.
      throw new Error(`admin-kit: unsupported filter operator "${String(filter.operator)}"`)
  }
}

/**
 * The store port over Drizzle. Updates and deletes count the rows through
 * `RETURNING`, which SQLite (3.35+), D1 and libSQL support, so the
 * compare-and-set a status transition relies on reports exactly the rows it
 * changed on every driver.
 *
 * @experimental
 */
export function createDrizzleStore<Ctx>(options: DrizzleStoreOptions<Ctx>): StorePort<Ctx> {
  const dbOf = typeof options.db === 'function' ? options.db : () => options.db as DrizzleDatabase
  const generateId = options.generateId ?? (() => crypto.randomUUID())

  return {
    id: 'drizzle',
    store<Row>(ctx: Ctx, model: string): RecordStore<Row> {
      const table = options.tables[model]
      if (!table) throw new Error(`admin-kit: no Drizzle table for model "${model}"`)
      const db = dbOf(ctx)
      const columns = getTableColumns(table) as Record<string, AnyColumn>
      const where = (filters: Filter[] = []) =>
        filters.length === 0
          ? undefined
          : and(...filters.map((filter) => conditionOf(columns, model, filter)))
      const known = (data: Record<string, unknown>) => {
        for (const field of Object.keys(data)) {
          if (!columns[field])
            throw new Error(`admin-kit: model "${model}" has no field "${field}"`)
        }
        return data
      }

      async function countRows(filters: Parameters<typeof where>[0]) {
        const [row] = await db.select({ n: count() }).from(table).where(where(filters))
        return Number(row?.n ?? 0)
      }

      return {
        async create(data) {
          const rows = await db
            .insert(table)
            .values(known({ id: generateId(), ...data }))
            .returning()
          return rows[0] as Row
        },
        async findOne(filters) {
          const rows = await db.select().from(table).where(where(filters)).limit(1)
          return (rows[0] as Row | undefined) ?? null
        },
        async findMany(query: RecordQuery) {
          let statement = db.select().from(table).where(where(query.where))
          if (query.sortBy) {
            const column = columns[query.sortBy.field]
            if (!column) {
              throw new Error(`admin-kit: model "${model}" has no field "${query.sortBy.field}"`)
            }
            // The id breaks ties, so pages never repeat or skip a row.
            statement = statement.orderBy(
              query.sortBy.direction === 'desc' ? desc(column) : asc(column),
              asc(columns.id!),
            )
          } else if (query.limit !== undefined || query.offset) {
            // A page needs a stable order even when the caller asked for none.
            statement = statement.orderBy(asc(columns.id!))
          }
          if (query.limit !== undefined) statement = statement.limit(query.limit)
          if (query.offset) {
            // SQLite needs a LIMIT before an OFFSET. Drizzle leaves a negative limit out of the SQL,
            // so SQLite's `LIMIT -1` cannot be written; the largest safe integer stands in for it.
            if (query.limit === undefined) statement = statement.limit(Number.MAX_SAFE_INTEGER)
            statement = statement.offset(query.offset)
          }
          return (await statement) as Row[]
        },
        count: countRows,
        async updateWhere(filters, patch) {
          // Drizzle drops undefined values, and an empty SET is an error.
          if (Object.values(patch).every((value) => value === undefined)) return countRows(filters)
          const rows = await db
            .update(table)
            .set(known(patch))
            .where(where(filters))
            .returning({ id: columns.id })
          return rows.length
        },
        async deleteWhere(filters) {
          const rows = await db.delete(table).where(where(filters)).returning({ id: columns.id })
          return rows.length
        },
      }
    },
  }
}
