/**
 * An in-memory host for tests that run an add-on definition without Better
 * Auth. Workspace-only: the published package does not export it. It does not
 * enforce unique fields, so a lost unique-key race cannot be tested on it.
 */

import type { Filter, HostAdapter, HostUser, RecordStore } from './host'
import type { IdentityUserRef } from './ports'

/** The context of one in-memory operation: the request carries the caller in `x-user`. */
export type MemoryCtx = { request: Request }

type Row = Record<string, unknown>

export type MemoryHostOptions = {
  /** Signed-in users by the `x-user` header value. */
  users?: Record<string, HostUser>
  /** Give the host the directory lookups (`findUserById`, `searchUsers`, ...) over `users`. Default: true. */
  directory?: boolean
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
    case 'lt':
      // Like SQL, a missing value is below nothing.
      return value != null && (value as number) < (filter.value as number)
    case 'gt':
      return value != null && (value as number) > (filter.value as number)
    default:
      throw new Error(`the memory host does not support the ${filter.operator} operator`)
  }
}

function ref(user: HostUser): IdentityUserRef {
  return {
    id: user.id,
    email: user.email,
    name: user.name ?? null,
    emailVerified: user.emailVerified,
  }
}

/** An operation context; pass `{ 'x-user': key }` to sign in as `users[key]`, nothing for signed out. */
export function memoryCtx(headers: Record<string, string> = {}): MemoryCtx {
  return { request: new Request('http://localhost/', { headers }) }
}

export function memoryHost(options: MemoryHostOptions = {}): HostAdapter<MemoryCtx> {
  const users = options.users ?? {}
  const tables = new Map<string, Row[]>()
  let nextId = 1
  const rows = (model: string) => {
    if (!tables.has(model)) tables.set(model, [])
    return tables.get(model)!
  }
  const where = (list: Row[], filters: Filter[] = []) =>
    list.filter((row) => filters.every((filter) => matches(row, filter)))
  const directory = Object.values(users)

  return {
    id: 'memory',
    getUser: async (ctx) => users[ctx.request.headers.get('x-user') ?? ''] ?? null,
    ...(options.directory === false
      ? {}
      : {
          findUserById: async (_ctx: MemoryCtx, id: string) => {
            const user = directory.find((candidate) => candidate.id === id)
            return user ? ref(user) : null
          },
          findUserByEmail: async (_ctx: MemoryCtx, email: string) => {
            const user = directory.find((candidate) => candidate.email === email)
            return user ? ref(user) : null
          },
          findUsersByIds: async (_ctx: MemoryCtx, ids: readonly string[]) =>
            directory.filter((user) => ids.includes(user.id)).map(ref),
          searchUsers: async (_ctx: MemoryCtx, query: string, limit: number) => {
            const wanted = query.toLowerCase()
            return directory
              .filter((user) =>
                [user.email, user.name ?? ''].some((text) => text.toLowerCase().includes(wanted)),
              )
              .slice(0, limit)
              .map(ref)
          },
        }),
    store<R>(_ctx: MemoryCtx, model: string): RecordStore<R> {
      const list = rows(model)
      return {
        create: async (data) => {
          const row = { id: String(nextId++), ...data }
          list.push(row)
          return row as R
        },
        findOne: async (filters) => (where(list, filters)[0] as R) ?? null,
        findMany: async (query) => {
          const sort = query.sortBy
          // Ties keep insertion order.
          const found = where(list, query.where).toSorted((x, y) => {
            if (!sort) return 0
            const [a, b] = [x[sort.field] as number, y[sort.field] as number]
            if (a === b) return 0
            return (a > b ? 1 : -1) * (sort.direction === 'desc' ? -1 : 1)
          })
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
