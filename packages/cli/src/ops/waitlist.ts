import type { HttpClient } from '@admin-kit/core/client'
import { createWaitlistApi } from '@admin-kit/waitlist/client'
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
type Entry = { id: string; email: string; status: string; createdAt: string }

const api = (http: HttpClient) => createWaitlistApi<Entry>(http)

const decision = (verb: string, one: 'approve' | 'reject', many: 'bulkApprove' | 'bulkReject') =>
  decisionCommand(verb, (http) => ({
    one: api(http)[one],
    many: api(http)[many],
    config: api(http).config,
  }))

export const waitlistCommands: OpsGroup = {
  list: {
    args: '',
    arity: [0, 0],
    options: { status: { type: 'string' }, search: { type: 'string' }, ...PAGE_OPTIONS },
    prepare(_, flags) {
      const query = {
        status: text(flags, 'status') as never,
        search: text(flags, 'search'),
        limit: count(flags, 'limit'),
        offset: count(flags, 'offset'),
      }
      return async (http) => {
        const data = unwrap(await api(http).list(query))
        const rows = data.entries.map((e) => [e.id, e.email, e.status, e.createdAt])
        return {
          data,
          lines: [
            ...(rows.length > 0 ? table(['ID', 'EMAIL', 'STATUS', 'CREATED'], rows) : []),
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
}
