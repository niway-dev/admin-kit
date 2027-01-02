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
import type { Segment, SegmentInput, Tag, TagAssignResult } from './audiences'
import type { PeopleNote } from './notes'
import type { CreatedInviteCode, PeopleInviteCode, PeopleInviteCodes } from './invite-codes'
import type { PeopleSession, PeopleSessions } from './sessions'
import type {
  AccountArchive,
  AccountPrivacy,
  DeletionOutcome,
  ListedDeletion,
  PreparedExport,
} from './privacy'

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
      '/people/tags': 'GET',
      '/people/segments': 'GET',
      '/people/segments/targets': 'GET',
      '/people/notes': 'GET',
      '/people/sessions': 'GET',
      '/people/invite-codes': 'GET',
      '/people/account': 'GET',
      '/people/deletions': 'GET',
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
  /** Only from a server with `tags: true`. */
  tagIds?: string[]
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

/** One internal note as the panel receives it: dates arrive as ISO strings. */
export type ListedNote = Omit<PeopleNote, 'createdAt' | 'updatedAt'> & {
  createdAt: string | Date
  updatedAt: string | Date
}

/** One session as the panel receives it: dates arrive as ISO strings. */
export type ListedSession = Omit<PeopleSession, 'createdAt' | 'expiresAt'> & {
  createdAt: string | Date
  expiresAt: string | Date
}

export type ListedSessions = Omit<PeopleSessions, 'sessions'> & { sessions: ListedSession[] }

/** One invite code as the panel receives it: dates arrive as ISO strings. */
export type ListedInviteCode = Omit<PeopleInviteCode, 'createdAt' | 'expiresAt' | 'revokedAt'> & {
  createdAt: string | Date
  expiresAt: string | Date | null
  revokedAt: string | Date | null
}

export type PeopleConfig = {
  contractVersion: number
  models: { invitation?: string; inviteCode?: string }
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
  /** Whether the server has tags and segments. Missing when it does not. */
  tagsEnabled?: boolean
  /** The most people a tag filter or a segment reads. */
  segmentLimit?: number
  /** Whether the server has internal notes. Missing when it does not. */
  notesEnabled?: boolean
  /** Whether the server has sessions. Missing, with the three below, when it does not. */
  sessionsEnabled?: boolean
  /** The directory can, and this admin may. */
  canListSessions?: boolean
  canRevokeSession?: boolean
  canRevokeAllSessions?: boolean
  /** Whether the server has invite codes it can enforce. Missing when it does not. */
  inviteCodesEnabled?: boolean
  /** The most uses one invite code may have. */
  maxCodeUses?: number
  /** The latest expiry a code may have, as an ISO instant. */
  maxCodeExpiry?: string
  /** Whether the server exports one account, and this admin may. Missing otherwise. */
  canExport?: boolean
  /** Whether the server deletes accounts, and this admin may. Missing otherwise. */
  canDelete?: boolean
  /** What this admin may run, when the server has `permissions`. */
  operations?: AdminOperation[]
}

export type PeopleList = {
  users: ListedPerson[]
  total: number | null
  nextCursor: string | null
  enrichError: boolean
  /** A tag filter matched more than it can read: there may be more people. */
  incomplete?: boolean
}

export type PeopleListQuery = {
  search?: string
  status?: UserStatus | 'all'
  limit?: number
  offset?: number
  cursor?: string
  /** Comma-separated tag ids, all required. Only with `tagsEnabled`. */
  tags?: string
}

/** One unfinished deletion as the panel receives it. */
export type PendingDeletion = Omit<ListedDeletion, 'startedAt'> & { startedAt: string | Date }

export type { AccountArchive, AccountPrivacy, DeletionOutcome, PreparedExport }
export type { DeletionStage, ExportModule, PrivacyModule, ReviewRecord } from './privacy'
export type { InvitationStatus, InviteSkipReason, PeopleCounts, UserStatus }
export type { Segment, SegmentInput, Tag, TagAssignResult }
export type { PeopleSession, PeopleSessions }
export type { CreatedInviteCode, PeopleInviteCode, PeopleInviteCodes }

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
    /** One page of a person's internal notes, newest first. */
    notes: (userId: string, query: { limit?: number; offset?: number } = {}) =>
      http.get<{ notes: ListedNote[]; total: number }>('/people/notes', { userId, ...query }),
    createNote: (userId: string, body: string) =>
      http.post<ListedNote>('/people/notes/create', { userId, body }),
    /** `version` is the one that was read: an edit made since then is refused. */
    updateNote: (note: { userId: string; id: string; version: number; body: string }) =>
      http.post<ListedNote>('/people/notes/update', note),
    deleteNote: (note: { userId: string; id: string; version: number }) =>
      http.post<{ deleted: boolean }>('/people/notes/delete', note),
    sessions: (userId: string) => http.get<ListedSessions>('/people/sessions', { userId }),
    revokeSession: (userId: string, sessionId: string) =>
      http.post<{ revoked: boolean }>('/people/sessions/revoke', { userId, sessionId }),
    revokeAllSessions: (userId: string) =>
      http.post<{ userId: string; ownAccount: boolean }>('/people/sessions/revoke-all', {
        userId,
      }),
    inviteCodes: (query: { limit?: number; offset?: number } = {}) =>
      http.get<Omit<PeopleInviteCodes, 'inviteCodes'> & { inviteCodes: ListedInviteCode[] }>(
        '/people/invite-codes',
        query,
      ),
    /** The answer is the only time the code itself is sent. */
    createInviteCode: (body: { label?: string; maxUses: number; expiresAt?: string }) =>
      http.post<Omit<CreatedInviteCode, 'inviteCode'> & { inviteCode: ListedInviteCode }>(
        '/people/invite-codes/create',
        body,
      ),
    revokeInviteCode: (id: string) =>
      http.post<{ revoked: boolean }>('/people/invite-codes/revoke', { id }),
    /** What can be exported or deleted for one person, and an unfinished deletion. */
    account: (userId: string) => http.get<AccountPrivacy>('/people/account', { userId }),
    /** Answers with a short-lived token that only this admin can download with. */
    exportAccount: (userId: string) => http.post<PreparedExport>('/people/export', { userId }),
    downloadExport: (token: string) =>
      http.post<AccountArchive>('/people/export/download', { token }),
    /** `email` must be the account's; it may be empty once the host account is gone. */
    deleteAccount: (userId: string, email: string) =>
      http.post<DeletionOutcome>('/people/delete', { userId, email }),
    deletions: () => http.get<{ deletions: PendingDeletion[] }>('/people/deletions'),
    tags: () => http.get<{ tags: Tag[] }>('/people/tags'),
    createTag: (name: string) => http.post<Tag>('/people/tags/create', { name }),
    renameTag: (id: string, name: string) => http.post<Tag>('/people/tags/rename', { id, name }),
    deleteTag: (id: string) => http.post<{ deleted: boolean }>('/people/tags/delete', { id }),
    assignTags: (tagIds: string[], userIds: string[]) =>
      http.post<TagAssignResult>('/people/tags/assign', { tagIds, userIds }),
    unassignTags: (tagIds: string[], userIds: string[]) =>
      http.post<{ removed: number }>('/people/tags/unassign', { tagIds, userIds }),
    segments: () => http.get<{ segments: Segment[] }>('/people/segments'),
    /** Everyone a filter matches now; refused (`INCOMPLETE_RESULTS`) unless all of them. */
    segmentTargets: (query: { status?: UserStatus | 'all'; search?: string; tags?: string }) =>
      http.get<{
        userIds: string[]
        people: { id: string; name: string | null; email: string }[]
        total: number
      }>('/people/segments/targets', query),
    createSegment: (segment: SegmentInput) =>
      http.post<Segment>('/people/segments/create', segment),
    updateSegment: (id: string, segment: SegmentInput) =>
      http.post<Segment>('/people/segments/update', { id, ...segment }),
    deleteSegment: (id: string) =>
      http.post<{ deleted: boolean }>('/people/segments/delete', { id }),
  }
}
