// Every People option over the component's tables, driven over HTTP as in
// `component.test.ts`: what the store cannot do in Convex would show here.

import {
  componentsGeneric,
  defineSchema,
  type GenericActionCtx,
  type GenericDataModel,
  httpActionGeneric,
  httpRouter,
} from 'convex/server'
import { convexTest } from 'convex-test'
import { type DirectoryUser, roleAdminCheck } from 'niway-admin-kit'
import { createHttpClient, createPeopleClient } from 'niway-admin-kit/client'
import { featuresDefinition } from 'niway-admin-kit/features/definition'
import { peopleDefinition } from 'niway-admin-kit/people/definition'
import { describe, expect, it, vi } from 'vitest'
import {
  type AdminKitComponent,
  type ConvexKitCtx,
  convexHost,
  convexIdentity,
  convexInviteCodeAtomic,
  createConvexComponentStore,
  mountConvexHttpRoutes,
} from './client/index.js'
import { register } from './test.js'

type Ctx = ConvexKitCtx<GenericActionCtx<GenericDataModel>>

const operator = { id: 'op-1', email: 'ops@example.com', name: 'Op', role: 'admin' }

function setup() {
  const components = componentsGeneric() as unknown as { adminKit: AdminKitComponent<'adminKit'> }
  const store = createConvexComponentStore<Ctx>(components.adminKit)
  const account = (id: string): DirectoryUser => ({
    id,
    email: `${id}@example.com`,
    name: id,
    status: 'active',
    emailVerified: true,
    createdAt: new Date('2026-01-01T00:00:00Z'),
  })
  const accounts = new Map(['mel', 'bob', 'cyd'].map((id) => [id, account(id)]))
  let failDeletion = false

  const host = convexHost<Ctx>({
    store,
    identity: convexIdentity<Ctx>({
      getUser: async (ctx) => ((await ctx.auth.getUserIdentity()) ? operator : null),
      findUserById: async (_ctx, id) => accounts.get(id) ?? null,
      findUserByEmail: async (_ctx, email) =>
        [...accounts.values()].find((user) => user.email === email) ?? null,
    }),
    secret: 'a-test-secret-that-is-at-least-32-chars',
    logger: { error: vi.fn(), warn: vi.fn() },
  })

  const people = peopleDefinition<Ctx>({
    host,
    directory: {
      listUsers: async () => ({ users: [...accounts.values()], total: accounts.size }),
      findUsersByIds: async (_ctx, ids) =>
        ids.flatMap((id) => (accounts.has(id) ? [accounts.get(id)!] : [])),
      setUserStatus: async (_ctx, { userId, status }) => {
        accounts.set(userId, { ...accounts.get(userId)!, status })
      },
      revokeAllUserSessions: async () => {},
      deleteUser: async (_ctx, { userId }) => {
        if (failDeletion) throw new Error('host down')
        accounts.delete(userId)
      },
    },
    tags: true,
    notes: true,
    inviteCodes: { atomic: convexInviteCodeAtomic(store) },
    accountExport: true,
    accountDeletion: { confirm: () => true },
  })
  const features = featuresDefinition({ host, registry: { editor: { default: false } } })

  const http = httpRouter()
  mountConvexHttpRoutes(http, {
    addons: [people, features],
    runtime: {
      identity: host,
      admin: roleAdminCheck(),
      request: host.request,
      logger: host.logger,
    },
    httpAction: httpActionGeneric,
  })
  const t = convexTest(defineSchema({}), {
    './app/_generated/server.js': async () => ({}),
    './app/http.ts': async () => ({ default: http }),
  })
  register(t)

  const caller = t.withIdentity({ subject: operator.id })
  const client = createPeopleClient(
    createHttpClient({
      baseURL: 'https://kit.convex.site',
      basePath: '/api/admin-kit',
      fetch: (url, init) => {
        const { pathname, search } = new URL(url as string)
        return caller.fetch(`${pathname}${search}`, init)
      },
    }),
  )

  /** Host code outside a request. `t.run` returns Convex values only, and the kit answers `Date`s. */
  async function inHost<T>(work: (ctx: Ctx) => Promise<T>): Promise<T> {
    let result!: T
    await t.run(async (ctx) => {
      result = await work(ctx as unknown as Ctx)
    })
    return result
  }
  const count = (model: string) => inHost((ctx) => store.store(ctx, model).count())

  return {
    client,
    people,
    inHost,
    count,
    accounts,
    failDeletion: (fail: boolean) => {
      failDeletion = fail
    },
  }
}

describe('People on the installed component', () => {
  it('reports every option as available', async () => {
    const { client } = setup()
    expect((await client.config()).data).toMatchObject({
      tagsEnabled: true,
      notesEnabled: true,
      inviteCodesEnabled: true,
      canExport: true,
      canDelete: true,
    })
  })

  it('keeps notes, and refuses an edit over a newer version', async () => {
    const { client } = setup()
    const first = (await client.createNote('mel', 'Asked for a refund')).data!
    await client.createNote('bob', 'Someone else')

    const edit = { userId: 'mel', id: first.id, version: first.version }
    expect((await client.updateNote({ ...edit, body: 'Refunded' })).data).toMatchObject({
      body: 'Refunded',
      version: 2,
    })
    expect((await client.updateNote({ ...edit, body: 'Stale' })).error).toMatchObject({
      status: 409,
    })
    expect((await client.notes('mel')).data).toMatchObject({
      total: 1,
      notes: [{ body: 'Refunded', authorId: operator.id }],
    })
    expect((await client.deleteNote({ ...edit, version: 2 })).data).toEqual({ deleted: true })
    expect((await client.notes('mel')).data!.total).toBe(0)
  })

  it('filters people by tags and keeps segments of them', async () => {
    const { client, count } = setup()
    const beta = (await client.createTag('Beta')).data!
    const vip = (await client.createTag('VIP')).data!
    expect((await client.createTag('beta')).error).toMatchObject({ code: 'TAG_EXISTS' })

    expect((await client.assignTags([beta.id], ['mel', 'bob'])).data).toMatchObject({ assigned: 2 })
    expect((await client.assignTags([beta.id, vip.id], ['mel'])).data).toMatchObject({
      assigned: 1,
      already: 1,
    })
    const both = (await client.list({ tags: `${beta.id},${vip.id}` })).data!
    expect(both.users.map((user) => user.id)).toEqual(['mel'])

    const segment = { name: 'Testers', status: 'all' as const, search: '', tagIds: [beta.id] }
    await client.createSegment(segment)
    expect((await client.segments()).data!.segments).toMatchObject([segment])
    expect((await client.segmentTargets({ tags: beta.id })).data!.userIds.toSorted()).toEqual([
      'bob',
      'mel',
    ])

    expect((await client.unassignTags([beta.id], ['bob'])).data).toEqual({ removed: 1 })
    await client.deleteTag(beta.id)
    // Convex has no foreign keys: the memberships go with their tag because the kit removes them.
    expect(await count('peopleUserTag')).toBe(1)
  })

  it('never gives an invite code more uses than it has, also at once', async () => {
    const { client, people, inHost } = setup()
    const { code, inviteCode } = (await client.createInviteCode({ maxUses: 2 })).data!
    const { inviteCodes } = people.service
    const claim = (who: string) => ({ code, requestId: `request-${who}`, subject: who })

    const held = await Promise.all(
      ['ann', 'ben', 'cat', 'dan'].map((who) =>
        inHost((ctx) => inviteCodes.reserve(ctx, claim(who))).then(({ ok }) => ({ who, ok })),
      ),
    )
    const winners = held.filter(({ ok }) => ok).map(({ who }) => who)
    expect(winners).toHaveLength(2)

    const [kept, released] = winners
    expect(await inHost((ctx) => inviteCodes.commit(ctx, claim(kept!)))).toEqual({ ok: true })
    expect(await inHost((ctx) => inviteCodes.release(ctx, claim(released!)))).toEqual({
      released: true,
    })
    expect((await client.inviteCodes()).data!.inviteCodes).toMatchObject([
      { id: inviteCode.id, used: 1, held: 0, remaining: 1, status: 'active' },
    ])
    expect((await client.revokeInviteCode(inviteCode.id)).data).toEqual({ revoked: true })
    expect((await inHost((ctx) => inviteCodes.reserve(ctx, claim('eve')))).ok).toBe(false)
  })

  it('refuses a write on an invite code that another one got to first', async () => {
    const { client, inHost } = setup()
    const { id } = (await client.createInviteCode({ maxUses: 1 })).data!.inviteCode
    const components = componentsGeneric() as unknown as { adminKit: AdminKitComponent<'adminKit'> }
    const atomic = convexInviteCodeAtomic(createConvexComponentStore<Ctx>(components.adminKit))
    const write = () =>
      inHost((ctx) => atomic.compareAndSet(ctx, { id, version: 1, values: { label: 'x' } }))
    expect(await write()).toBe(true)
    expect(await write()).toBe(false)
  })

  /** One row of every kind about Mel, and a tag and a note of Bob's. */
  async function seed({ client, people, inHost, accounts }: ReturnType<typeof setup>) {
    const mel = accounts.get('mel')!
    accounts.delete('mel')
    await client.invite([mel.email])
    accounts.set('mel', mel)
    await inHost((ctx) => people.triggers.userSignedUp(ctx, { id: 'mel', email: mel.email }))
    const tag = (await client.createTag('Beta')).data!
    await client.assignTags([tag.id], ['mel', 'bob'])
    await client.createNote('mel', 'About Mel')
    await client.createNote('bob', 'About Bob')
  }

  it('exports an account', async () => {
    const harness = setup()
    const { client } = harness
    await seed(harness)
    const prepared = (await client.exportAccount('mel')).data!
    expect(prepared.complete).toBe(true)
    const archive = (await client.downloadExport(prepared.token)).data!
    expect(archive.modules.find((module) => module.id === 'people')!.records).toMatchObject({
      tags: ['Beta'],
      invitations: [{ email: 'mel@example.com', status: 'accepted' }],
    })
    expect(JSON.stringify(archive)).not.toContain('About Mel')
  })

  it('deletes an account, and resumes a deletion that stopped', async () => {
    const harness = setup()
    const { client, count, accounts, failDeletion } = harness
    await seed(harness)

    failDeletion(true)
    const stopped = (await client.deleteAccount('mel', 'mel@example.com')).data!
    expect(stopped).toMatchObject({ status: 'incomplete', stage: 'account' })
    expect((await client.deletions()).data!.deletions).toHaveLength(1)

    failDeletion(false)
    expect((await client.deleteAccount('mel', 'mel@example.com')).data).toMatchObject({
      operationId: stopped.operationId,
      status: 'completed',
    })
    expect(accounts.has('mel')).toBe(false)
    expect((await client.deletions()).data!.deletions).toEqual([])
    expect(await count('peopleInvitation')).toBe(0)
    // Bob's stay.
    expect(await count('peopleUserTag')).toBe(1)
    expect((await client.notes('bob')).data!.total).toBe(1)
  })

  it('purges an account the host deletes itself', async () => {
    const harness = setup()
    const { client, people, inHost, count } = harness
    await seed(harness)
    await inHost((ctx) => people.api.purgeUser(ctx, { userId: 'mel' }))
    expect(await count('peopleInvitation')).toBe(0)
    expect(await count('peopleUserTag')).toBe(1)
    expect(await count('peopleNote')).toBe(1)
    expect((await client.notes('bob')).data!.total).toBe(1)
  })
})
