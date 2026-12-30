// The shape of one operator command, and what the list and decision commands share.

import type { ApiError, ApiResult, HttpClient } from '@admin-kit/core/client'
import { inBatches, mergeDecisions } from '@admin-kit/core/in-batches'
import { ApiFailure, UsageError, clean } from './output'

export type Flags = Record<string, string | boolean | undefined>

export type Outcome = {
  /** What `--json` prints. Null when nothing came back. */
  data: unknown
  /** What a person reads. */
  lines: string[]
  /** A bulk decision that stopped part way: `data` holds what was applied. */
  error?: ApiError
}

export type OpsCommand = {
  /** The names of the positional arguments, for messages: `<key> <userId>`. */
  args: string
  /** How many positional arguments it takes. */
  arity: [min: number, max: number]
  options?: Record<string, { type: 'string' | 'boolean' }>
  /** Checks the arguments (throwing `UsageError`), then returns the call to make. */
  prepare(args: string[], flags: Flags): (http: HttpClient) => Promise<Outcome>
}

export type OpsGroup = Record<string, OpsCommand>

export function unwrap<T>(result: ApiResult<T>): T {
  if (result.error) throw new ApiFailure(result.error)
  return result.data
}

export const text = (flags: Flags, name: string) => flags[name] as string | undefined

/** A whole number flag, or undefined when it was not passed. */
export function count(flags: Flags, name: string): number | undefined {
  const value = text(flags, name)
  if (value === undefined) return undefined
  if (!/^\d+$/.test(value)) throw new UsageError(`--${name} takes a whole number`)
  return Number(value)
}

export const PAGE_OPTIONS = {
  limit: { type: 'string' },
  offset: { type: 'string' },
} as const

export function pageLine(page: { total: number; offset: number }, shown: number): string {
  return shown === 0
    ? `no entries (total ${page.total}, offset ${page.offset})`
    : `${shown} of ${page.total} (offset ${page.offset})`
}

/** `{ total: 3, pending: 1 }` as one line per count. */
export const statsOutcome = (stats: Record<string, number>): Outcome => ({
  data: stats,
  lines: Object.entries(stats).map(([name, value]) => `${name}: ${value}`),
})

type Decided = { id: string; email?: string; status: string }
type Single = { entry: Decided; hookError?: string }
type Many = {
  updated: Decided[]
  skipped: { id: string; status: string }[]
  notFound: string[]
  hookFailures: { id: string; hook: string; error: string }[]
}

function manyLines(verb: string, result: Many): string[] {
  const summary = [`${verb} ${result.updated.length}`]
  if (result.skipped.length > 0) {
    const skipped = result.skipped.map(({ id, status }) => `${clean(id)} is ${clean(status)}`)
    summary.push(`skipped ${skipped.length} (${skipped.join(', ')})`)
  }
  if (result.notFound.length > 0) {
    summary.push(`not found ${result.notFound.length} (${result.notFound.map(clean).join(', ')})`)
  }
  return [
    summary.join(', '),
    ...result.hookFailures.map(
      ({ id, hook, error }) => `hook ${clean(hook)} failed for ${clean(id)}: ${clean(error)}`,
    ),
  ]
}

/** What a decision command needs from an add-on's client. */
export type Decision = {
  one: (id: string) => Promise<ApiResult<Single>>
  many: (ids: string[]) => Promise<ApiResult<Many>>
  config: () => Promise<ApiResult<{ maxBatchSize: number }>>
}

/**
 * `approve <id...>` and its siblings: one id uses the single route, several use
 * the bulk route in batches of the server's `maxBatchSize`.
 */
export function decisionCommand(verb: string, calls: (http: HttpClient) => Decision): OpsCommand {
  return {
    args: '<id...>',
    arity: [1, Infinity],
    prepare(args) {
      const ids = [...new Set(args)]
      return async (http) => {
        const api = calls(http)
        if (ids.length === 1) {
          const data = unwrap(await api.one(ids[0]!))
          const { id, email } = data.entry
          const failed = data.hookError ? `; hook failed: ${clean(data.hookError)}` : ''
          return {
            data,
            lines: [`${verb} ${clean(id)}${email ? ` ${clean(email)}` : ''}${failed}`],
          }
        }
        const { maxBatchSize } = unwrap(await api.config())
        const { data, error } = await inBatches(ids, maxBatchSize, api.many, mergeDecisions)
        return {
          data,
          lines: data ? manyLines(verb, data) : [],
          ...(error ? { error } : {}),
        }
      }
    },
  }
}
