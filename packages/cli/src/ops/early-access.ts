import type { HttpClient } from '@admin-kit/core/client'
import { createEarlyAccessApi } from '@admin-kit/early-access/client'
import {
  PAGE_OPTIONS,
  count,
  decisionCommand,
  pageLine,
  statsOutcome,
  text,
  unwrap,
  type OpsGroup,
} from './command'
import { table } from './output'

/** An entry as it arrives over HTTP: dates are strings. */
type Entry = { id: string; userId: string; feature: string; status: string; createdAt: string }

const api = (http: HttpClient) => createEarlyAccessApi<Entry>(http)

type Single = 'approve' | 'reject' | 'revoke'
type Bulk = 'bulkApprove' | 'bulkReject' | 'bulkRevoke'

const decision = (verb: string, one: Single, many: Bulk) =>
  decisionCommand(verb, (http) => ({
    one: api(http)[one],
    many: api(http)[many],
    config: api(http).config,
  }))

export const earlyAccessCommands: OpsGroup = {
  list: {
    args: '',
    arity: [0, 0],
    options: { feature: { type: 'string' }, status: { type: 'string' }, ...PAGE_OPTIONS },
    prepare(_, flags) {
      const query = {
        feature: text(flags, 'feature'),
        status: text(flags, 'status') as never,
        limit: count(flags, 'limit'),
        offset: count(flags, 'offset'),
      }
      return async (http) => {
        const data = unwrap(await api(http).list(query))
        const rows = data.entries.map((e) => [
          e.id,
          // A host without a user directory lists no account: show the id.
          e.user?.email ?? e.userId,
          e.feature,
          e.status,
          e.createdAt,
        ])
        return {
          data,
          lines: [
            ...(rows.length > 0
              ? table(['ID', 'EMAIL', 'FEATURE', 'STATUS', 'CREATED'], rows)
              : []),
            pageLine(data, rows.length),
          ],
        }
      }
    },
  },
  stats: {
    args: '',
    arity: [0, 0],
    prepare: () => async (http) => statsOutcome(unwrap(await api(http).stats())),
  },
  approve: decision('approved', 'approve', 'bulkApprove'),
  reject: decision('rejected', 'reject', 'bulkReject'),
  revoke: decision('revoked', 'revoke', 'bulkRevoke'),
}
