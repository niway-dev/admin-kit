// Races and lookup costs that a real database cannot be made to show on demand,
// so the store is wrapped to force each one.

import type { DirectoryUser, HostAdapter, RecordStore, UserDirectoryPort } from '@admin-kit/core'
import { memoryCtx, memoryHost, type MemoryCtx } from '@admin-kit/core/testing'
import { describe, expect, it, vi } from 'vitest'
import { SEGMENT_MODEL, TAG_MODEL, USER_TAG_MODEL } from './model'
import { createPeopleService } from './service'

const ctx = memoryCtx()

const account = (id: string): DirectoryUser => ({
  id,
  email: `${id}@example.com`,
  name: id,
  status: 'active',
  createdAt: new Date('2026-01-01'),
})

type Store = RecordStore<any>
type Wrap = (store: Store) => Partial<Store>

function setup(
  users: DirectoryUser[],
  options: { findUsersByIds?: UserDirectoryPort<MemoryCtx>['findUsersByIds'] } = {},
) {
  const wraps = new Map<string, Wrap>()
  const memory = memoryHost()
  const errors = vi.fn()
  const host: HostAdapter<MemoryCtx> = {
    ...memory,
    logger: () => ({ error: errors, warn() {} }),
    store<R>(context: MemoryCtx, model: string) {
      const store = memory.store<any>(context, model)
      return { ...store, ...wraps.get(model)?.(store) } as RecordStore<R>
    },
  }
  const directory: UserDirectoryPort<MemoryCtx> = {
    listUsers: vi.fn(async (_ctx, query) => {
      const offset = query.offset ?? 0
      return { users: users.slice(offset, offset + query.limit), total: users.length }
    }),
    ...options,
  }
  const { audiences } = createPeopleService<MemoryCtx, Record<string, unknown>>({ host, directory })
  const wrap = (model: string, with_: Wrap) => wraps.set(model, with_)
  const rows = (model: string) => memory.store<any>(ctx, model).findMany({})
  return { audiences, directory, memory, wrap, rows, errors }
}

const many = (count: number) => Array.from({ length: count }, (_, i) => account(`u${i}`))

describe('account lookups for a large audience', () => {
  it('scans a directory without findUsersByIds once, not once per 100 ids', async () => {
    const users = many(450)
    const h = setup(users)
    const tag = await h.audiences.createTag(ctx, 'Beta')
    await h.audiences.assign(
      ctx,
      [tag.id],
      users.map((user) => user.id),
    )
    // 450 accounts at 200 a page.
    expect(h.directory.listUsers).toHaveBeenCalledTimes(3)

    vi.mocked(h.directory.listUsers).mockClear()
    const found = await h.audiences.resolve(ctx, { tagIds: [tag.id] })
    expect(found.users).toHaveLength(450)
    expect(found.incomplete).toBe(false)
    expect(h.directory.listUsers).toHaveBeenCalledTimes(3)
  })

  it('asks findUsersByIds for at most 100 ids at a time', async () => {
    const users = many(250)
    const findUsersByIds = vi.fn(async (_ctx: MemoryCtx, ids: readonly string[]) =>
      users.filter((user) => ids.includes(user.id)),
    )
    const h = setup(users, { findUsersByIds })
    const tag = await h.audiences.createTag(ctx, 'Beta')
    const ids = users.map((user) => user.id)

    expect((await h.audiences.assign(ctx, [tag.id], ids)).assigned).toBe(250)
    expect((await h.audiences.resolve(ctx, { tagIds: [tag.id] })).users).toHaveLength(250)

    expect(findUsersByIds.mock.calls.map(([, batch]) => batch.length)).toEqual([
      100, 100, 50, 100, 100, 50,
    ])
    expect(h.directory.listUsers).not.toHaveBeenCalled()
  })
})

describe('whole-segment actions', () => {
  it('refuses when a member joined after the tag was counted', async () => {
    const users = many(1001)
    const h = setup(users)
    const tag = await h.audiences.createTag(ctx, 'Beta')
    const store = h.memory.store<any>(ctx, USER_TAG_MODEL)
    for (const { id } of users) {
      await store.create({ tagId: tag.id, userId: id, membershipKey: `${tag.id}:${id}` })
    }
    // The count was read before the last member was added.
    h.wrap(USER_TAG_MODEL, () => ({ count: async () => 1000 }))

    await expect(h.audiences.targets(ctx, { tagIds: [tag.id] })).rejects.toMatchObject({
      code: 'INCOMPLETE_RESULTS',
    })
  })
})

describe('a unique name lost to a concurrent request', () => {
  /** The write fails as a database would, the other request's row now stored. */
  const lose = (row: Record<string, unknown>) => (store: Store) => ({
    updateWhere: async () => {
      await store.create(row)
      throw new Error('UNIQUE constraint failed')
    },
  })

  it('answers a tag rename with a conflict', async () => {
    const h = setup([])
    const tag = await h.audiences.createTag(ctx, 'Beta')
    h.wrap(TAG_MODEL, lose({ name: 'Gold', nameKey: 'gold' }))

    await expect(h.audiences.renameTag(ctx, tag.id, 'Gold')).rejects.toMatchObject({
      status: 'CONFLICT',
      code: 'TAG_EXISTS',
    })
  })

  it('answers a segment update with a conflict', async () => {
    const h = setup([])
    const input = { name: 'Beta', status: 'all', search: '', tagIds: [] } as const
    const segment = await h.audiences.createSegment(ctx, { ...input, tagIds: [] })
    h.wrap(SEGMENT_MODEL, lose({ name: 'Gold', nameKey: 'gold', tagIds: '[]' }))

    await expect(
      h.audiences.updateSegment(ctx, segment.id, { ...input, name: 'Gold', tagIds: [] }),
    ).rejects.toMatchObject({ status: 'CONFLICT', code: 'SEGMENT_EXISTS' })
  })

  it('passes on a failure that is not about the name', async () => {
    const h = setup([])
    const tag = await h.audiences.createTag(ctx, 'Beta')
    h.wrap(TAG_MODEL, () => ({
      updateWhere: async () => {
        throw new Error('database is down')
      },
    }))

    await expect(h.audiences.renameTag(ctx, tag.id, 'Gold')).rejects.toThrow('database is down')
  })
})

describe('deleting a tag', () => {
  it('removes the tag even when clearing its memberships fails', async () => {
    const h = setup([account('ada')])
    const tag = await h.audiences.createTag(ctx, 'Beta')
    await h.audiences.assign(ctx, [tag.id], ['ada'])
    h.wrap(USER_TAG_MODEL, () => ({
      deleteWhere: async () => {
        throw new Error('database is down')
      },
    }))

    await expect(h.audiences.deleteTag(ctx, tag.id)).resolves.toEqual({ deleted: true })
    expect(await h.audiences.listTags(ctx)).toEqual([])
    expect(h.errors).toHaveBeenCalled()
    // The membership left behind counts for nothing.
    expect(await h.audiences.tagsOf(ctx, ['ada'])).toEqual(new Map())
    expect((await h.audiences.resolve(ctx, { tagIds: [tag.id] })).users).toEqual([])
  })
})

describe('assigning tags', () => {
  it('reads the memberships of a batch together and writes only the missing pairs', async () => {
    const h = setup([account('ada'), account('bob')])
    const beta = await h.audiences.createTag(ctx, 'Beta')
    const vip = await h.audiences.createTag(ctx, 'VIP')
    await h.audiences.assign(ctx, [beta.id], ['ada'])
    const calls = { findOne: 0, findMany: 0, create: 0 }
    h.wrap(USER_TAG_MODEL, (store) => ({
      findOne: (where) => {
        calls.findOne++
        return store.findOne(where)
      },
      findMany: (query) => {
        calls.findMany++
        return store.findMany(query)
      },
      create: (data) => {
        calls.create++
        return store.create(data)
      },
    }))

    expect(await h.audiences.assign(ctx, [beta.id, vip.id], ['ada', 'bob'])).toEqual({
      assigned: 3,
      already: 1,
      notFound: [],
    })
    expect(calls).toEqual({ findOne: 0, findMany: 1, create: 3 })
    expect(await h.rows(USER_TAG_MODEL)).toHaveLength(4)
  })
})
