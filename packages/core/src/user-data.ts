// What an add-on holds about one account: how People exports and deletes it.
import type { Filter, RecordStore } from './host'

/** The most rows of one kind an export carries. More is reported, never dropped silently. */
export const USER_EXPORT_LIMIT = 1000

/** What one source holds about one account. @experimental */
export type UserDataExport = {
  /** Allowlisted, JSON-safe values. Never another person's data or a secret. */
  records: Record<string, unknown>
  /** `true` when a bound cut the read short, so the export is incomplete. */
  truncated?: boolean
  /**
   * Ids of records that point at this account or its address but cannot be
   * proven to be theirs. None of their content is in `records`.
   */
  review?: string[]
}

/**
 * Record ids an add-on holds about one account. `owned` are provably theirs and
 * are removed by a deletion; `review` only point at the account or its address,
 * are never exported or removed, and are left for a person to look at.
 * @experimental
 */
export type UserRecordRefs = { owned: string[]; review: string[] }

/**
 * The account an export or a deletion is about. `userId` is what owns rows;
 * `email` is empty once the host account is gone. `emailVerified` and
 * `createdAt` are missing when unknown, and then no address proves anything.
 * @experimental
 */
export type UserDataSubject = {
  userId: string
  email: string
  emailVerified?: boolean
  createdAt?: Date
}

/** The calls an add-on that keeps data about people adds to its `api`. @experimental */
export type UserDataProvider<Ctx> = {
  exportUser?: (ctx: Ctx, subject: UserDataSubject) => Promise<UserDataExport>
  /** Removes that account's rows. Safe to run again; throws when rows remain. */
  purgeUser?: (ctx: Ctx, subject: UserDataSubject) => Promise<void>
  /**
   * For an add-on whose link to an account may rest on an address alone: which
   * rows `purgeUser` removes, and which it leaves for a person to review.
   */
  findUserRecords?: (ctx: Ctx, subject: UserDataSubject) => Promise<UserRecordRefs>
}

/** At most `USER_EXPORT_LIMIT` rows, oldest first, and whether there were more. */
export async function readUserRows<Row>(
  store: RecordStore<Row>,
  where: Filter[],
): Promise<{ rows: Row[]; truncated: boolean }> {
  const rows = await store.findMany({
    where,
    sortBy: { field: 'createdAt', direction: 'asc' },
    limit: USER_EXPORT_LIMIT + 1,
  })
  return { rows: rows.slice(0, USER_EXPORT_LIMIT), truncated: rows.length > USER_EXPORT_LIMIT }
}

/**
 * Deletes the matching rows and checks that they are gone: a store that fails
 * without throwing must not pass for a deletion.
 */
export async function deleteUserRows<Row>(store: RecordStore<Row>, where: Filter[]): Promise<void> {
  await store.deleteWhere(where)
  if ((await store.count(where)) > 0) {
    throw new Error('admin-kit: rows remain after deletion')
  }
}

/** The named values of a row that are set: an export lists what it takes, never the row. */
export function pickFields(row: object, names: readonly string[]): Record<string, unknown> {
  const source = row as Record<string, unknown>
  return Object.fromEntries(
    names.flatMap((name) =>
      source[name] === undefined || source[name] === null ? [] : [[name, source[name]]],
    ),
  )
}
