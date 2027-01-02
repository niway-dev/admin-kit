// Tags on people and saved segments (`tags: true`). Filtering happens before
// paging and reads at most `SEGMENT_LIMIT` people: past it the result says it is
// incomplete, and nothing that acts on a whole audience will run on it.

import {
  type DirectoryUser,
  type HostAdapter,
  type RecordStore,
  type UserDirectoryPort,
  type UserStatus,
  KitError,
} from '@admin-kit/core'
import {
  MAX_FILTER_TAGS,
  MAX_SEGMENTS,
  MAX_TAGS,
  SEGMENT_LIMIT,
  SEGMENT_MODEL,
  TAG_MODEL,
  USER_TAG_MODEL,
  type SegmentRow,
  type TagRow,
  type UserTagRow,
} from './model'

/** Ids asked for in one `in` query. */
const CHUNK = 100
/** Memberships read at a time. */
const PAGE = 1000
const DIRECTORY_PAGE = 200
const DIRECTORY_PAGES = 25

export type Tag = { id: string; name: string }

export type Segment = {
  id: string
  name: string
  status: UserStatus | 'all'
  search: string
  /** May name a tag that was deleted since: such a segment matches nobody. */
  tagIds: string[]
}

export type AudienceFilter = {
  status?: UserStatus | 'all'
  search?: string
  tagIds?: readonly string[]
}

export type Audience = {
  /** Newest account first. */
  users: DirectoryUser[]
  /** There may be more matches than these. */
  incomplete: boolean
}

export type SegmentInput = {
  name: string
  status: UserStatus | 'all'
  search: string
  tagIds: string[]
}

export type TagAssignResult = {
  /** Memberships written now. */
  assigned: number
  /** Memberships that were there before. */
  already: number
  /** User ids no account answers to. */
  notFound: string[]
}

const chunks = <T>(items: readonly T[], size = CHUNK): T[][] => {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

const membershipKey = (tagId: string, userId: string) => `${tagId}:${userId}`

const cleanName = (name: string) => name.trim().replace(/\s+/g, ' ')

/** The tag ids of a comma-separated query value, without blanks or repeats. */
export function parseTagIds(value: string | undefined): string[] {
  const ids = [...new Set((value ?? '').split(',').map((id) => id.trim()))].filter(Boolean)
  if (ids.length > MAX_FILTER_TAGS) {
    throw new KitError(
      'BAD_REQUEST',
      'TOO_MANY_TAGS',
      `A filter takes at most ${MAX_FILTER_TAGS} tags`,
    )
  }
  return ids
}

function storedTagIds(value: string): string[] | null {
  try {
    const parsed: unknown = JSON.parse(value)
    return Array.isArray(parsed) && parsed.every((id) => typeof id === 'string') ? parsed : null
  } catch {
    return null
  }
}

const toTag = ({ id, name }: TagRow): Tag => ({ id, name })

function toSegment(row: SegmentRow): Segment {
  return {
    id: row.id,
    name: row.name,
    status: row.status as Segment['status'],
    search: row.search ?? '',
    // Unreadable ids must not widen the segment: an id no tag has matches nobody.
    tagIds: storedTagIds(row.tagIds) ?? ['unreadable'],
  }
}

function matches(user: DirectoryUser, { status, search }: AudienceFilter) {
  if (status && status !== 'all' && user.status !== status) return false
  const wanted = search?.trim().toLowerCase()
  if (!wanted) return true
  return [user.email, user.name].some((value) => value?.toLowerCase().includes(wanted))
}

export type AudienceConfig<Ctx> = {
  host: HostAdapter<Ctx>
  directory: UserDirectoryPort<Ctx>
  /** The accounts behind these ids, and whether every one of them was looked for. */
  lookupUsers: (
    ctx: Ctx,
    ids: readonly string[],
  ) => Promise<{ users: DirectoryUser[]; complete: boolean }>
}

export function createAudienceService<Ctx>(config: AudienceConfig<Ctx>) {
  const { host, directory, lookupUsers } = config
  const tags = (ctx: Ctx): RecordStore<TagRow> => host.store<TagRow>(ctx, TAG_MODEL)
  const memberships = (ctx: Ctx): RecordStore<UserTagRow> =>
    host.store<UserTagRow>(ctx, USER_TAG_MODEL)
  const segments = (ctx: Ctx): RecordStore<SegmentRow> => host.store<SegmentRow>(ctx, SEGMENT_MODEL)

  async function listTags(ctx: Ctx): Promise<Tag[]> {
    const rows = await tags(ctx).findMany({
      sortBy: { field: 'nameKey', direction: 'asc' },
      limit: MAX_TAGS,
    })
    return rows.map(toTag)
  }

  /** The ids among these that name a tag. */
  async function existingTagIds(ctx: Ctx, ids: readonly string[]): Promise<Set<string>> {
    const found = new Set<string>()
    for (const batch of chunks(ids)) {
      const rows = await tags(ctx).findMany({
        where: [{ field: 'id', operator: 'in', value: batch }],
        limit: batch.length,
      })
      for (const row of rows) found.add(row.id)
    }
    return found
  }

  async function requireTags(ctx: Ctx, ids: readonly string[]) {
    const found = await existingTagIds(ctx, ids)
    if (ids.some((id) => !found.has(id))) {
      throw new KitError('NOT_FOUND', 'TAG_NOT_FOUND', 'Tag not found')
    }
  }

  const tagExists = (name: string) =>
    new KitError('CONFLICT', 'TAG_EXISTS', `A tag named "${name}" already exists`)

  async function createTag(ctx: Ctx, input: string): Promise<Tag> {
    const name = cleanName(input)
    const nameKey = name.toLowerCase()
    const store = tags(ctx)
    if (await store.findOne([{ field: 'nameKey', value: nameKey }])) throw tagExists(name)
    if ((await store.count()) >= MAX_TAGS) {
      throw new KitError('BAD_REQUEST', 'TOO_MANY_TAGS', `There can be ${MAX_TAGS} tags`)
    }
    try {
      return toTag(await store.create({ name, nameKey, createdAt: new Date() }))
    } catch (error) {
      // The unique name: a concurrent request created it first.
      if (await store.findOne([{ field: 'nameKey', value: nameKey }])) throw tagExists(name)
      throw error
    }
  }

  async function renameTag(ctx: Ctx, id: string, input: string): Promise<Tag> {
    const name = cleanName(input)
    const nameKey = name.toLowerCase()
    const store = tags(ctx)
    const other = await store.findOne([{ field: 'nameKey', value: nameKey }])
    if (other && other.id !== id) throw tagExists(name)
    let updated: number
    try {
      updated = await store.updateWhere([{ field: 'id', value: id }], { name, nameKey })
    } catch (error) {
      // The unique name: a concurrent request took it first.
      const taken = await store.findOne([{ field: 'nameKey', value: nameKey }])
      if (taken && taken.id !== id) throw tagExists(name)
      throw error
    }
    if (updated === 0) throw new KitError('NOT_FOUND', 'TAG_NOT_FOUND', 'Tag not found')
    return { id, name }
  }

  /** Segments keep the id, so one that required this tag now matches nobody. */
  async function deleteTag(ctx: Ctx, id: string) {
    const deleted = (await tags(ctx).deleteWhere([{ field: 'id', value: id }])) > 0
    // Cleanup only: a membership of a missing tag counts for nothing.
    try {
      await memberships(ctx).deleteWhere([{ field: 'tagId', value: id }])
    } catch (error) {
      host.logger(ctx).error('admin-kit: could not remove the memberships of a deleted tag', error)
    }
    return { deleted }
  }

  /** The memberships matching `where`, read whole. */
  async function allMemberships(ctx: Ctx, where: Parameters<RecordStore<UserTagRow>['count']>[0]) {
    const rows: UserTagRow[] = []
    for (let offset = 0; ; offset += PAGE) {
      const page = await memberships(ctx).findMany({
        where: where ?? [],
        sortBy: { field: 'membershipKey', direction: 'asc' },
        limit: PAGE,
        offset,
      })
      rows.push(...page)
      if (page.length < PAGE) return rows
    }
  }

  /** The tags of each of these people, deleted tags left out. */
  async function tagsOf(ctx: Ctx, userIds: readonly string[]) {
    const byUser = new Map<string, string[]>()
    if (userIds.length === 0) return byUser
    const known = new Set((await listTags(ctx)).map((tag) => tag.id))
    for (const batch of chunks(userIds)) {
      for (const row of await allMemberships(ctx, [
        { field: 'userId', operator: 'in', value: batch },
      ])) {
        if (!known.has(row.tagId)) continue
        byUser.set(row.userId, [...(byUser.get(row.userId) ?? []), row.tagId])
      }
    }
    return byUser
  }

  async function assign(
    ctx: Ctx,
    tagIds: readonly string[],
    userIds: readonly string[],
  ): Promise<TagAssignResult> {
    const wantedTags = [...new Set(tagIds)]
    const wantedUsers = [...new Set(userIds)]
    await requireTags(ctx, wantedTags)
    const { users } = await lookupUsers(ctx, wantedUsers)
    const known = new Set(users.map((user) => user.id))
    const result: TagAssignResult = {
      assigned: 0,
      already: 0,
      notFound: wantedUsers.filter((id) => !known.has(id)),
    }
    const store = memberships(ctx)
    const targets = wantedUsers.filter((id) => known.has(id))
    const existing = new Set<string>()
    for (const batch of chunks(targets)) {
      for (const row of await allMemberships(ctx, [
        { field: 'userId', operator: 'in', value: batch },
        { field: 'tagId', operator: 'in', value: wantedTags },
      ])) {
        existing.add(row.membershipKey)
      }
    }
    for (const tagId of wantedTags) {
      for (const userId of targets) {
        const key = membershipKey(tagId, userId)
        if (existing.has(key)) {
          result.already++
          continue
        }
        try {
          await store.create({ tagId, userId, membershipKey: key, createdAt: new Date() })
          result.assigned++
        } catch (error) {
          // The unique pair: a concurrent request assigned it first.
          if (!(await store.findOne([{ field: 'membershipKey', value: key }]))) throw error
          result.already++
        }
      }
    }
    return result
  }

  async function unassign(ctx: Ctx, tagIds: readonly string[], userIds: readonly string[]) {
    let removed = 0
    for (const tagId of new Set(tagIds)) {
      for (const batch of chunks([...new Set(userIds)])) {
        removed += await memberships(ctx).deleteWhere([
          { field: 'tagId', value: tagId },
          { field: 'userId', operator: 'in', value: batch },
        ])
      }
    }
    return { removed }
  }

  /** Everyone holding every one of these tags. */
  async function taggedWith(ctx: Ctx, tagIds: readonly string[]) {
    const none = { ids: [] as string[], incomplete: false }
    const found = await existingTagIds(ctx, tagIds)
    // A missing tag has no members, so nobody holds every tag.
    if (tagIds.some((id) => !found.has(id))) return none
    const sized = await Promise.all(
      tagIds.map(async (id) => ({
        id,
        size: await memberships(ctx).count([{ field: 'tagId', value: id }]),
      })),
    )
    // The smallest tag is the one to start from: the answer cannot be larger.
    const [first, ...rest] = sized.sort((a, b) => a.size - b.size)
    if (!first) return none
    const rows = await memberships(ctx).findMany({
      where: [{ field: 'tagId', value: first.id }],
      sortBy: { field: 'membershipKey', direction: 'asc' },
      // One past the limit: a member added since the count must not go unnoticed.
      limit: SEGMENT_LIMIT + 1,
    })
    let ids = rows.slice(0, SEGMENT_LIMIT).map((row) => row.userId)
    for (const { id: tagId } of rest) {
      const kept: string[] = []
      for (const batch of chunks(ids)) {
        const held = await memberships(ctx).findMany({
          where: [
            { field: 'tagId', value: tagId },
            { field: 'userId', operator: 'in', value: batch },
          ],
          limit: batch.length,
        })
        kept.push(...held.map((row) => row.userId))
      }
      ids = kept
    }
    return { ids, incomplete: rows.length > SEGMENT_LIMIT }
  }

  /** Everyone the directory lists for this status and search, up to the limit. */
  async function fromDirectory(ctx: Ctx, filter: AudienceFilter): Promise<Audience> {
    const byId = new Map<string, DirectoryUser>()
    let offset = 0
    let cursor: string | undefined
    let more = true
    for (let page = 0; more && page < DIRECTORY_PAGES && byId.size <= SEGMENT_LIMIT; page++) {
      const result = await directory.listUsers(ctx, {
        limit: DIRECTORY_PAGE,
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.search ? { search: filter.search } : {}),
        ...(cursor ? { cursor } : { offset }),
      })
      for (const user of result.users) byId.set(user.id, user)
      offset += result.users.length
      cursor = result.nextCursor ?? undefined
      more =
        result.users.length > 0 &&
        (cursor !== undefined || (result.total !== undefined && offset < result.total))
    }
    return {
      users: [...byId.values()].slice(0, SEGMENT_LIMIT),
      incomplete: more || byId.size > SEGMENT_LIMIT,
    }
  }

  async function resolve(ctx: Ctx, filter: AudienceFilter): Promise<Audience> {
    const tagIds = [...new Set(filter.tagIds ?? [])]
    if (tagIds.length === 0) return fromDirectory(ctx, filter)
    const tagged = await taggedWith(ctx, tagIds)
    const found = await lookupUsers(ctx, tagged.ids)
    return {
      users: found.users
        .filter((user) => matches(user, filter))
        .sort(
          (a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime() ||
            a.id.localeCompare(b.id),
        ),
      incomplete: tagged.incomplete || !found.complete,
    }
  }

  /** The ids an action on a whole audience runs on. Refused unless they are all of it. */
  async function targets(ctx: Ctx, filter: AudienceFilter) {
    const { users, incomplete } = await resolve(ctx, filter)
    if (incomplete) {
      throw new KitError(
        'CONFLICT',
        'INCOMPLETE_RESULTS',
        `This filter matches more people than can be read at once (${SEGMENT_LIMIT}). Narrow it.`,
      )
    }
    return {
      userIds: users.map((user) => user.id),
      /** Who each id is, for the confirmation and its results. */
      people: users.map(({ id, name, email }) => ({ id, name, email })),
      total: users.length,
    }
  }

  async function listSegments(ctx: Ctx): Promise<Segment[]> {
    const rows = await segments(ctx).findMany({
      sortBy: { field: 'nameKey', direction: 'asc' },
      limit: MAX_SEGMENTS,
    })
    return rows.map(toSegment)
  }

  const segmentExists = (name: string) =>
    new KitError('CONFLICT', 'SEGMENT_EXISTS', `A segment named "${name}" already exists`)

  function segmentValues(input: SegmentInput) {
    const name = cleanName(input.name)
    return {
      name,
      nameKey: name.toLowerCase(),
      status: input.status,
      search: input.search.trim() || null,
      tagIds: JSON.stringify([...new Set(input.tagIds)]),
    }
  }

  async function createSegment(ctx: Ctx, input: SegmentInput): Promise<Segment> {
    const values = segmentValues(input)
    await requireTags(ctx, input.tagIds)
    const store = segments(ctx)
    const taken = () => store.findOne([{ field: 'nameKey', value: values.nameKey }])
    if (await taken()) throw segmentExists(values.name)
    if ((await store.count()) >= MAX_SEGMENTS) {
      throw new KitError(
        'BAD_REQUEST',
        'TOO_MANY_SEGMENTS',
        `There can be ${MAX_SEGMENTS} segments`,
      )
    }
    try {
      return toSegment(await store.create({ ...values, createdAt: new Date() }))
    } catch (error) {
      if (await taken()) throw segmentExists(values.name)
      throw error
    }
  }

  async function updateSegment(ctx: Ctx, id: string, input: SegmentInput): Promise<Segment> {
    const store = segments(ctx)
    const notFound = () => new KitError('NOT_FOUND', 'SEGMENT_NOT_FOUND', 'Segment not found')
    const existing = await store.findOne([{ field: 'id', value: id }])
    if (!existing) throw notFound()
    const values = segmentValues(input)
    // A tag deleted since may stay, so the segment can still be renamed.
    const held = new Set(toSegment(existing).tagIds)
    await requireTags(
      ctx,
      input.tagIds.filter((tagId) => !held.has(tagId)),
    )
    const other = await store.findOne([{ field: 'nameKey', value: values.nameKey }])
    if (other && other.id !== id) throw segmentExists(values.name)
    let updated: number
    try {
      updated = await store.updateWhere([{ field: 'id', value: id }], values)
    } catch (error) {
      // The unique name: a concurrent request took it first.
      const taken = await store.findOne([{ field: 'nameKey', value: values.nameKey }])
      if (taken && taken.id !== id) throw segmentExists(values.name)
      throw error
    }
    if (updated === 0) throw notFound()
    return toSegment({ ...existing, ...values })
  }

  /** The saved filter with this id, or null. */
  async function getSegment(ctx: Ctx, id: string): Promise<Segment | null> {
    const row = await segments(ctx).findOne([{ field: 'id', value: id }])
    return row ? toSegment(row) : null
  }

  async function deleteSegment(ctx: Ctx, id: string) {
    return { deleted: (await segments(ctx).deleteWhere([{ field: 'id', value: id }])) > 0 }
  }

  /** Whether this account holds every one of these tags. False for none, or a deleted one. */
  async function hasAllTags(ctx: Ctx, userId: string, tagIds: readonly string[]) {
    if (tagIds.length === 0) return false
    const found = await existingTagIds(ctx, tagIds)
    for (const tagId of tagIds) {
      if (!found.has(tagId)) return false
      const key = membershipKey(tagId, userId)
      if (!(await memberships(ctx).findOne([{ field: 'membershipKey', value: key }]))) return false
    }
    return true
  }

  /**
   * Whether this account is in the saved segment now. It fails closed: a missing
   * segment, a deleted tag or an account that cannot be found is `false`.
   */
  async function isInSegment(ctx: Ctx, userId: string, segmentId: string): Promise<boolean> {
    const row = await segments(ctx).findOne([{ field: 'id', value: segmentId }])
    if (!row) return false
    const segment = toSegment(row)
    if (segment.tagIds.length > 0 && !(await hasAllTags(ctx, userId, segment.tagIds))) return false
    const { users } = await lookupUsers(ctx, [userId])
    const user = users.find((candidate) => candidate.id === userId)
    return user !== undefined && matches(user, segment)
  }

  return {
    listTags,
    createTag,
    renameTag,
    deleteTag,
    tagsOf,
    assign,
    unassign,
    resolve,
    targets,
    listSegments,
    getSegment,
    createSegment,
    updateSegment,
    deleteSegment,
    isInSegment,
  }
}

export type AudienceService<Ctx> = ReturnType<typeof createAudienceService<Ctx>>
