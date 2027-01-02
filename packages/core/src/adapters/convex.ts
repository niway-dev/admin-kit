/**
 * Convex adapters: the kit's tables in the host's own `convex/schema.ts`, its
 * store over the deployment's database, and its routes on `convex/http.ts`.
 *
 * Nothing here imports `convex`. The types below describe only the part of
 * Convex the adapter uses, so the host passes its own `defineTable`, `v`,
 * `ctx.db` and `httpRouter`, on whatever Convex version it runs.
 *
 * The request path is: `httpAction` -> `executeRoute` (rate limit, captcha,
 * admin check, validation) -> the add-on's service -> `createConvexBridgeStore`
 * -> the host's `internalQuery` / `internalMutation`. Wrap the store only in
 * `internal*` functions: a public one would let any client write to the kit's
 * tables without passing the admin check.
 *
 * Limit: a query reads every row its index selects and filters, sorts and
 * pages them in memory, so a table is bounded by what one Convex function may
 * read. The exception is the first rows of a whole table sorted by a required,
 * indexed field (the waitlist's last position), which are read from the index.
 *
 * @experimental
 */

import {
  type AdminCheck,
  type Filter,
  type HostAdapter,
  KitError,
  type Logger,
  type RecordQuery,
  type RecordStore,
} from '../host'
import { assertValidPermissions } from '../permissions'
import { assertValidAccess, isAccessConfig } from '../policies'
import type {
  AddonDefinition,
  IdentityPort,
  KitRuntime,
  KitSchemaField,
  ModelDefinition,
  RouteDefinition,
  SchemaOverrides,
  SchemaPort,
  StorePort,
} from '../ports'
import { executeRoute, NO_STORE } from '../router'
import { inputOf, rejectingInput, STATUS } from './http'

// --- Structural Convex types ------------------------------------------------
// `any` is deliberate where Convex's own types are generic over the host's data
// model: a narrower type here would reject the host's real objects.

/** The part of Convex's `v` the schema uses. @experimental */
export type ConvexValidators = {
  string(): any
  number(): any
  boolean(): any
  null(): any
  literal(value: string): any
  union(...members: any[]): any
  optional(validator: any): any
  /** With `record`, needed only for `extraFields`. */
  any?(): any
  record?(key: any, value: any): any
}

/** `defineTable` from `convex/server` and `v` from `convex/values`. @experimental */
export type ConvexSchemaBuilders = {
  defineTable: (fields: any) => any
  v: ConvexValidators
}

/** @experimental */
export type ConvexIndexRange = { eq(field: string, value: any): ConvexIndexRange }

/** Without `order` and `take`, the store reads with `collect` only. @experimental */
export type ConvexQuery = {
  collect(): Promise<any[]>
  order?(direction: 'asc' | 'desc'): ConvexQuery
  take?(count: number): Promise<any[]>
}

/** A query context's `ctx.db`. @experimental */
export type ConvexDatabaseReader = {
  query(table: any): ConvexQuery & {
    withIndex(index: any, range?: (q: any) => any): ConvexQuery
  }
}

/** A mutation context's `ctx.db`. @experimental */
export type ConvexDatabaseWriter = ConvexDatabaseReader & {
  insert(table: any, document: any): Promise<unknown>
  patch(id: any, patch: any): Promise<void>
  delete(id: any): Promise<void>
}

/** The part of Convex's `httpRouter()` the mount uses. @experimental */
export type ConvexHttpRouter<Handler> = {
  route(spec: { path: string; method: 'GET' | 'POST'; handler: Handler }): void
}

// --- Models -----------------------------------------------------------------

type IndexSpec = { name: string; columns: string[] }

type Table = {
  model: ModelDefinition
  name: string
  column(field: string): string
  indexes: IndexSpec[]
  /** The column that holds the fields the model does not declare, if any. */
  extra: string | undefined
}

/**
 * Opt-in, by model key, e.g. `{ waitlistEntry: 'extra' }`: the named column
 * stores every field the model does not declare, for a schema that cannot be
 * built from the host's `additionalFields` (a Convex component). Those fields
 * are written, filtered and sorted like declared ones, and dates come back as
 * dates. Differences: none of them is indexed or unique, one that was never
 * written is absent from the row instead of `null`, and an unknown name is no
 * longer an error. Pass the same value to the schema and to the store.
 *
 * @experimental
 */
export type ConvexExtraFields = Readonly<Record<string, string>>

/** Convex's limit on an identifier. */
const MAX_INDEX_NAME = 64
/** The names of Convex's own indexes, on `_id` and `_creationTime`. */
const RESERVED_INDEX_NAMES = ['by_id', 'by_creation_time']

/**
 * The table of one model with the host's renames, and its indexes. The schema
 * and the store both come from here, so the store only names indexes that exist.
 */
function tableOf(
  model: ModelDefinition,
  overrides?: SchemaOverrides,
  extraFields?: ConvexExtraFields,
): Table {
  const override = overrides?.[model.key]
  const column = (field: string) => (field === 'id' ? 'id' : (override?.fields?.[field] ?? field))
  const extra = extraFields?.[model.key]
  if (extra !== undefined && ['id', ...Object.keys(model.fields).map(column)].includes(extra)) {
    throw new Error(
      `admin-kit: model "${model.key}" already has a column "${extra}"; name another in extraFields`,
    )
  }
  // Convex reserves `by_id` (its own `_id`), so the kit's `id` is indexed as `by_kit_id`.
  const indexes: IndexSpec[] = [{ name: 'by_kit_id', columns: ['id'] }]
  const add = (fields: readonly string[]) => {
    const columns = fields.map(column)
    if (indexes.some((index) => index.columns.join() === columns.join())) return
    const base = `by_${columns.join('_')}`.slice(0, MAX_INDEX_NAME)
    let name = base
    for (
      let n = 2;
      RESERVED_INDEX_NAMES.includes(name) || indexes.some((index) => index.name === name);
      n++
    ) {
      name = `${base.slice(0, MAX_INDEX_NAME - 4)}_${n}`
    }
    indexes.push({ name, columns })
  }
  for (const [field, def] of Object.entries(model.fields)) {
    if (def.unique || def.index || def.references) add([field])
  }
  for (const spec of model.indexes ?? []) add(spec.fields)
  return { model, name: override?.modelName ?? model.defaultName, column, indexes, extra }
}

function validatorOf(v: ConvexValidators, field: KitSchemaField) {
  let value: any
  if (Array.isArray(field.type)) value = v.union(...field.type.map((option) => v.literal(option)))
  else if (field.type === 'boolean') value = v.boolean()
  // A date is stored as epoch milliseconds.
  else if (field.type === 'number' || field.type === 'date') value = v.number()
  else value = v.string()
  return field.required ? value : v.optional(v.union(v.null(), value))
}

function extraValidator(v: ConvexValidators) {
  if (!v.record || !v.any) {
    throw new Error('admin-kit: extraFields needs v.record and v.any from convex/values')
  }
  return v.optional(v.record(v.string(), v.any()))
}

/**
 * The Convex tables of these models, keyed by table name, with the host's
 * renames. Spread them into `defineSchema` in `convex/schema.ts`:
 *
 *   export default defineSchema({ ...defineConvexTables(models, { defineTable, v }) })
 *
 * Every table holds the kit's own string `id` next to Convex's `_id`.
 *
 * @experimental
 */
export function defineConvexTables(
  models: readonly ModelDefinition[],
  builders: ConvexSchemaBuilders,
  overrides?: SchemaOverrides,
  options?: { extraFields?: ConvexExtraFields },
): Record<string, any> {
  const { defineTable, v } = builders
  return Object.fromEntries(
    models.map((model) => {
      const { name, column, indexes, extra } = tableOf(model, overrides, options?.extraFields)
      let table = defineTable({
        id: v.string(),
        ...Object.fromEntries(
          Object.entries(model.fields).map(([field, def]) => [column(field), validatorOf(v, def)]),
        ),
        ...(extra ? { [extra]: extraValidator(v) } : {}),
      })
      for (const index of indexes) table = table.index(index.name, index.columns)
      return [name, table]
    }),
  )
}

/** `defineConvexTables` as a schema port. @experimental */
export function convexSchemaPort(builders: ConvexSchemaBuilders): SchemaPort<Record<string, any>> {
  return {
    id: 'convex',
    emit: (models, overrides) => defineConvexTables(models, builders, overrides),
  }
}

// --- Store ------------------------------------------------------------------

/** @experimental */
export type ConvexStoreOptions<Ctx> = {
  /** The database, or a function of the context: `(ctx) => ctx.db`. */
  db:
    | ConvexDatabaseReader
    | ConvexDatabaseWriter
    | ((ctx: Ctx) => ConvexDatabaseReader | ConvexDatabaseWriter)
  models: readonly ModelDefinition[]
  /** The same renames the schema was built with. */
  overrides?: SchemaOverrides
  /** The same extra columns the schema was built with. */
  extraFields?: ConvexExtraFields
  /** New row ids. Default: `crypto.randomUUID()`. */
  generateId?: () => string
}

type Stored = string | number | boolean | null | string[]
type Row = Record<string, unknown>

const toStored = (value: unknown) => (value instanceof Date ? value.getTime() : value) as Stored

/** SQLite's `LIKE` ignores case for ASCII letters only; `contains` matches it. */
const foldCase = (value: string) => value.replace(/[A-Z]/g, (letter) => letter.toLowerCase())

const compare = (a: unknown, b: unknown) =>
  a === b ? 0 : (a as number | string) < (b as number | string) ? -1 : 1

/** One filter against a stored value, with SQL's rule that null matches only null checks. */
function matches(actual: Stored, filter: Filter): boolean {
  const expected = toStored(filter.value)
  const operator = filter.operator ?? 'eq'
  switch (operator) {
    case 'eq':
      return actual === expected
    case 'ne':
      return expected === null ? actual !== null : actual !== null && actual !== expected
    case 'in':
      return actual !== null && (filter.value as unknown[]).map(toStored).includes(actual)
    case 'contains':
      return actual !== null && foldCase(String(actual)).includes(foldCase(String(expected)))
    case 'lt':
    case 'lte':
    case 'gt':
    case 'gte': {
      if (actual === null || expected === null) return false
      const order = compare(actual, expected)
      if (operator === 'lt') return order < 0
      if (operator === 'lte') return order <= 0
      return operator === 'gt' ? order > 0 : order >= 0
    }
    default:
      // Dropping an unknown operator would widen an update or delete to more rows.
      throw new Error(`admin-kit: unsupported filter operator "${String(operator)}"`)
  }
}

function recordStore<R>(
  table: Table,
  db: ConvexDatabaseReader,
  generateId: () => string,
): RecordStore<R> {
  const { model, extra } = table
  const fields = ['id', ...Object.keys(model.fields)]
  const declared = (field: string) => fields.includes(field)

  const known = (field: string) => {
    if (!declared(field) && !extra) {
      throw new Error(`admin-kit: model "${model.key}" has no field "${field}"`)
    }
    return field
  }
  /** The undeclared fields of a document, as stored: a date is wrapped as it is on the bridge. */
  const extrasOf = (document: any): Row => (extra && document[extra]) || {}
  const valueOf = (document: any, field: string): Stored => {
    if (declared(field)) return document[table.column(field)] ?? null
    const values = extrasOf(document)
    // An own key only: a field named `constructor` must not read the prototype's.
    return Object.hasOwn(values, field) ? toStored(decode(values[field])) : null
  }
  /** The undeclared fields of `data`, in their stored form. */
  const extrasFrom = (data: object): Row =>
    Object.fromEntries(
      Object.entries(data)
        .filter(([field, value]) => value !== undefined && !declared(known(field)))
        .map(([field, value]) => [field, encode(value)]),
    )

  const writer = (): ConvexDatabaseWriter => {
    if (!('insert' in db)) {
      throw new Error('admin-kit: a Convex query cannot write; use an internalMutation')
    }
    return db as ConvexDatabaseWriter
  }

  /** The index whose leading columns the `eq` filters cover the most. */
  function narrowest(filters: Filter[]) {
    const equal = new Map<string, Stored>()
    for (const filter of filters) {
      const value = toStored(filter.value)
      // Null is left to the scan: a row written before the field existed has no value at all.
      // An undeclared field has no index, even when it shares its name with a renamed column.
      if ((filter.operator ?? 'eq') === 'eq' && value !== null && declared(filter.field)) {
        equal.set(table.column(filter.field), value)
      }
    }
    let best: { name: string; prefix: [string, Stored][] } | null = null
    for (const index of table.indexes) {
      const prefix: [string, Stored][] = []
      for (const column of index.columns) {
        if (!equal.has(column)) break
        prefix.push([column, equal.get(column)!])
      }
      if (prefix.length > (best?.prefix.length ?? 0)) best = { name: index.name, prefix }
    }
    return best
  }

  async function select(filters: Filter[] = []): Promise<any[]> {
    for (const filter of filters) known(filter.field)
    const index = narrowest(filters)
    const query = db.query(table.name)
    const documents = await (
      index
        ? query.withIndex(index.name, (q: ConvexIndexRange) =>
            index.prefix.reduce((range, [column, value]) => range.eq(column, value), q),
          )
        : query
    ).collect()
    return documents.filter((document) =>
      filters.every((filter) => matches(valueOf(document, filter.field), filter)),
    )
  }

  function rowOf(document: any): R {
    const extras = Object.entries(extrasOf(document))
      // The model's own fields win: an undeclared one never shadows them.
      .filter(([field]) => !declared(field))
      .map(([field, value]) => [field, decode(value)])
    const own = fields.map((field) => {
      const value = valueOf(document, field)
      const isDate = model.fields[field]?.type === 'date' && typeof value === 'number'
      return [field, isDate ? new Date(value) : value]
    })
    return Object.fromEntries([...extras, ...own]) as R
  }

  /** Convex has no unique indexes; a mutation is serializable, so checking first is safe. */
  async function assertUnique(document: Row, ownId: unknown, changed?: Row) {
    const constraints = [
      ...['id', ...Object.keys(model.fields)]
        .filter((field) => field === 'id' || model.fields[field]!.unique)
        .map((field) => [field]),
      ...(model.indexes ?? []).filter((spec) => spec.unique).map((spec) => spec.fields),
    ]
    for (const columns of constraints) {
      // An update can only break a constraint over a column it changes.
      if (changed && !columns.some((field) => table.column(field) in changed)) continue
      const filters = columns.map((field) => ({
        field,
        value: (document[table.column(field)] ?? null) as Stored,
      }))
      // As in SQL, a null never collides.
      if (filters.some((filter) => filter.value === null)) continue
      const clash = (await select(filters)).some((other) => other.id !== ownId)
      if (clash) {
        throw new Error(
          `admin-kit: unique constraint failed on ${table.name} (${columns.join(', ')})`,
        )
      }
    }
  }

  /**
   * The first `limit` rows of the whole table in a field's order, read from its
   * index, or null when that cannot answer exactly as the in-memory sort does.
   */
  async function top({ where, sortBy, limit, offset }: RecordQuery) {
    if (where?.length || offset || !sortBy || !limit || limit < 0) return null
    // A null or missing value sorts differently in Convex's indexes than in SQL.
    if (sortBy.field !== 'id' && !model.fields[sortBy.field]?.required) return null
    const column = table.column(sortBy.field)
    const index = table.indexes.find(({ columns }) => columns.length === 1 && columns[0] === column)
    if (!index) return null
    const ordered = db.query(table.name).withIndex(index.name).order?.(sortBy.direction)
    if (!ordered?.take) return null
    const documents = await ordered.take(limit + 1)
    // A tie across the cut is broken by `id`, which only the whole table can tell.
    const last = documents[limit - 1]
    const next = documents[limit]
    if (next && valueOf(last, sortBy.field) === valueOf(next, sortBy.field)) return null
    return documents.slice(0, limit)
  }

  /** Nulls first ascending, as SQLite sorts them; the id breaks ties so pages are stable. */
  function sort(documents: any[], sortBy: RecordQuery['sortBy']) {
    const direction = sortBy?.direction === 'desc' ? -1 : 1
    return documents.sort((a, b) => {
      if (sortBy) {
        const left = valueOf(a, sortBy.field)
        const right = valueOf(b, sortBy.field)
        const order =
          left === null || right === null
            ? Number(right === null) - Number(left === null)
            : compare(left, right)
        if (order !== 0) return order * direction
      }
      return compare(a.id, b.id)
    })
  }

  async function findMany(query: RecordQuery): Promise<R[]> {
    const { sortBy, limit, offset = 0 } = query
    if (sortBy) known(sortBy.field)
    const first = await top(query)
    if (first) return sort(first, sortBy).map(rowOf)
    const documents = await select(query.where)
    if (sortBy || limit !== undefined || offset) sort(documents, sortBy)
    const end = limit === undefined ? undefined : offset + limit
    return documents.slice(offset, end).map(rowOf)
  }

  return {
    async create(data) {
      for (const field of Object.keys(data)) known(field)
      const document: Row = { id: data.id ?? generateId() }
      for (const [field, def] of Object.entries(model.fields)) {
        let value: unknown = data[field]
        if (value === undefined) {
          value = typeof def.defaultValue === 'function' ? def.defaultValue() : def.defaultValue
        }
        document[table.column(field)] = toStored(value ?? null)
      }
      const extras = extrasFrom(data)
      if (extra && Object.keys(extras).length > 0) document[extra] = extras
      await assertUnique(document, undefined)
      await writer().insert(table.name, document)
      return rowOf(document)
    },
    async findOne(where) {
      const [first] = await findMany({ where, limit: 1 })
      return first ?? null
    },
    findMany,
    async count(where) {
      return (await select(where)).length
    },
    async updateWhere(where, patch) {
      const changes: Row = {}
      for (const [field, value] of Object.entries(patch)) {
        if (value !== undefined && declared(known(field))) {
          changes[table.column(field)] = toStored(value)
        }
      }
      const extraChanges = extrasFrom(patch)
      const patchesExtra = Object.keys(extraChanges).length > 0
      const documents = await select(where)
      if (Object.keys(changes).length === 0 && !patchesExtra) return documents.length
      for (const document of documents) {
        await assertUnique({ ...document, ...changes }, document.id, changes)
        // Convex patches a column whole, so the extra one is merged here.
        const merged =
          extra && patchesExtra
            ? { ...changes, [extra]: { ...extrasOf(document), ...extraChanges } }
            : changes
        // oxlint-disable-next-line no-underscore-dangle -- Convex's document id
        await writer().patch(document._id, merged)
      }
      return documents.length
    },
    async deleteWhere(where) {
      const documents = await select(where)
      // oxlint-disable-next-line no-underscore-dangle -- Convex's document id
      for (const document of documents) await writer().delete(document._id)
      return documents.length
    },
  }
}

/**
 * The store port directly over a Convex `db`, for code that runs inside a query
 * or a mutation. Inside an `httpAction`, which has no `db`, use
 * `createConvexBridgeStore`.
 *
 * @experimental
 */
export function createConvexStore<Ctx>(options: ConvexStoreOptions<Ctx>): StorePort<Ctx> {
  const { db } = options
  const dbOf = typeof db === 'function' ? db : () => db
  const generateId = options.generateId ?? (() => crypto.randomUUID())
  const tables = new Map(
    options.models.map((model) => [
      model.key,
      tableOf(model, options.overrides, options.extraFields),
    ]),
  )

  return {
    id: 'convex',
    store<R>(ctx: Ctx, model: string): RecordStore<R> {
      const table = tables.get(model)
      if (!table) throw new Error(`admin-kit: no Convex table for model "${model}"`)
      return recordStore<R>(table, dbOf(ctx), generateId)
    },
  }
}

// --- Bridge between an httpAction and the internal functions -----------------

// A Convex function takes and returns no `Date`. A stored field cannot start
// with `_`, so no row or patch can be mistaken for this wrapper.
const DATE_KEY = '__adminKitDate'

function isEncodedDate(value: object): value is Record<typeof DATE_KEY, number> {
  const keys = Object.keys(value)
  return (
    keys.length === 1 &&
    keys[0] === DATE_KEY &&
    Number.isFinite((value as Record<string, unknown>)[DATE_KEY])
  )
}

function encode(value: unknown): unknown {
  if (value instanceof Date) return { [DATE_KEY]: value.getTime() }
  if (Array.isArray(value)) return value.map(encode)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value)
      .filter(([, entry]) => entry !== undefined)
      .map(([key, entry]) => [key, encode(entry)]),
  )
}

function decode(value: unknown): any {
  if (Array.isArray(value)) return value.map(decode)
  if (!value || typeof value !== 'object') return value
  if (isEncodedDate(value)) return new Date(value[DATE_KEY])
  return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, decode(entry)]))
}

/** The arguments of the internal query. Validate `where` and `query` with `v.any()`. @experimental */
export type ConvexReadArgs = {
  op: 'findOne' | 'findMany' | 'count'
  model: string
  where?: unknown
  query?: unknown
}

/** The arguments of the internal mutation. Validate the optional ones with `v.any()`. @experimental */
export type ConvexWriteArgs = {
  op: 'create' | 'updateWhere' | 'deleteWhere'
  model: string
  where?: unknown
  data?: unknown
  patch?: unknown
}

/**
 * The store's operations as plain handlers, to wrap in the host's
 * `internalQuery` and `internalMutation` (never a public function):
 *
 *   const kit = createConvexInternalStore({ models })
 *   export const read = internalQuery({
 *     args: { op: v.string(), model: v.string(), where: v.optional(v.any()), query: v.optional(v.any()) },
 *     handler: (ctx, args) => kit.query(ctx, args as ConvexReadArgs),
 *   })
 *   export const write = internalMutation({
 *     args: { op: v.string(), model: v.string(), where: v.optional(v.any()), data: v.optional(v.any()), patch: v.optional(v.any()) },
 *     handler: (ctx, args) => kit.mutation(ctx, args as ConvexWriteArgs),
 *   })
 *
 * Arguments and results are Convex values: a date travels as `{ __adminKitDate }`.
 *
 * @experimental
 */
export function createConvexInternalStore(options: Omit<ConvexStoreOptions<never>, 'db'>) {
  type Read = { db: ConvexDatabaseReader }
  type Write = { db: ConvexDatabaseWriter }
  const port = createConvexStore<Read>({ ...options, db: (ctx) => ctx.db })
  const store = (ctx: Read, model: string) => port.store<unknown>(ctx, model)

  const handlers = {
    async findOne(ctx: Read, args: { model: string; where?: unknown }) {
      return encode(await store(ctx, args.model).findOne(decode(args.where ?? [])))
    },
    async findMany(ctx: Read, args: { model: string; query?: unknown }) {
      return encode(await store(ctx, args.model).findMany(decode(args.query ?? {})))
    },
    async count(ctx: Read, args: { model: string; where?: unknown }) {
      return store(ctx, args.model).count(decode(args.where ?? []))
    },
    async create(ctx: Write, args: { model: string; data?: unknown }) {
      return encode(await store(ctx, args.model).create(decode(args.data ?? {})))
    },
    async updateWhere(ctx: Write, args: { model: string; where?: unknown; patch?: unknown }) {
      // No filter list is an error, not "every row".
      return store(ctx, args.model).updateWhere(required(args.where), decode(args.patch ?? {}))
    },
    async deleteWhere(ctx: Write, args: { model: string; where?: unknown }) {
      return store(ctx, args.model).deleteWhere(required(args.where))
    },
  }

  return {
    ...handlers,
    /** The handler of the `internalQuery`: reads only. */
    async query(ctx: Read, args: ConvexReadArgs): Promise<unknown> {
      if (args.op === 'findOne') return handlers.findOne(ctx, args)
      if (args.op === 'findMany') return handlers.findMany(ctx, args)
      if (args.op === 'count') return handlers.count(ctx, args)
      throw new Error(`admin-kit: unsupported read "${String(args.op)}"`)
    },
    /** The handler of the `internalMutation`: writes only. */
    async mutation(ctx: Write, args: ConvexWriteArgs): Promise<unknown> {
      if (args.op === 'create') return handlers.create(ctx, args)
      if (args.op === 'updateWhere') return handlers.updateWhere(ctx, args)
      if (args.op === 'deleteWhere') return handlers.deleteWhere(ctx, args)
      throw new Error(`admin-kit: unsupported write "${String(args.op)}"`)
    },
  }
}

function required(where: unknown): Filter[] {
  if (!Array.isArray(where)) throw new Error('admin-kit: a write needs a list of filters')
  return decode(where)
}

/** @experimental */
export type ConvexBridgeStoreOptions<Ctx, QueryRef, MutationRef> = {
  /** Default: `ctx.runQuery(ref, args)`. */
  runQuery?: (ctx: Ctx, ref: QueryRef, args: ConvexReadArgs) => Promise<unknown>
  /** Default: `ctx.runMutation(ref, args)`. */
  runMutation?: (ctx: Ctx, ref: MutationRef, args: ConvexWriteArgs) => Promise<unknown>
  /** The internal functions, e.g. `{ query: internal.adminKit.read, mutation: internal.adminKit.write }`. */
  refs: { query: QueryRef; mutation: MutationRef }
}

/**
 * The store port from inside an `httpAction`: each operation is one call to the
 * host's internal query or mutation, so a compare-and-set is atomic.
 *
 * @experimental
 */
export function createConvexBridgeStore<Ctx, QueryRef = unknown, MutationRef = unknown>(
  options: ConvexBridgeStoreOptions<Ctx, QueryRef, MutationRef>,
): StorePort<Ctx> {
  const runQuery =
    options.runQuery ?? ((ctx: Ctx, ref: QueryRef, args) => (ctx as any).runQuery(ref, args))
  const runMutation =
    options.runMutation ??
    ((ctx: Ctx, ref: MutationRef, args) => (ctx as any).runMutation(ref, args))

  return {
    id: 'convex-bridge',
    store<R>(ctx: Ctx, model: string): RecordStore<R> {
      const read = async (args: Omit<ConvexReadArgs, 'model'>) =>
        decode(await runQuery(ctx, options.refs.query, { ...args, model }))
      const write = async (args: Omit<ConvexWriteArgs, 'model'>) =>
        decode(await runMutation(ctx, options.refs.mutation, { ...args, model }))
      return {
        create: (data) => write({ op: 'create', data: encode(data) }),
        findOne: (where) => read({ op: 'findOne', where: encode(where) }),
        findMany: (query) => read({ op: 'findMany', query: encode(query) }),
        count: (where = []) => read({ op: 'count', where: encode(where) }),
        updateWhere: (where, patch) =>
          write({ op: 'updateWhere', where: encode(where), patch: encode(patch) }),
        deleteWhere: (where) => write({ op: 'deleteWhere', where: encode(where) }),
      }
    },
  }
}

// --- Identity and host --------------------------------------------------------

/** @experimental */
export type ConvexIdentityOptions<Ctx> = Omit<IdentityPort<Ctx>, 'id'> & {
  /** Default: `convex`. */
  id?: string
}

/**
 * An identity port from the host's own lookups: `getUser` reads
 * `ctx.auth.getUserIdentity()` (or the request) and maps it to the kit's user,
 * including its `role`.
 *
 * @experimental
 */
export function convexIdentity<Ctx>(options: ConvexIdentityOptions<Ctx>): IdentityPort<Ctx> {
  return { ...options, id: options.id ?? 'convex' }
}

/** The context of one request: the `httpAction`'s context plus the request. @experimental */
export type ConvexKitCtx<ActionCtx extends object = object> = ActionCtx & { request: Request }

/** @experimental */
export type ConvexHostOptions<Ctx> = {
  /** `createConvexBridgeStore(...)` for the HTTP routes. */
  store: StorePort<Ctx>
  identity: IdentityPort<Ctx>
  /** Signs the kit's tokens. At least 32 characters; keep it in a Convex environment variable. */
  secret: string | ((ctx: Ctx) => string)
  /** Default: `ctx.request`. */
  request?: (ctx: Ctx) => Request | null
  /** Default: `console`. */
  logger?: Logger
}

/**
 * The host the add-on definitions take, made from a store and an identity.
 *
 * @experimental
 */
export function convexHost<Ctx = ConvexKitCtx>(options: ConvexHostOptions<Ctx>): HostAdapter<Ctx> {
  const { store, identity } = options
  const logger = options.logger ?? console
  const secretOf =
    typeof options.secret === 'function' ? options.secret : () => options.secret as string
  return {
    id: `convex:${identity.id}+${store.id}`,
    getUser: (ctx, opts) => identity.getUser(ctx, opts),
    ...(identity.findUserById ? { findUserById: identity.findUserById.bind(identity) } : {}),
    ...(identity.findUserByEmail
      ? { findUserByEmail: identity.findUserByEmail.bind(identity) }
      : {}),
    ...(identity.findUsersByIds ? { findUsersByIds: identity.findUsersByIds.bind(identity) } : {}),
    ...(identity.searchUsers ? { searchUsers: identity.searchUsers.bind(identity) } : {}),
    store: (ctx, model) => store.store(ctx, model),
    ...(store.transaction ? { transaction: store.transaction.bind(store) } : {}),
    secret(ctx) {
      const secret = secretOf(ctx)
      if (!secret || secret.length < 32) {
        throw new Error('admin-kit: the host secret must be at least 32 characters')
      }
      return secret
    },
    request: options.request ?? ((ctx) => (ctx as ConvexKitCtx).request ?? null),
    logger: () => logger,
  }
}

// --- HTTP ---------------------------------------------------------------------

/** @experimental */
export type ConvexHttpOptions<ActionCtx extends object> = {
  addons: readonly AddonDefinition<ConvexKitCtx<ActionCtx>>[]
  runtime: KitRuntime<ConvexKitCtx<ActionCtx>>
  /** Where the routes are mounted. Default: `/api/admin-kit`. */
  basePath?: string
  /** An unexpected failure (never a `KitError`). Default: `runtime.logger(ctx).error`. */
  onError?: (error: unknown, ctx: ConvexKitCtx<ActionCtx>) => void
}

/** A route's methods and full path. */
type Mounted<Ctx> = { path: string; route: RouteDefinition<Ctx, any, any> }

function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

/** Validates the options, wires the add-ons once and lists their routes. */
function prepare<ActionCtx extends object>(options: ConvexHttpOptions<ActionCtx>) {
  type Ctx = ConvexKitCtx<ActionCtx>
  const { runtime } = options
  if (runtime.rateLimit && !runtime.clientIp) {
    throw new Error(
      'admin-kit: the Convex adapter needs clientIp with rateLimit (trustedHeaderClientIp); ' +
        'without a trusted address every client would share one bucket',
    )
  }
  if (runtime.permissions !== undefined) assertValidPermissions(runtime.permissions)
  if (isAccessConfig(runtime.admin)) assertValidAccess(runtime.admin)
  else if (typeof (runtime.admin as AdminCheck<Ctx> | undefined) !== 'function') {
    throw new Error('admin-kit: the Convex adapter needs runtime.admin, e.g. roleAdminCheck()')
  }

  const siblings = new Map<string, AddonDefinition<Ctx>>()
  for (const addon of options.addons) {
    if (siblings.has(addon.id)) throw new Error(`admin-kit: add-on "${addon.id}" is mounted twice`)
    siblings.set(addon.id, addon)
  }
  for (const addon of options.addons) addon.wire?.(siblings)

  const base = (options.basePath ?? '/api/admin-kit').replace(/\/+$/, '')
  const routes = new Map<string, Mounted<Ctx>>()
  for (const addon of options.addons) {
    for (const route of addon.routes) {
      const path = `${base}${route.path}`
      const key = `${route.method} ${path}`
      if (routes.has(key)) {
        throw new Error(`admin-kit: two routes answer ${route.method} ${route.path}`)
      }
      routes.set(key, { path, route })
    }
  }

  async function handle(actionCtx: ActionCtx, request: Request): Promise<Response> {
    const url = new URL(request.url)
    const found = routes.get(`${request.method} ${url.pathname}`)
    if (!found) return json({ code: 'NOT_FOUND', message: 'Not found' }, 404)
    const { route } = found
    const ctx: Ctx = { ...actionCtx, request }
    // Error answers carry it too.
    const cache: Record<string, string> = route.noStore ? { 'cache-control': NO_STORE } : {}
    try {
      const query: Record<string, string> = {}
      // The first value of a repeated parameter wins, as on the Hono transport.
      for (const [key, value] of url.searchParams) query[key] ??= value
      const input = await inputOf(request, route, query)
      const target = input.ok ? route : rejectingInput(route, input.error)
      const output = await executeRoute(target, runtime, ctx, input.ok ? input.value : {})
      return json(output ?? null, 200, cache)
    } catch (error) {
      if (error instanceof KitError) {
        const retryAfter = error.details?.retryAfter
        return json(
          { ...error.details, code: error.code, message: error.message },
          STATUS[error.status],
          { ...cache, ...(retryAfter ? { 'retry-after': retryAfter } : {}) },
        )
      }
      if (options.onError) options.onError(error, ctx)
      else runtime.logger(ctx).error('admin-kit: route failed', error)
      return json({ code: 'INTERNAL_SERVER_ERROR', message: 'Internal server error' }, 500, cache)
    }
  }

  return { routes: [...routes.values()], handle }
}

/**
 * A Fetch handler serving every route of `addons` under `basePath`, for a
 * Convex `httpAction`. Errors answer `{ code, message, ...details }` with the
 * matching status; a 429 also sets `Retry-After`. It sets no CORS headers, so
 * serve the panel from the same origin or through the app's proxy.
 *
 * Throws at construction when `rateLimit` has no `clientIp`, when two add-ons
 * share an id, or when two routes share a method and path.
 *
 * @experimental
 */
export function createConvexHttpHandler<ActionCtx extends object = object>(
  options: ConvexHttpOptions<ActionCtx>,
): (ctx: ActionCtx, request: Request) => Promise<Response> {
  return prepare(options).handle
}

/**
 * Registers every add-on route on the host's `httpRouter` in `convex/http.ts`:
 *
 *   const http = httpRouter()
 *   mountConvexHttpRoutes(http, { addons, runtime, httpAction })
 *   export default http
 *
 * @experimental
 */
export function mountConvexHttpRoutes<ActionCtx extends object, Handler>(
  router: ConvexHttpRouter<Handler>,
  options: ConvexHttpOptions<ActionCtx> & {
    /** `httpAction` from the host's `./_generated/server`. */
    httpAction: (handler: (ctx: any, request: Request) => Promise<Response>) => Handler
  },
): void {
  const { routes, handle } = prepare(options)
  const handler = options.httpAction(handle)
  for (const { path, route } of routes) {
    router.route({ path, method: route.method, handler })
  }
}
