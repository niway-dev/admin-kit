import type { HttpClient } from '@admin-kit/core/client'
import { createFeaturesApi } from '@admin-kit/features/client'
import { PAGE_OPTIONS, count, pageLine, statsOutcome, text, unwrap, type OpsGroup } from './command'
import { UsageError, clean, table } from './output'

const api = (http: HttpClient) => createFeaturesApi(http)

export const featuresCommands: OpsGroup = {
  list: {
    args: '',
    arity: [0, 0],
    prepare: () => async (http) => {
      const data = unwrap(await api(http).list())
      const rows = data.features.map((f) => [
        f.key,
        f.mode,
        f.optInAllowed ? 'yes' : 'no',
        f.grants,
        f.optIns,
        f.default ? 'on' : 'off',
      ])
      return {
        data,
        lines: table(['KEY', 'MODE', 'OPT-IN', 'GRANTS', 'OPTED-IN', 'DEFAULT'], rows),
      }
    },
  },
  stats: {
    args: '',
    arity: [0, 0],
    prepare: () => async (http) => statsOutcome(unwrap(await api(http).stats())),
  },
  set: {
    args: '<key>',
    arity: [1, 1],
    options: {
      mode: { type: 'string' },
      'opt-in': { type: 'boolean' },
      'no-opt-in': { type: 'boolean' },
    },
    prepare([key], flags) {
      const mode = text(flags, 'mode')
      if (!mode) throw new UsageError('features set needs --mode <on|off|targeted>')
      if (flags['opt-in'] && flags['no-opt-in']) {
        throw new UsageError('pass --opt-in or --no-opt-in, not both')
      }
      return async (http) => {
        // The route replaces the whole state: without a flag, keep the current
        // opt-in setting instead of turning it off.
        let optInAllowed = Boolean(flags['opt-in'])
        if (!flags['opt-in'] && !flags['no-opt-in']) {
          const { features } = unwrap(await api(http).list())
          optInAllowed = features.find((f) => f.key === key)?.optInAllowed ?? false
        }
        const data = unwrap(
          await api(http).setState({ key: key!, mode: mode as never, optInAllowed }),
        )
        const { state } = data
        return {
          data,
          lines: [
            `set ${clean(state.key)}: mode ${clean(state.mode)}, opt-in ${state.optInAllowed ? 'allowed' : 'not allowed'}`,
          ],
        }
      }
    },
  },
  grants: {
    args: '<key>',
    arity: [1, 1],
    options: PAGE_OPTIONS,
    prepare([key], flags) {
      const query = { limit: count(flags, 'limit'), offset: count(flags, 'offset') }
      return async (http) => {
        const data = unwrap(await api(http).grants(key!, query))
        const rows = data.grants.map((g) => [g.userId, g.user?.email, g.source, g.createdAt])
        return {
          data,
          lines: [
            ...(rows.length > 0 ? table(['USER', 'EMAIL', 'SOURCE', 'CREATED'], rows) : []),
            pageLine(data, rows.length),
          ],
        }
      }
    },
  },
  grant: {
    args: '<key>',
    arity: [1, 1],
    options: { user: { type: 'string' }, email: { type: 'string' } },
    prepare([key], flags) {
      const userId = text(flags, 'user')
      const email = text(flags, 'email')
      if (Boolean(userId) === Boolean(email)) {
        throw new UsageError('features grant needs exactly one of --user <id> or --email <e>')
      }
      return async (http) => {
        const data = unwrap(
          await api(http).grant(userId ? { key: key!, userId } : { key: key!, email: email! }),
        )
        const who = clean(data.grant.userId)
        return {
          data,
          lines: [
            data.changed ? `granted ${clean(key)} to ${who}` : `${who} already has ${clean(key)}`,
          ],
        }
      }
    },
  },
  revoke: {
    args: '<key> <userId>',
    arity: [2, 2],
    prepare([key, userId]) {
      return async (http) => {
        const data = unwrap(await api(http).revoke(key!, userId!))
        return {
          data,
          lines: [
            data.revoked
              ? `revoked ${clean(key)} from ${clean(userId)}`
              : `${clean(userId)} had no grant of ${clean(key)}`,
          ],
        }
      }
    },
  },
}
