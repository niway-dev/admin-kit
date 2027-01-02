// One person's history, merged from whoever can say what happened: sibling
// add-ons and the host's own record. Nothing here is stored by the kit.

import type { Logger, UserHistorySubject } from '@admin-kit/core'
import type { HostActivityEvent } from './model'

/** The most events one profile carries. */
export const HISTORY_LIMIT = 50
/** A source slower than this is reported as unavailable. */
export const HISTORY_TIMEOUT_MS = 3000

/** The sibling add-ons whose `api.historyForUser` People reads. */
export const HISTORY_MODULES = ['waitlist', 'early-access', 'features'] as const
export type HistoryModule = (typeof HISTORY_MODULES)[number]

export type ActivitySource<Ctx> = {
  id: string
  /** Whether this caller may read it. Default: yes. */
  allowed?: (ctx: Ctx) => boolean | Promise<boolean>
  read: (ctx: Ctx, user: UserHistorySubject) => Promise<readonly HostActivityEvent[]>
}

export type ActivityEntry = {
  id: string
  source: string
  event: string
  occurredAt: Date
  actorId: string | null
  subject: string | null
}

export type Activity = {
  /** Newest first, at most `HISTORY_LIMIT`. */
  events: ActivityEntry[]
  /** Older events were left out. */
  truncated: boolean
  /** Sources that failed, timed out or answered something unreadable. */
  unavailable: string[]
  /** This caller may not read every source. */
  restricted: boolean
}

export async function withTimeout<T>(work: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      work(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Timed out')), HISTORY_TIMEOUT_MS)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** The entry of one event, or null when it does not say what happened or when. */
function entryOf(event: HostActivityEvent, source: string): ActivityEntry | null {
  const occurredAt = new Date(event?.occurredAt ?? Number.NaN)
  if (!event?.id || !event.event || Number.isNaN(occurredAt.getTime())) return null
  return {
    id: String(event.id),
    source: event.source || source,
    event: event.event,
    occurredAt,
    actorId: event.actorId || null,
    subject: event.subject || null,
  }
}

/** Newest first; equal instants order by source, then by id, so a reload keeps the order. */
function compare(a: ActivityEntry, b: ActivityEntry) {
  return (
    b.occurredAt.getTime() - a.occurredAt.getTime() ||
    a.source.localeCompare(b.source) ||
    b.id.localeCompare(a.id)
  )
}

/** Reads every allowed source at once. One that fails never fails the others. */
export async function readActivity<Ctx>(
  ctx: Ctx,
  user: UserHistorySubject,
  sources: readonly ActivitySource<Ctx>[],
  logger: Logger,
): Promise<Activity> {
  const unavailable: string[] = []
  let restricted = false
  const found = await Promise.all(
    sources.map(async (source) => {
      try {
        const events = await withTimeout(async () => {
          if (source.allowed && !(await source.allowed(ctx))) return null
          return source.read(ctx, user)
        })
        if (events === null) {
          restricted = true
          return []
        }
        const entries = events.map((event) => entryOf(event, source.id))
        const readable = entries.filter((entry): entry is ActivityEntry => entry !== null)
        if (readable.length < entries.length) {
          logger.warn(`admin-kit: ${source.id} history has events without an id, name or date`)
          unavailable.push(source.id)
        }
        return readable
      } catch (error) {
        logger.error(`admin-kit: reading the ${source.id} history failed`, error)
        unavailable.push(source.id)
        return []
      }
    }),
  )
  const unique = new Map<string, ActivityEntry>()
  for (const entry of found.flat()) {
    const key = JSON.stringify([entry.source, entry.id])
    if (!unique.has(key)) unique.set(key, entry)
  }
  const events = [...unique.values()].toSorted(compare)
  return {
    events: events.slice(0, HISTORY_LIMIT),
    truncated: events.length > HISTORY_LIMIT,
    unavailable: unavailable.toSorted(),
    restricted,
  }
}
