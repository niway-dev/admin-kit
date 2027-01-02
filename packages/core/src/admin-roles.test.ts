import { describe, expect, it } from 'vitest'
import {
  ADMIN_ROLE_MODEL,
  type AdminRoleRow,
  buildAdminRoleModels,
  createAdminRoles,
  normalizeAdminRole,
  withAdminRoles,
} from './admin-roles'
import { KitError, type HostUser, type RecordStore, roleAdminCheck } from './host'
import type { IdentityPort, StorePort } from './ports'

function memoryStore(): StorePort<Record<string, unknown>> {
  const rows = new Map<string, AdminRoleRow>()
  let seq = 0

  const recordStore: RecordStore<AdminRoleRow> = {
    async create(data) {
      const userId = data.userId as string
      for (const existing of rows.values()) {
        if (existing.userId === userId) throw new Error('duplicate userId')
      }
      const id = `ar-${++seq}`
      const row: AdminRoleRow = {
        id,
        userId,
        role: data.role as string,
        grantedBy: (data.grantedBy as string | null) ?? null,
        createdAt: data.createdAt as Date,
        updatedAt: data.updatedAt as Date,
      }
      rows.set(id, row)
      return { ...row }
    },
    async findOne(where) {
      for (const row of rows.values()) {
        if (where.every((f) => (row as Record<string, unknown>)[f.field] === f.value)) {
          return { ...row }
        }
      }
      return null
    },
    async findMany(query) {
      let list = [...rows.values()]
      if (query.where) {
        list = list.filter((row) =>
          query.where!.every((f) => (row as Record<string, unknown>)[f.field] === f.value),
        )
      }
      if (query.sortBy?.field === 'createdAt') {
        const dir = query.sortBy.direction === 'desc' ? -1 : 1
        list.sort((a, b) => (a.createdAt.getTime() - b.createdAt.getTime()) * dir)
      }
      const start = query.offset ?? 0
      const end = query.limit !== undefined ? start + query.limit : undefined
      return list.slice(start, end).map((row) => ({ ...row }))
    },
    async count(where = []) {
      return (await this.findMany({ where })).length
    },
    async updateWhere(where, patch) {
      let count = 0
      for (const [id, row] of rows.entries()) {
        if (where.every((f) => (row as Record<string, unknown>)[f.field] === f.value)) {
          rows.set(id, { ...row, ...(patch as Partial<AdminRoleRow>) })
          count++
        }
      }
      return count
    },
    async deleteWhere(where) {
      let count = 0
      for (const [id, row] of rows.entries()) {
        if (where.every((f) => (row as Record<string, unknown>)[f.field] === f.value)) {
          rows.delete(id)
          count++
        }
      }
      return count
    },
  }

  return {
    id: 'memory',
    store<R>(_ctx: Record<string, unknown>, model: string) {
      if (model !== ADMIN_ROLE_MODEL) throw new Error(`unexpected model: ${model}`)
      return recordStore as unknown as RecordStore<R>
    },
  }
}

describe('buildAdminRoleModels', () => {
  it('declares the isolated adminRole model with a unique userId', () => {
    const [model] = buildAdminRoleModels()
    expect(model).toMatchObject({
      key: ADMIN_ROLE_MODEL,
      defaultName: 'adminRole',
    })
    expect(model!.fields.userId).toMatchObject({ type: 'string', required: true, unique: true })
    expect(model!.fields.role).toMatchObject({ type: 'string', required: true })
    expect(model!.fields.grantedBy).toMatchObject({ type: 'string', required: false })
  })
})

describe('normalizeAdminRole', () => {
  it('trims, deduplicates and joins comma-separated or array roles', () => {
    expect(normalizeAdminRole(' admin ')).toBe('admin')
    expect(normalizeAdminRole('support, billing, support, ')).toBe('support,billing')
    expect(normalizeAdminRole(['ops:read', 'ops.write', 'ops:read'])).toBe('ops:read,ops.write')
  })

  it('rejects empty, invalid or excessive role lists', () => {
    for (const bad of ['', '   ', ',', [], 'admin user', 'bad$role', '-leading']) {
      expect(() => normalizeAdminRole(bad)).toThrow(KitError)
    }
    const tooMany = Array.from({ length: 17 }, (_, i) => `r${i}`)
    expect(() => normalizeAdminRole(tooMany)).toThrow(KitError)
  })
})

describe('createAdminRoles', () => {
  it('grants, updates, lists and revokes roles per userId', async () => {
    const store = memoryStore()
    const roles = createAdminRoles(store)
    const ctx = {}

    expect(await roles.getRole(ctx, 'u-1')).toBeNull()

    const created = await roles.setRole(ctx, {
      userId: 'u-1',
      role: 'support, billing',
      grantedBy: 'op-root',
    })
    expect(created).toMatchObject({
      userId: 'u-1',
      role: 'support,billing',
      grantedBy: 'op-root',
    })
    expect(await roles.getRole(ctx, 'u-1')).toBe('support,billing')

    // Updating the same userId is idempotent and keeps one row.
    const updated = await roles.setRole(ctx, {
      userId: 'u-1',
      role: ['admin'],
      grantedBy: 'op-2',
    })
    expect(updated.id).toBe(created.id)
    expect(updated.role).toBe('admin')
    expect(updated.grantedBy).toBe('op-2')

    await roles.setRole(ctx, { userId: 'u-2', role: 'support' })
    const all = await roles.listRoles(ctx)
    expect(all.map((r) => r.userId).toSorted()).toEqual(['u-1', 'u-2'])

    expect(await roles.revokeRole(ctx, 'u-1')).toBe(true)
    expect(await roles.revokeRole(ctx, 'u-1')).toBe(false)
    expect(await roles.getRole(ctx, 'u-1')).toBeNull()
  })

  it('rejects empty or padded userIds', async () => {
    const roles = createAdminRoles(memoryStore())
    await expect(roles.setRole({}, { userId: '', role: 'admin' })).rejects.toThrow(KitError)
    await expect(roles.setRole({}, { userId: ' u-1 ', role: 'admin' })).rejects.toThrow(KitError)
    await expect(roles.revokeRole({}, '')).rejects.toThrow(KitError)
  })
})

describe('withAdminRoles', () => {
  const baseUser: HostUser = {
    id: 'u-workspace-owner',
    email: 'owner@customer.com',
    name: 'Workspace Owner',
    emailVerified: true,
    // A product/workspace role on the host user must NOT grant ops panel access.
    role: 'admin',
  }

  const makeIdentity = (current: () => HostUser | null): IdentityPort<Record<string, unknown>> => ({
    id: 'host-auth',
    getUser: async () => current(),
    findUserById: async (_ctx, id) =>
      id === baseUser.id ? { id, email: baseUser.email, name: baseUser.name ?? null } : null,
  })

  it('isolates internal ops roles from host app/workspace roles by default', async () => {
    const store = memoryStore()
    const roles = createAdminRoles(store)
    const identity = withAdminRoles(
      makeIdentity(() => baseUser),
      store,
    )
    const check = roleAdminCheck()
    const ctx = {}

    // Workspace owner with host role='admin' is NOT an ops admin.
    const resolved = await identity.getUser(ctx)
    expect(resolved?.role).toBeNull()
    expect(check({ user: resolved!, ctx })).toBe(false)

    // Assigning an internal ops role grants access without touching the host user.
    await roles.setRole(ctx, { userId: baseUser.id, role: 'admin' })
    const promoted = await identity.getUser(ctx)
    expect(promoted?.role).toBe('admin')
    expect(check({ user: promoted!, ctx })).toBe(true)

    // Directory lookups still delegate to the wrapped identity.
    expect(await identity.findUserById!(ctx, baseUser.id)).toMatchObject({
      id: baseUser.id,
      email: baseUser.email,
    })
  })

  it('supports fallback: "keep" for bootstrap, with DB rows taking precedence', async () => {
    const store = memoryStore()
    const roles = createAdminRoles(store)
    const identity = withAdminRoles(
      makeIdentity(() => baseUser),
      store,
      { fallback: 'keep' },
    )
    const ctx = {}

    expect((await identity.getUser(ctx))?.role).toBe('admin')
    await roles.setRole(ctx, { userId: baseUser.id, role: 'support' })
    expect((await identity.getUser(ctx))?.role).toBe('support')
  })

  it('passes machine identities and unauthenticated requests through unchanged', async () => {
    const store = memoryStore()
    let current: HostUser | null = null
    const identity = withAdminRoles(
      makeIdentity(() => current),
      store,
    )

    expect(await identity.getUser({})).toBeNull()

    current = {
      id: 'token:operator',
      email: 'operator@token.admin-kit',
      role: 'admin',
      emailVerified: true,
      machine: true,
    }
    expect(await identity.getUser({})).toEqual(current)
  })
})
