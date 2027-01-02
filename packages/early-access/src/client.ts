import type {
  ActionDescriptor,
  ApiResult,
  FieldDescriptor,
  HttpClient,
  AdminOperation,
} from '@admin-kit/core/client'
import type { BetterAuthClientPlugin } from 'better-auth'
import type { EarlyAccessEntry, EarlyAccessStatus } from './model'
import type { earlyAccess } from './plugin'
import type {
  ActionResult,
  BulkGrantResult,
  DecisionResult,
  ListQuery,
  ListedEntry,
  RetryResult,
} from './service'

/**
 * The Better Auth client plugin. It adds `authClient.earlyAccess.request(...)`,
 * `.status(...)`, `.list(...)` and the rest, typed from the server plugin:
 *
 *   const authClient = createAuthClient({ plugins: [earlyAccessClient()] })
 */
export const earlyAccessClient = () =>
  ({
    id: 'early-access',
    $InferServerPlugin: {} as ReturnType<typeof earlyAccess>,
    pathMethods: {
      '/early-access/status': 'GET',
      '/early-access/config': 'GET',
      '/early-access/list': 'GET',
      '/early-access/stats': 'GET',
    },
  }) satisfies BetterAuthClientPlugin

export type EarlyAccessConfig = {
  model: string
  features: string[]
  statuses: EarlyAccessStatus[]
  fields: FieldDescriptor[]
  actions: ActionDescriptor[]
  /** The most ids one bulk request may carry; the panel splits larger selections. */
  maxBatchSize: number
  /** Whether `/early-access/bulk-grant` is served. Missing on an older server. */
  hasBulkGrant?: boolean
  /** What this admin may run, when the server has `permissions`. */
  operations?: AdminOperation[]
}

export type { BulkGrantResult }

export type EarlyAccessStats = { total: number } & Record<EarlyAccessStatus, number>

/** What a signed-in person sees about one feature; `none` before they ask. */
export type EarlyAccessState = { status: EarlyAccessStatus | 'none' }

export type EarlyAccessApi<E = EarlyAccessEntry, Feature extends string = string> = ReturnType<
  typeof createEarlyAccessApi<E, Feature>
>

/**
 * Typed calls for the framework-agnostic client (the admin panel and the
 * public components use this one). `E` is the entry shape and `Feature` the
 * union of your feature names.
 */
export function createEarlyAccessApi<E = EarlyAccessEntry, Feature extends string = string>(
  http: HttpClient,
) {
  return {
    status: (feature: Feature) => http.get<EarlyAccessState>('/early-access/status', { feature }),
    request: (feature: Feature, extra: { note?: string } & Record<string, unknown> = {}) =>
      http.post<{ status: EarlyAccessStatus; alreadyRequested: boolean }>('/early-access/request', {
        ...extra,
        feature,
      }),
    config: () => http.get<EarlyAccessConfig>('/early-access/config'),
    list: (query: Omit<ListQuery, 'feature'> & { feature?: Feature } = {}) =>
      http.get<{
        entries: (E & Pick<ListedEntry, 'user'>)[]
        total: number
        limit: number
        offset: number
      }>('/early-access/list', query),
    stats: () => http.get<EarlyAccessStats>('/early-access/stats'),
    /** `hookError` is set when the transition happened but its hook failed. */
    approve: (id: string) =>
      http.post<{ entry: E; hookError?: string }>('/early-access/approve', { id }),
    reject: (id: string) =>
      http.post<{ entry: E; hookError?: string }>('/early-access/reject', { id }),
    revoke: (id: string) =>
      http.post<{ entry: E; hookError?: string }>('/early-access/revoke', { id }),
    /** Gives a person access directly. Send exactly one of `userId` or `email`. */
    grant: (
      body: { feature: Feature; note?: string } & (
        | { userId: string; email?: never }
        | { email: string; userId?: never }
      ) &
        Record<string, unknown>,
    ) => http.post<{ entry: E; changed: boolean; hookError?: string }>('/early-access/grant', body),
    /** Grants one feature to several accounts, with an outcome for each. */
    bulkGrant: (
      body: { feature: Feature; userIds: string[]; note?: string } & Record<string, unknown>,
    ): Promise<ApiResult<BulkGrantResult>> => http.post('/early-access/bulk-grant', body),
    bulkApprove: (ids: string[]): Promise<ApiResult<DecisionResult>> =>
      http.post('/early-access/bulk-approve', { ids }),
    bulkReject: (ids: string[]): Promise<ApiResult<DecisionResult>> =>
      http.post('/early-access/bulk-reject', { ids }),
    bulkRevoke: (ids: string[]): Promise<ApiResult<DecisionResult>> =>
      http.post('/early-access/bulk-revoke', { ids }),
    runAction: (actionId: string, ids: string[]): Promise<ApiResult<ActionResult>> =>
      http.post('/early-access/run-action', { actionId, ids }),
    /** Runs each entry's failed latest hook again, without moving its status. */
    retryHook: (ids: string[]): Promise<ApiResult<RetryResult>> =>
      http.post('/early-access/retry-hook', { ids }),
  }
}
