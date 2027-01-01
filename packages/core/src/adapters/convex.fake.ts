// An in-memory stand-in for the parts of Convex the adapter uses, for tests. It
// is as strict as Convex where the adapter could get it wrong: index names must
// exist, a document is validated against its table, and a function's arguments
// and results must be Convex values.

import type { ConvexDatabaseWriter, ConvexValidators } from './convex'

export type FakeValidator = { kind: string; optional?: boolean; members?: any[]; value?: string }

export const fakeValidators: ConvexValidators = {
  string: () => ({ kind: 'string' }),
  number: () => ({ kind: 'number' }),
  boolean: () => ({ kind: 'boolean' }),
  null: () => ({ kind: 'null' }),
  literal: (value) => ({ kind: 'literal', value }),
  union: (...members) => ({ kind: 'union', members }),
  optional: (validator: FakeValidator) => ({ ...validator, optional: true }),
}

export type FakeTable = {
  fields: Record<string, FakeValidator>
  indexes: Record<string, string[]>
  index(name: string, columns: string[]): FakeTable
}

export function fakeDefineTable(fields: Record<string, FakeValidator>): FakeTable {
  const table: FakeTable = {
    fields,
    indexes: {},
    index(name, columns) {
      if (name === 'by_id' || name === 'by_creation_time' || name.startsWith('_')) {
        throw new Error(`reserved index name ${name}`)
      }
      if (table.indexes[name]) throw new Error(`duplicate index ${name}`)
      table.indexes[name] = columns
      return table
    },
  }
  return table
}

function accepts(validator: FakeValidator, value: unknown): boolean {
  if (value === undefined) return validator.optional === true
  if (validator.kind === 'union') return validator.members!.some((m) => accepts(m, value))
  if (validator.kind === 'literal') return value === validator.value
  if (validator.kind === 'null') return value === null
  return typeof value === validator.kind
}

/** Throws where Convex would refuse a function's argument or result. */
export function assertConvexValue(value: unknown, path = 'value'): void {
  if (value === null || ['string', 'number', 'boolean'].includes(typeof value)) return
  if (Array.isArray(value)) {
    value.forEach((entry, i) => assertConvexValue(entry, `${path}[${i}]`))
    return
  }
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    for (const [key, entry] of Object.entries(value as object)) {
      if (key.startsWith('$')) throw new Error(`${path}.${key} is a reserved name`)
      assertConvexValue(entry, `${path}.${key}`)
    }
    return
  }
  throw new Error(`${path} is not a Convex value: ${String(value)}`)
}

/** `schema` is what `defineConvexTables(..., { defineTable: fakeDefineTable, v })` returned. */
export function fakeConvexDb(schema: Record<string, FakeTable>) {
  const tables = new Map<string, Map<string, any>>(
    Object.keys(schema).map((name) => [name, new Map()]),
  )
  /** Every index a query used, as `table.index`. */
  const used: string[] = []
  let next = 0

  const rowsOf = (table: string) => {
    const rows = tables.get(table)
    if (!rows) throw new Error(`no table ${table}`)
    return rows
  }
  const validate = (table: string, document: any) => {
    const { fields } = schema[table]!
    for (const key of Object.keys(document)) {
      if (!key.startsWith('_') && !fields[key]) throw new Error(`${table} has no field ${key}`)
    }
    for (const [key, validator] of Object.entries(fields)) {
      if (!accepts(validator, document[key])) {
        throw new Error(`${table}.${key} refuses ${JSON.stringify(document[key])}`)
      }
    }
  }
  const find = (id: string) => {
    for (const [table, rows] of tables) if (rows.has(id)) return { table, rows }
    throw new Error(`no document ${id}`)
  }
  const collect = (table: string, equal: [string, unknown][]) => async () =>
    [...rowsOf(table).values()]
      .filter((document) => equal.every(([column, value]) => document[column] === value))
      .map((document) => structuredClone(document))

  const db: ConvexDatabaseWriter = {
    query(table: string) {
      return {
        collect: collect(table, []),
        withIndex(name: string, range: (q: any) => any) {
          const columns = schema[table]?.indexes[name]
          if (!columns) throw new Error(`${table} has no index ${name}`)
          used.push(`${table}.${name}`)
          const equal: [string, unknown][] = []
          const builder = {
            eq(column: string, value: unknown) {
              if (columns[equal.length] !== column) {
                throw new Error(`${name} cannot take ${column} at position ${equal.length}`)
              }
              equal.push([column, value])
              return builder
            },
          }
          range(builder)
          return { collect: collect(table, equal) }
        },
      }
    },
    async insert(table: string, document: any) {
      validate(table, document)
      const _id = `doc${++next}`
      rowsOf(table).set(_id, { ...structuredClone(document), _id, _creationTime: next })
      return _id
    },
    async patch(id: string, patch: any) {
      const { table, rows } = find(id)
      const document = { ...rows.get(id), ...structuredClone(patch) }
      validate(table, document)
      rows.set(id, document)
    },
    async delete(id: string) {
      find(id).rows.delete(id)
    },
  }

  return { db, used, documents: (table: string) => [...rowsOf(table).values()] }
}
