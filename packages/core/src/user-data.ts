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
}

/**
 * The account an export or a deletion is about. `userId` is what owns rows;
 * `email` is empty once the host account is gone. @experimental
 */
export type UserDataSubject = { userId: string; email: string }

/** The two calls an add-on that keeps data about people adds to its `api`. @experimental */
export type UserDataProvider<Ctx> = {
  exportUser?: (ctx: Ctx, subject: UserDataSubject) => Promise<UserDataExport>
  /** Removes that account's rows. Safe to run again; throws when rows remain. */
  purgeUser?: (ctx: Ctx, subject: UserDataSubject) => Promise<void>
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
