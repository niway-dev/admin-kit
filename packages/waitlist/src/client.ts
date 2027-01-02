import type {
  ApiResult,
  FieldDescriptor,
  ActionDescriptor,
  HttpClient,
  AdminOperation,
} from '@admin-kit/core/client'
import type { BetterAuthClientPlugin } from 'better-auth'
import type { waitlist } from './plugin'
import type {
  ActionResult,
  DecisionResult,
  JoinResult,
  ListQuery,
  PublicStatus,
  RetryResult,
} from './service'
import type { WaitlistEntry } from './model'

/**
 * The Better Auth client plugin. It adds `authClient.waitlist.join(...)`,
 * `.status(...)`, `.list(...)` and the rest, typed from the server plugin:
 *
 *   const authClient = createAuthClient({ plugins: [waitlistClient()] })
 */
export const waitlistClient = () =>
  ({
    id: 'waitlist',
    $InferServerPlugin: {} as ReturnType<typeof waitlist>,
    pathMethods: {
      '/waitlist/status': 'GET',
      '/waitlist/fields': 'GET',
      '/waitlist/config': 'GET',
      '/waitlist/list': 'GET',
      '/waitlist/stats': 'GET',
    },
  }) satisfies BetterAuthClientPlugin

export type WaitlistConfig = {
  model: string
  statuses: string[]
  fields: FieldDescriptor[]
  actions: ActionDescriptor[]
  /** The most ids one bulk request may carry; the panel splits larger selections. */
  maxBatchSize: number
  /** What this admin may run, when the server has `permissions`. */
  operations?: AdminOperation[]
  /** Present when the server has `referrals`: `list` then accepts `sortBy: 'rank'`. */
  referrals?: boolean
}

/** What a join form needs to render its inputs. */
export type WaitlistFields = { fields: FieldDescriptor[] }

export type WaitlistStats = { total: number } & Record<WaitlistEntry['status'], number>

export type WaitlistApi<E = WaitlistEntry> = ReturnType<typeof createWaitlistApi<E>>

/**
 * Typed calls for the framework-agnostic client (the admin panel uses this
 * one). `E` is the entry shape; pass `WaitlistEntry<typeof fields>` for yours.
 */
export function createWaitlistApi<E = WaitlistEntry>(http: HttpClient) {
  return {
    /**
     * `captchaToken` is sent in the `x-captcha-response` header, the one Better
     * Auth's `captcha()` plugin and the kit's captcha providers read.
     * (`captchaToken` is experimental.)
     */
    join: (
      body: {
        email: string
        source?: string
        locale?: string
        /** Someone's share code, with `referrals`. */
        referral?: string
      } & Record<string, unknown>,
      options: { captchaToken?: string; headers?: Record<string, string> } = {},
    ) =>
      http.post<JoinResult>('/waitlist/join', body, {
        ...options.headers,
        ...(options.captchaToken ? { 'x-captcha-response': options.captchaToken } : {}),
      }),
    /**
     * The caller's own entry: pass the `token` from the link the host emailed
     * on join, or call it signed in to ask about the account's own email.
     */
    status: (query: { token?: string } = {}) => http.get<PublicStatus>('/waitlist/status', query),
    fields: () => http.get<WaitlistFields>('/waitlist/fields'),
    config: () => http.get<WaitlistConfig>('/waitlist/config'),
    list: (query: ListQuery = {}) =>
      http.get<{ entries: E[]; total: number; limit: number; offset: number }>(
        '/waitlist/list',
        query,
      ),
    stats: () => http.get<WaitlistStats>('/waitlist/stats'),
    /** `hookError` is set when the transition happened but its hook failed. */
    approve: (id: string) =>
      http.post<{ entry: E; hookError?: string }>('/waitlist/approve', { id }),
    reject: (id: string) => http.post<{ entry: E; hookError?: string }>('/waitlist/reject', { id }),
    bulkApprove: (ids: string[]): Promise<ApiResult<DecisionResult>> =>
      http.post('/waitlist/bulk-approve', { ids }),
    bulkReject: (ids: string[]): Promise<ApiResult<DecisionResult>> =>
      http.post('/waitlist/bulk-reject', { ids }),
    runAction: (actionId: string, ids: string[]): Promise<ApiResult<ActionResult>> =>
      http.post('/waitlist/run-action', { actionId, ids }),
    /** Runs each entry's failed latest hook again, without moving its status. */
    retryHook: (ids: string[]): Promise<ApiResult<RetryResult>> =>
      http.post('/waitlist/retry-hook', { ids }),
  }
}
