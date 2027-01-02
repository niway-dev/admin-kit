import { type HostAdapter, type HostUser, type RecordStore, KitError } from '@admin-kit/core'
import {
  BANNER_MODEL,
  DISMISSAL_MODEL,
  LAST_INSTANT,
  MAX_BANNERS,
  MAX_PUBLISHED,
  bannerContentSchema,
  coversPath,
  normalizePath,
  type BannerContent,
  type BannerRow,
  type BannerState,
  type BannerStatus,
  type DismissalRow,
} from './model'

/**
 * What banners reads from an installed People add-on with tags. Described here,
 * not imported, so banners never depends on People.
 */
export type SegmentSource<Ctx> = {
  getSegment(ctx: Ctx, id: string): Promise<{ search: string } | null>
  isInSegment(ctx: Ctx, userId: string, segmentId: string): Promise<boolean>
}

export type ListedBanner = {
  id: string
  state: BannerState
  status: BannerStatus
  revision: number
  version: number
  /** Null when the stored draft can no longer be read: rewrite, withdraw or archive it. */
  draft: BannerContent | null
  /** What people see now, or saw last. Null before the first publication. */
  published: BannerContent | null
  hasUnpublishedChanges: boolean
  publishedAt: Date | null
  updatedAt: Date
}

/** A banner as the people who see it get it: nothing about who else does. */
export type ActiveBanner = Pick<BannerContent, 'title' | 'body' | 'cta' | 'tone' | 'endsAt'> & {
  id: string
  revision: number
}

/** The `liveUntil` of a banner with no end. */
const NO_END = new Date(LAST_INSTANT)
const LIVE_STATES: BannerState[] = ['draft', 'published', 'withdrawn']

function readContent(value: string): BannerContent | null {
  try {
    const parsed = bannerContentSchema.safeParse(JSON.parse(value))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

const dismissalKey = (bannerId: string, revision: number, userId: string) =>
  `${bannerId}:${revision}:${userId}`

const notFound = () => new KitError('NOT_FOUND', 'BANNER_NOT_FOUND', 'Banner not found')
const changed = () =>
  new KitError('CONFLICT', 'BANNER_CHANGED', 'This banner changed since you opened it')

export function createBannersService<Ctx>(config: {
  host: HostAdapter<Ctx>
  segments: () => SegmentSource<Ctx> | null
}) {
  const { host } = config
  const banners = (ctx: Ctx): RecordStore<BannerRow> => host.store<BannerRow>(ctx, BANNER_MODEL)
  const dismissals = (ctx: Ctx): RecordStore<DismissalRow> =>
    host.store<DismissalRow>(ctx, DISMISSAL_MODEL)

  /** Published and not over yet. */
  const current = (now: Date) => [
    { field: 'state', value: 'published' },
    { field: 'liveUntil', operator: 'gt' as const, value: now },
  ]

  function statusOf(row: BannerRow, published: BannerContent | null, now: Date): BannerStatus {
    if (row.state !== 'published') return row.state
    if (published?.endsAt && Date.parse(published.endsAt) <= now.getTime()) return 'ended'
    if (published?.startsAt && Date.parse(published.startsAt) > now.getTime()) return 'scheduled'
    return 'live'
  }

  /** Every row is listed: an unreadable one still counts and may still be live. */
  function toListed(row: BannerRow, now: Date): ListedBanner {
    const draft = readContent(row.draft)
    const published = row.published ? readContent(row.published) : null
    return {
      id: row.id,
      state: row.state,
      status: statusOf(row, published, now),
      revision: row.revision,
      version: row.version,
      draft,
      published,
      hasUnpublishedChanges: published !== null && row.published !== row.draft,
      publishedAt: row.publishedAt ?? null,
      updatedAt: row.updatedAt,
    }
  }

  async function find(ctx: Ctx, id: string): Promise<BannerRow> {
    const row = await banners(ctx).findOne([{ field: 'id', value: id }])
    if (!row) throw notFound()
    return row
  }

  /** The row, if it is the version the operator saw and may still change. */
  async function editable(ctx: Ctx, id: string, version: number): Promise<BannerRow> {
    const row = await find(ctx, id)
    if (row.state === 'archived') {
      throw new KitError('CONFLICT', 'BANNER_ARCHIVED', 'This banner is archived')
    }
    if (row.version !== version) throw changed()
    return row
  }

  /** Writes only over the version read, so a concurrent write is never lost. */
  async function write(
    ctx: Ctx,
    row: BannerRow,
    patch: Partial<BannerRow>,
    actor: HostUser,
  ): Promise<ListedBanner> {
    const next = {
      ...patch,
      version: row.version + 1,
      updatedAt: new Date(),
      updatedBy: actor.id,
    }
    const count = await banners(ctx).updateWhere(
      [
        { field: 'id', value: row.id },
        { field: 'version', value: row.version },
      ],
      next,
    )
    if (count === 0) {
      await find(ctx, row.id)
      throw changed()
    }
    return toListed({ ...row, ...next }, new Date())
  }

  async function list(ctx: Ctx) {
    const rows = await banners(ctx).findMany({
      where: [{ field: 'state', operator: 'in', value: LIVE_STATES }],
      sortBy: { field: 'createdAt', direction: 'desc' },
      limit: MAX_BANNERS * 2,
    })
    const now = new Date()
    return {
      banners: rows.map((row) => toListed(row, now)),
      now,
    }
  }

  async function create(ctx: Ctx, content: BannerContent, actor: HostUser) {
    const store = banners(ctx)
    const count = await store.count([{ field: 'state', operator: 'in', value: LIVE_STATES }])
    if (count >= MAX_BANNERS) {
      throw new KitError(
        'BAD_REQUEST',
        'TOO_MANY_BANNERS',
        `There can be ${MAX_BANNERS} banners. Archive one first.`,
      )
    }
    const now = new Date()
    const row = await store.create({
      state: 'draft',
      draft: JSON.stringify(content),
      published: null,
      revision: 0,
      version: 1,
      liveUntil: null,
      publishedAt: null,
      createdAt: now,
      updatedAt: now,
      createdBy: actor.id,
      updatedBy: actor.id,
    })
    return toListed(row, now)
  }

  /** Changes the draft only: what people see stays until the next publication. */
  async function update(
    ctx: Ctx,
    input: { id: string; version: number; content: BannerContent },
    actor: HostUser,
  ) {
    const row = await editable(ctx, input.id, input.version)
    return write(ctx, row, { draft: JSON.stringify(input.content) }, actor)
  }

  async function assertTargetable(ctx: Ctx, segmentId: string) {
    const source = config.segments()
    if (!source) {
      throw new KitError(
        'BAD_REQUEST',
        'SEGMENTS_UNAVAILABLE',
        'Targeting a segment needs People with tags: true',
      )
    }
    const segment = await source.getSegment(ctx, segmentId)
    if (!segment) {
      throw new KitError('BAD_REQUEST', 'SEGMENT_NOT_FOUND', 'That segment no longer exists')
    }
    if (segment.search) {
      throw new KitError(
        'BAD_REQUEST',
        'SEGMENT_NOT_TARGETABLE',
        'A segment with a text search cannot target a banner: people choose their own name and email',
      )
    }
  }

  async function publish(ctx: Ctx, input: { id: string; version: number }, actor: HostUser) {
    const row = await editable(ctx, input.id, input.version)
    const content = readContent(row.draft)
    if (!content) {
      throw new KitError('BAD_REQUEST', 'INVALID_DRAFT', 'Save the draft again before publishing')
    }
    const now = new Date()
    const liveUntil = content.endsAt ? new Date(content.endsAt) : NO_END
    if (liveUntil.getTime() <= now.getTime()) {
      throw new KitError('BAD_REQUEST', 'ENDS_IN_PAST', 'The end is in the past')
    }
    if (content.segmentId) await assertTargetable(ctx, content.segmentId)
    const counted =
      row.state === 'published' && new Date(row.liveUntil ?? 0).getTime() > now.getTime()
    if (!counted && (await banners(ctx).count(current(now))) >= MAX_PUBLISHED) {
      throw new KitError(
        'BAD_REQUEST',
        'TOO_MANY_PUBLISHED',
        `There can be ${MAX_PUBLISHED} published banners. Withdraw one first.`,
      )
    }
    return write(
      ctx,
      row,
      {
        state: 'published',
        published: row.draft,
        revision: row.revision + 1,
        liveUntil,
        publishedAt: now,
      },
      actor,
    )
  }

  async function withdraw(ctx: Ctx, input: { id: string; version: number }, actor: HostUser) {
    const row = await editable(ctx, input.id, input.version)
    if (row.state !== 'published') {
      throw new KitError('CONFLICT', 'BANNER_NOT_PUBLISHED', 'This banner is not published')
    }
    return write(ctx, row, { state: 'withdrawn' }, actor)
  }

  async function archive(ctx: Ctx, input: { id: string; version: number }, actor: HostUser) {
    const row = await editable(ctx, input.id, input.version)
    return write(ctx, row, { state: 'archived' }, actor)
  }

  /** Whether the account is in each segment, asked once. Anything unsure is `false`. */
  function segmentChecks(ctx: Ctx, userId: string) {
    const answers = new Map<string, Promise<boolean>>()
    const ask = async (segmentId: string) => {
      const source = config.segments()
      if (!source) return false
      try {
        const segment = await source.getSegment(ctx, segmentId)
        // A text search matches names and emails the person chose (and may not own).
        if (!segment || segment.search) return false
        return (await source.isInSegment(ctx, userId, segmentId)) === true
      } catch (error) {
        host.logger(ctx).error('admin-kit: could not check a banner segment', error)
        return false
      }
    }
    return (segmentId: string) => {
      let answer = answers.get(segmentId)
      if (!answer) {
        answer = ask(segmentId)
        answers.set(segmentId, answer)
      }
      return answer
    }
  }

  /**
   * The banners this caller sees on this page now, highest priority first, and
   * when that answer next changes by itself.
   */
  async function active(ctx: Ctx, userId: string | null, rawPath: string) {
    const path = normalizePath(rawPath)
    if (!path) throw new KitError('BAD_REQUEST', 'INVALID_PATH', 'A path starts with one "/"')
    const now = new Date()
    const rows = await banners(ctx).findMany({
      where: current(now),
      sortBy: { field: 'createdAt', direction: 'desc' },
      limit: MAX_PUBLISHED * 2,
    })
    const inSegment = userId ? segmentChecks(ctx, userId) : null

    const targeted: { row: BannerRow; content: BannerContent }[] = []
    for (const row of rows) {
      const content = row.published ? readContent(row.published) : null
      if (!content || !coversPath(content.paths, path)) continue
      const { audience, segmentId } = content
      const included =
        audience === 'everyone' ||
        (audience === 'signed-in' && userId !== null) ||
        (audience === 'signed-out' && userId === null) ||
        (audience === 'segment' &&
          segmentId !== null &&
          inSegment !== null &&
          (await inSegment(segmentId)))
      if (included) targeted.push({ row, content })
    }

    const dismissed = new Set<string>()
    if (userId && targeted.length > 0) {
      const keys = targeted.map(({ row }) => dismissalKey(row.id, row.revision, userId))
      const found = await dismissals(ctx).findMany({
        where: [{ field: 'dismissalKey', operator: 'in', value: keys }],
        limit: keys.length,
      })
      for (const row of found) dismissed.add(row.dismissalKey)
    }

    const changes: number[] = []
    const live: typeof targeted = []
    for (const entry of targeted) {
      if (userId && dismissed.has(dismissalKey(entry.row.id, entry.row.revision, userId))) continue
      const start = entry.content.startsAt ? Date.parse(entry.content.startsAt) : null
      const end = entry.content.endsAt ? Date.parse(entry.content.endsAt) : null
      // The start is included and the end is not.
      if (start !== null && start > now.getTime()) changes.push(start)
      else if (end === null || end > now.getTime()) {
        live.push(entry)
        if (end !== null) changes.push(end)
      }
    }
    live.sort(
      (a, b) =>
        b.content.priority - a.content.priority ||
        new Date(b.row.createdAt).getTime() - new Date(a.row.createdAt).getTime() ||
        a.row.id.localeCompare(b.row.id),
    )
    return {
      banners: live.map(({ row, content: { title, body, cta, tone, endsAt } }): ActiveBanner => ({
        id: row.id,
        revision: row.revision,
        title,
        body,
        cta,
        tone,
        endsAt,
      })),
      now,
      nextChangeAt: changes.length > 0 ? new Date(Math.min(...changes)) : null,
      signedIn: userId !== null,
    }
  }

  /** Records that this person closed the current publication of a banner. Repeats change nothing. */
  async function dismiss(ctx: Ctx, userId: string, input: { id: string; revision: number }) {
    const row = await banners(ctx).findOne([{ field: 'id', value: input.id }])
    // Anything else is "not found": nobody learns that a draft exists.
    if (!row || row.state !== 'published' || row.revision !== input.revision) throw notFound()
    const key = dismissalKey(row.id, input.revision, userId)
    const store = dismissals(ctx)
    const where = [{ field: 'dismissalKey', value: key }]
    if (!(await store.findOne(where))) {
      try {
        await store.create({
          dismissalKey: key,
          bannerId: row.id,
          userId,
          createdAt: new Date(),
        })
      } catch (error) {
        // The unique key: a concurrent request recorded it first.
        if (!(await store.findOne(where))) throw error
      }
    }
    return { dismissed: true }
  }

  return { list, create, update, publish, withdraw, archive, active, dismiss }
}

export type BannersService<Ctx> = ReturnType<typeof createBannersService<Ctx>>
