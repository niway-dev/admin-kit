import {
  type Filter,
  type HostAdapter,
  type HostUser,
  type RecordStore,
  KitError,
} from '@admin-kit/core'
import {
  FEEDBACK_ITEM_MODEL,
  FEEDBACK_VOTE_MODEL,
  type FeedbackCoreOptions,
  type FeedbackItemRow,
  type FeedbackStatus,
  type FeedbackVoteRow,
  resolveCategories,
} from './model'

export const PUBLIC_DEFAULT_LIMIT = 20
export const PUBLIC_MAX_LIMIT = 50
export const DEFAULT_LIMIT = 25
export const MAX_LIMIT = 100

/** One published idea as anyone may see it: approved wording and a total, no people. */
export type PublicFeedbackItem = {
  id: string
  title: string
  body: string
  category: string | null
  status: FeedbackStatus
  votes: number
  /** Whether the caller voted for it; `false` when signed out. */
  voted: boolean
}

/** One item as a moderator sees it. */
export type AdminFeedbackItem = Omit<FeedbackItemRow, 'userId'> & {
  votes: number
  submitter: { id: string; email: string | null; name: string | null }
}

export type FeedbackListQuery = {
  status?: FeedbackStatus
  category?: string
  limit?: number
  offset?: number
}

export type FeedbackAdminQuery = FeedbackListQuery & { visibility?: 'published' | 'private' }

export type FeedbackSubmission = {
  title: string
  body: string
  category?: string
  /** The honeypot value: any non-empty value marks the request as a bot. */
  honeypot?: string
}

export type FeedbackCounts = {
  total: number
  published: number
  /** Private and still `open`: nobody has looked at these yet. */
  unreviewed: number
}

export type ServiceConfig<Ctx> = FeedbackCoreOptions & { host: HostAdapter<Ctx> }

const notFound = () => new KitError('NOT_FOUND', 'FEEDBACK_NOT_FOUND', 'Feedback not found')

function filters({ status, category }: FeedbackListQuery): Filter[] {
  return [
    ...(status ? [{ field: 'status', value: status }] : []),
    ...(category ? [{ field: 'category', value: category }] : []),
  ]
}

export function createFeedbackService<Ctx>(config: ServiceConfig<Ctx>) {
  const { host } = config
  const categories = resolveCategories(config.categories)
  const items = (ctx: Ctx): RecordStore<FeedbackItemRow> =>
    host.store<FeedbackItemRow>(ctx, FEEDBACK_ITEM_MODEL)
  const votes = (ctx: Ctx): RecordStore<FeedbackVoteRow> =>
    host.store<FeedbackVoteRow>(ctx, FEEDBACK_VOTE_MODEL)

  const countVotes = (ctx: Ctx, itemId: string) =>
    votes(ctx).count([{ field: 'itemId', value: itemId }])

  async function find(ctx: Ctx, id: string) {
    const item = await items(ctx).findOne([{ field: 'id', value: id }])
    if (!item) throw notFound()
    return item
  }

  async function forAdmin(ctx: Ctx, rows: FeedbackItemRow[]): Promise<AdminFeedbackItem[]> {
    const ids = [...new Set(rows.map((row) => row.userId))]
    const users = ids.length > 0 ? ((await host.findUsersByIds?.(ctx, ids)) ?? []) : []
    const byId = new Map(users.map((user) => [user.id, user]))
    return Promise.all(
      rows.map(async ({ userId, ...row }) => {
        const user = byId.get(userId)
        return {
          ...row,
          // Some hosts read a boolean column back as 0 or 1.
          published: Boolean(row.published),
          votes: await countVotes(ctx, row.id),
          submitter: { id: userId, email: user?.email ?? null, name: user?.name ?? null },
        }
      }),
    )
  }

  async function change(ctx: Ctx, id: string, patch: Partial<FeedbackItemRow>) {
    const changed = await items(ctx).updateWhere([{ field: 'id', value: id }], {
      ...patch,
      updatedAt: new Date(),
    })
    if (changed === 0) throw notFound()
    const [item] = await forAdmin(ctx, [await find(ctx, id)])
    return item!
  }

  return {
    categories,

    async submit(ctx: Ctx, user: HostUser, input: FeedbackSubmission): Promise<{ ok: true }> {
      // Same answer as a stored one, so a bot learns nothing.
      if (input.honeypot) return { ok: true }
      const category = input.category || null
      if (category && !categories.includes(category)) {
        throw new KitError('BAD_REQUEST', 'INVALID_CATEGORY', 'Pick one of the listed categories')
      }
      await items(ctx).create({
        userId: user.id,
        title: input.title,
        body: input.body,
        category,
        status: 'open',
        published: false,
      })
      return { ok: true }
    },

    async listPublic(ctx: Ctx, user: HostUser | null, query: FeedbackListQuery) {
      const limit = query.limit ?? PUBLIC_DEFAULT_LIMIT
      const offset = query.offset ?? 0
      const where: Filter[] = [{ field: 'published', value: true }, ...filters(query)]
      const [rows, total] = await Promise.all([
        items(ctx).findMany({
          where,
          sortBy: { field: 'publishedAt', direction: 'desc' },
          limit,
          offset,
        }),
        items(ctx).count(where),
      ])
      const mine =
        user && rows.length > 0
          ? await votes(ctx).findMany({
              where: [
                { field: 'userId', value: user.id },
                { field: 'itemId', operator: 'in', value: rows.map((row) => row.id) },
              ],
              limit: rows.length,
            })
          : []
      const voted = new Set(mine.map((vote) => vote.itemId))
      // Built field by field: a column added to the model stays private until listed here.
      const listed: PublicFeedbackItem[] = await Promise.all(
        rows.map(async (row) => ({
          id: row.id,
          title: row.publicTitle ?? '',
          body: row.publicBody ?? '',
          category: row.category ?? null,
          status: row.status,
          votes: await countVotes(ctx, row.id),
          voted: voted.has(row.id),
        })),
      )
      return { items: listed, total, limit, offset, categories, signedIn: user !== null }
    },

    /**
     * Sets the caller's vote to `voted`, never flips it, so a retried request
     * changes nothing.
     */
    async vote(ctx: Ctx, user: HostUser, input: { itemId: string; voted: boolean }) {
      const item = await items(ctx).findOne([{ field: 'id', value: input.itemId }])
      // A private item answers like a missing one.
      if (!item || !item.published) throw notFound()
      if (item.status === 'closed') {
        throw new KitError('CONFLICT', 'FEEDBACK_CLOSED', 'Voting on this idea is closed')
      }
      const voteKey = `${item.id}:${user.id}`
      const byKey: Filter[] = [{ field: 'voteKey', value: voteKey }]
      if (!input.voted) await votes(ctx).deleteWhere(byKey)
      else if (!(await votes(ctx).findOne(byKey))) {
        try {
          await votes(ctx).create({ itemId: item.id, userId: user.id, voteKey })
        } catch (error) {
          // A concurrent request won the unique key: the wanted state holds.
          if (!(await votes(ctx).findOne(byKey))) throw error
        }
      }
      return { itemId: item.id, voted: input.voted, votes: await countVotes(ctx, item.id) }
    },

    async counts(ctx: Ctx): Promise<FeedbackCounts> {
      const [total, published, unreviewed] = await Promise.all([
        items(ctx).count(),
        items(ctx).count([{ field: 'published', value: true }]),
        items(ctx).count([
          { field: 'published', value: false },
          { field: 'status', value: 'open' },
        ]),
      ])
      return { total, published, unreviewed }
    },

    async list(ctx: Ctx, query: FeedbackAdminQuery) {
      const limit = query.limit ?? DEFAULT_LIMIT
      const offset = query.offset ?? 0
      const where: Filter[] = [
        ...filters(query),
        ...(query.visibility
          ? [{ field: 'published', value: query.visibility === 'published' }]
          : []),
      ]
      const [rows, total] = await Promise.all([
        items(ctx).findMany({
          where,
          sortBy: { field: 'createdAt', direction: 'desc' },
          limit,
          offset,
        }),
        items(ctx).count(where),
      ])
      return { items: await forAdmin(ctx, rows), total, limit, offset }
    },

    /** Shows the item with this wording; calling it again replaces the wording. */
    async publish(ctx: Ctx, input: { id: string; title: string; body: string }) {
      const item = await find(ctx, input.id)
      return change(ctx, item.id, {
        published: true,
        publicTitle: input.title,
        publicBody: input.body,
        publishedAt: item.publishedAt ?? new Date(),
      })
    },

    /** Hides the item. The approved wording and the votes are kept. */
    unpublish(ctx: Ctx, id: string) {
      return change(ctx, id, { published: false })
    },

    setStatus(ctx: Ctx, input: { id: string; status: FeedbackStatus }) {
      return change(ctx, input.id, { status: input.status })
    },
  }
}

export type FeedbackService<Ctx = unknown> = ReturnType<typeof createFeedbackService<Ctx>>
