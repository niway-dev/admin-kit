import type {
  ApiResult,
  FieldDescriptor,
  ActionDescriptor,
  HttpClient,
} from '@admin-kit/core/client'
import type { BetterAuthClientPlugin } from 'better-auth'
import type { waitlist } from './plugin'
import type { DecisionResult, ActionResult, ListQuery, PublicStatus } from './service'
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
}

/** What a join form needs to render itself: the inputs and the hidden bot trap. */
export type WaitlistFields = { fields: FieldDescriptor[]; honeypotField: string }

export type WaitlistStats = { total: number } & Record<WaitlistEntry['status'], number>

export type WaitlistApi<E = WaitlistEntry> = ReturnType<typeof createWaitlistApi<E>>

/**
 * Typed calls for the framework-agnostic client (the admin panel uses this
 * one). `E` is the entry shape; pass `WaitlistEntry<typeof fields>` for yours.
 */
export function createWaitlistApi<E = WaitlistEntry>(http: HttpClient) {
  return {
    join: (body: { email: string; source?: string; locale?: string } & Record<string, unknown>) =>
      http.post<PublicStatus & { alreadyJoined: boolean }>('/waitlist/join', body),
    status: (email: string) => http.get<PublicStatus>('/waitlist/status', { email }),
    fields: () => http.get<WaitlistFields>('/waitlist/fields'),
    config: () => http.get<WaitlistConfig>('/waitlist/config'),
    list: (query: ListQuery = {}) =>
      http.get<{ entries: E[]; total: number; limit: number; offset: number }>(
        '/waitlist/list',
        query,
      ),
    stats: () => http.get<WaitlistStats>('/waitlist/stats'),
    approve: (id: string) => http.post<{ entry: E }>('/waitlist/approve', { id }),
    reject: (id: string) => http.post<{ entry: E }>('/waitlist/reject', { id }),
    bulkApprove: (ids: string[]): Promise<ApiResult<DecisionResult>> =>
      http.post('/waitlist/bulk-approve', { ids }),
    bulkReject: (ids: string[]): Promise<ApiResult<DecisionResult>> =>
      http.post('/waitlist/bulk-reject', { ids }),
    runAction: (actionId: string, ids: string[]): Promise<ApiResult<ActionResult>> =>
      http.post('/waitlist/run-action', { actionId, ids }),
  }
}
