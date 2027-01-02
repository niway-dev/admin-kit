import type {
  ActionDescriptor,
  ApiResult,
  HttpClient,
  AdminOperation,
} from '@admin-kit/core/client'
import type { DirectoryUser, UserStatus } from '@admin-kit/core'
import type { BetterAuthClientPlugin } from 'better-auth'
import type { InvitationMode, InvitationRow, InvitationStatus } from './model'
import type { people } from './plugin'
import type {
  InviteResult,
  InviteSkipReason,
  PeopleActionResult,
  PeopleCounts,
  PeopleProfile,
} from './service'

/**
 * The Better Auth client plugin:
 *
 *   const authClient = createAuthClient({ plugins: [peopleClient()] })
 */
export const peopleClient = () =>
  ({
    id: 'people',
    $InferServerPlugin: {} as ReturnType<typeof people>,
    pathMethods: {
      '/people/config': 'GET',
      '/people/list': 'GET',
      '/people/profile': 'GET',
      '/people/invitations': 'GET',
    },
  }) satisfies BetterAuthClientPlugin

type Wire<T> = { [K in keyof T]: T[K] extends Date | null ? string | Date | null : T[K] }

/** One person as the panel receives them: dates arrive as ISO strings. */
export type ListedPerson<Extra extends Record<string, unknown> = Record<string, unknown>> = Omit<
  DirectoryUser,
  'createdAt' | 'lastActiveAt' | 'banExpiresAt'
> & {
  createdAt: string | Date
  lastActiveAt?: string | Date | null
  /** When a timed block ends. */
  banExpiresAt?: string | Date | null
  /** What the host's `enrich` returned. */
  meta: Extra | null
}

export type ListedActivityEvent = Omit<
  PeopleProfile['activity']['events'][number],
  'occurredAt'
> & { occurredAt: string | Date }

/** One person with what happened to them. */
export type ListedProfile = {
  user: ListedPerson
  enrichError: boolean
  activity: Omit<PeopleProfile['activity'], 'events'> & { events: ListedActivityEvent[] }
}

export type ListedInvitation = Omit<Wire<InvitationRow>, 'createdAt'> & {
  createdAt: string | Date
}

export type PeopleConfig = {
  contractVersion: number
  models: { invitation?: string }
  invitationsEnabled: boolean
  invitationMode: InvitationMode
  signUpUrl: string | null
  canSetStatus: boolean
  /** Whether `/people/profile` is served. Missing on an older server. */
  hasProfile?: boolean
  /** Whether a block may be given an end date. Missing on an older server. */
  canSetBlockExpiry?: boolean
  actions: ActionDescriptor[]
  maxBatchSize: number
  counts: PeopleCounts
  /** What this admin may run, when the server has `permissions`. */
  operations?: AdminOperation[]
}

export type PeopleList = {
  users: ListedPerson[]
  total: number | null
  nextCursor: string | null
  enrichError: boolean
}

export type PeopleListQuery = {
  search?: string
  status?: UserStatus | 'all'
  limit?: number
  offset?: number
  cursor?: string
}

export type { InvitationStatus, InviteSkipReason, PeopleCounts, UserStatus }

export type PeopleApi = ReturnType<typeof createPeopleClient>

/** Typed calls for the framework-agnostic client (the admin panel uses this one). */
export function createPeopleClient(http: HttpClient) {
  return {
    config: () => http.get<PeopleConfig>('/people/config'),
    list: (query: PeopleListQuery = {}) => http.get<PeopleList>('/people/list', query),
    profile: (userId: string) => http.get<ListedProfile>('/people/profile', { userId }),
    setStatus: (body: {
      userId: string
      status: UserStatus
      reason?: string
      /** An ISO instant, only with `blocked` and `canSetBlockExpiry`. */
      expiresAt?: string
    }) =>
      http.post<{ userId: string; status: UserStatus; hookError?: string }>(
        '/people/set-status',
        body,
      ),
    runAction: (actionId: string, userIds: string[]) =>
      http.post<PeopleActionResult>('/people/run-action', { actionId, userIds }),
    invitations: (
      query: {
        status?: InvitationStatus
        search?: string
        limit?: number
        offset?: number
      } = {},
    ) =>
      http.get<{ invitations: ListedInvitation[]; total: number; pending: number }>(
        '/people/invitations',
        query,
      ),
    invite: (emails: string[]): Promise<ApiResult<InviteResult>> =>
      http.post('/people/invitations/create', { emails }),
    revoke: (ids: string[]) =>
      http.post<{ revoked: ListedInvitation[] }>('/people/invitations/revoke', { ids }),
  }
}
