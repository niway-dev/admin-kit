// Internal notes on a person: what the team tells each other about an account.
// They are read only through their own routes, never with the account, its
// history or an export.

import {
  type DirectoryUser,
  type HostAdapter,
  type HostUser,
  KitError,
  OPERATION_DENIED,
} from '@admin-kit/core'
import { NOTE_MODEL, type NoteRow } from './model'
import type { ActivityActor } from './service'

export const DEFAULT_NOTE_PAGE = 20
export const MAX_NOTE_PAGE = 100

/** What the caller may do with notes they may already read. */
export type NoteRights = { write: boolean; moderate: boolean }

export type PeopleNote = NoteRow & {
  /** Looked up now. `null` when the author cannot be named, e.g. they left. */
  author: ActivityActor | null
  /** Only an author edits their own words. */
  canEdit: boolean
  canDelete: boolean
}

export type PeopleNotes = { notes: PeopleNote[]; total: number }

type NoteRef = { userId: string; id: string; version: number }

const denied = () =>
  new KitError('FORBIDDEN', OPERATION_DENIED, 'Your role does not allow this operation')
const notFound = () => new KitError('NOT_FOUND', 'NOTE_NOT_FOUND', 'Note not found')
const conflict = () =>
  new KitError('CONFLICT', 'NOTE_CONFLICT', 'The note changed since you opened it')

/** One note of one account: an id from another account finds nothing. */
const noteOf = (userId: string, id: string) => [
  { field: 'id', value: id },
  { field: 'userId', value: userId },
]

export function createNoteService<Ctx>({
  host,
  lookupUsers,
  actorsOf,
}: {
  host: HostAdapter<Ctx>
  lookupUsers: (ctx: Ctx, ids: readonly string[]) => Promise<{ users: DirectoryUser[] }>
  actorsOf: (ctx: Ctx, ids: string[]) => Promise<ReadonlyMap<string, ActivityActor>>
}) {
  const store = (ctx: Ctx) => host.store<NoteRow>(ctx, NOTE_MODEL)
  async function assertUser(ctx: Ctx, userId: string) {
    const { users } = await lookupUsers(ctx, [userId])
    if (!users.some((user) => user.id === userId)) {
      throw new KitError('NOT_FOUND', 'USER_NOT_FOUND', 'User not found')
    }
  }

  async function view(ctx: Ctx, rows: NoteRow[], actor: HostUser, rights: NoteRights) {
    const authors = await actorsOf(ctx, [...new Set(rows.map((row) => row.authorId))])
    return rows.map((row): PeopleNote => {
      const own = row.authorId === actor.id
      return {
        id: row.id,
        userId: row.userId,
        authorId: row.authorId,
        body: row.body,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        version: Number(row.version),
        author: authors.get(row.authorId) ?? null,
        canEdit: own && rights.write,
        canDelete: (own && rights.write) || rights.moderate,
      }
    })
  }

  async function list(
    ctx: Ctx,
    query: { userId: string; limit?: number; offset?: number },
    actor: HostUser,
    rights: NoteRights,
  ): Promise<PeopleNotes> {
    await assertUser(ctx, query.userId)
    const where = [{ field: 'userId', value: query.userId }]
    const [rows, total] = await Promise.all([
      store(ctx).findMany({
        where,
        sortBy: { field: 'createdAt', direction: 'desc' },
        limit: query.limit ?? DEFAULT_NOTE_PAGE,
        offset: query.offset ?? 0,
      }),
      store(ctx).count(where),
    ])
    return { notes: await view(ctx, rows, actor, rights), total }
  }

  async function create(
    ctx: Ctx,
    input: { userId: string; body: string },
    actor: HostUser,
    rights: NoteRights,
  ): Promise<PeopleNote> {
    if (!rights.write) throw denied()
    await assertUser(ctx, input.userId)
    const now = new Date()
    const row = await store(ctx).create({
      userId: input.userId,
      authorId: actor.id,
      body: input.body,
      createdAt: now,
      updatedAt: now,
      version: 1,
    })
    return (await view(ctx, [row], actor, rights))[0]!
  }

  async function update(
    ctx: Ctx,
    input: NoteRef & { body: string },
    actor: HostUser,
    rights: NoteRights,
  ): Promise<PeopleNote> {
    if (!rights.write) throw denied()
    await assertUser(ctx, input.userId)
    const where = noteOf(input.userId, input.id)
    const existing = await store(ctx).findOne(where)
    if (!existing) throw notFound()
    if (existing.authorId !== actor.id) {
      throw new KitError('FORBIDDEN', 'NOT_NOTE_AUTHOR', 'Only its author can edit a note')
    }
    const values = { body: input.body, updatedAt: new Date(), version: input.version + 1 }
    // The version in `where` is what stops two edits overwriting each other.
    const changed = await store(ctx).updateWhere(
      [...where, { field: 'version', value: input.version }],
      values,
    )
    if (changed !== 1) throw (await store(ctx).findOne(where)) ? conflict() : notFound()
    return (await view(ctx, [{ ...existing, ...values }], actor, rights))[0]!
  }

  /** Deleting a note that is already gone is not an error: `deleted` is false. */
  async function remove(ctx: Ctx, input: NoteRef, actor: HostUser, rights: NoteRights) {
    if (!rights.write && !rights.moderate) throw denied()
    await assertUser(ctx, input.userId)
    const where = noteOf(input.userId, input.id)
    const existing = await store(ctx).findOne(where)
    if (!existing) return { deleted: false }
    if (!rights.moderate && existing.authorId !== actor.id) throw denied()
    const removed = await store(ctx).deleteWhere([
      ...where,
      { field: 'version', value: input.version },
    ])
    if (removed === 1) return { deleted: true }
    if (await store(ctx).findOne(where)) throw conflict()
    return { deleted: false }
  }

  return { list, create, update, remove }
}
