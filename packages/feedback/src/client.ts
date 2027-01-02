import type { AdminOperation, HttpClient } from '@admin-kit/core/client'
import type { BetterAuthClientPlugin } from 'better-auth'
import type { FeedbackStatus } from './model'
import type { feedback } from './plugin'
import type {
  AdminFeedbackItem,
  FeedbackAdminQuery,
  FeedbackCounts,
  FeedbackListQuery,
  PublicFeedbackItem,
} from './service'

/**
 * The Better Auth client plugin:
 *
 *   const authClient = createAuthClient({ plugins: [feedbackClient()] })
 */
export const feedbackClient = () =>
  ({
    id: 'feedback',
    $InferServerPlugin: {} as ReturnType<typeof feedback>,
    pathMethods: {
      '/feedback/public': 'GET',
      '/feedback/config': 'GET',
      '/feedback/list': 'GET',
    },
  }) satisfies BetterAuthClientPlugin

/** One item as the panel receives it: dates arrive as ISO strings. */
export type ListedFeedback = Omit<AdminFeedbackItem, 'createdAt' | 'updatedAt' | 'publishedAt'> & {
  createdAt: string | Date
  updatedAt: string | Date
  publishedAt: string | Date | null
}

export type FeedbackConfig = {
  contractVersion: number
  models: { item: string; vote: string }
  statuses: FeedbackStatus[]
  categories: string[]
  limits: { title: number; body: number }
  counts: FeedbackCounts
  /** What this admin may run, when the server has `permissions`. */
  operations?: AdminOperation[]
}

export type PublicFeedbackList = {
  items: PublicFeedbackItem[]
  total: number
  limit: number
  offset: number
  categories: string[]
  signedIn: boolean
}

export type FeedbackSubmitBody = {
  title: string
  body: string
  category?: string
  /** The honeypot, under the backend's `honeypotField` name. */
  [key: string]: string | undefined
}

export type { FeedbackAdminQuery, FeedbackListQuery, FeedbackStatus, PublicFeedbackItem }

export type FeedbackApi = ReturnType<typeof createFeedbackClient>

/** Typed calls for the framework-agnostic client (the widget and the panel use this one). */
export function createFeedbackClient(http: HttpClient) {
  return {
    submit: (body: FeedbackSubmitBody, { captchaToken }: { captchaToken?: string } = {}) =>
      http.post<{ ok: true }>(
        '/feedback/submit',
        body,
        captchaToken ? { 'x-captcha-response': captchaToken } : undefined,
      ),
    public: (query: FeedbackListQuery = {}) =>
      http.get<PublicFeedbackList>('/feedback/public', query),
    vote: (itemId: string, voted: boolean) =>
      http.post<{ itemId: string; voted: boolean; votes: number }>('/feedback/vote', {
        itemId,
        voted,
      }),
    config: () => http.get<FeedbackConfig>('/feedback/config'),
    list: (query: FeedbackAdminQuery = {}) =>
      http.get<{ items: ListedFeedback[]; total: number; limit: number; offset: number }>(
        '/feedback/list',
        query,
      ),
    publish: (body: { id: string; title: string; body: string }) =>
      http.post<ListedFeedback>('/feedback/publish', body),
    unpublish: (id: string) => http.post<ListedFeedback>('/feedback/unpublish', { id }),
    setStatus: (id: string, status: FeedbackStatus) =>
      http.post<ListedFeedback>('/feedback/set-status', { id, status }),
  }
}
