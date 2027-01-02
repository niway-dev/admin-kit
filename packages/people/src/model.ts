import type {
  AdminAction,
  DirectoryUser,
  EmailPort,
  HookContext,
  HostUser,
  ModelDefinition,
  UserDirectoryPort,
  UserEnricher,
  UserHistoryEvent,
  UserHistorySubject,
  UserStatus,
} from '@admin-kit/core'

/** The version of the `/people/*` response contract. */
export const PEOPLE_CONTRACT_VERSION = 1

/**
 * The schema key of the invitations model, the only model this add-on owns: the
 * accounts stay in the host's own user table.
 */
export const INVITATION_MODEL = 'peopleInvitation'
/** The models of `tags: true`, none of which exist without it. */
export const TAG_MODEL = 'peopleTag'
export const USER_TAG_MODEL = 'peopleUserTag'
export const SEGMENT_MODEL = 'peopleSegment'
/** The model of `notes: true`, which does not exist without it. */
export const NOTE_MODEL = 'peopleNote'

/** The most sessions one account is listed with. */
export const SESSION_LIMIT = 50

/** The longest note, after trimming. */
export const MAX_NOTE_LENGTH = 4000

/** The most tags one filter, segment or assignment may name. */
export const MAX_FILTER_TAGS = 10
export const MAX_TAGS = 200
export const MAX_SEGMENTS = 100
export const MAX_NAME_LENGTH = 50
/** The most people a tag filter or a segment reads. Past it the result is incomplete. */
export const SEGMENT_LIMIT = 1000

export const USER_STATUSES = [
  'active',
  'inactive',
  'blocked',
] as const satisfies readonly UserStatus[]

/** A `pending` invitation past its `expiresAt` becomes `expired`. */
export const INVITATION_STATUSES = ['pending', 'accepted', 'revoked', 'expired'] as const
export type InvitationStatus = (typeof INVITATION_STATUSES)[number]

export type InvitationRow = {
  id: string
  email: string
  status: InvitationStatus
  invitedBy: string | null
  createdAt: Date
  expiresAt: Date | null
  acceptedAt: Date | null
  revokedAt: Date | null
}

export type TagRow = {
  id: string
  name: string
  /** The name lowercased: what makes `Beta` and `beta` one tag. */
  nameKey: string
  createdAt: Date
}

export type UserTagRow = {
  id: string
  tagId: string
  userId: string
  /** `<tagId>:<userId>`: one membership per pair. */
  membershipKey: string
  createdAt: Date
}

export type SegmentRow = {
  id: string
  name: string
  nameKey: string
  status: string
  /** Null when the segment searches for nothing. */
  search: string | null
  /** The required tag ids as a JSON array of strings. */
  tagIds: string
  createdAt: Date
}

export type NoteRow = {
  id: string
  /** The account the note is about. */
  userId: string
  /** Who wrote it, by id only: no name or email is copied into the note. */
  authorId: string
  /** Plain text. */
  body: string
  createdAt: Date
  updatedAt: Date
  /** Starts at 1 and grows with each edit. A write states the one it saw. */
  version: number
}

/** An account with what the host's `enrich` returned for it, or `null`. */
export type EnrichedUser<Extra extends Record<string, unknown> = Record<string, unknown>> =
  DirectoryUser & { meta: Extra | null }

/** An event of your own for a person's Activity tab. @experimental */
export type HostActivityEvent = UserHistoryEvent & {
  /** Shown beside the event, and part of its identity. Default: `host`. */
  source?: string
}

/**
 * Your own record of what happened to a person, read only when someone opens
 * their Activity. The kit shows the newest 50 across every source: return your
 * newest 51 so that a longer history is marked as cut off.
 *
 * @experimental
 */
export type HostActivity<Ctx> = (
  ctx: Ctx,
  user: UserHistorySubject,
) => Promise<readonly HostActivityEvent[]>

export type InvitationMode = 'open' | 'invite-only'

export type InvitationOptions = {
  /** Default: true. */
  enabled?: boolean
  /**
   * What the panel reports about sign-up. The kit does NOT gate sign-up: with
   * `invite-only`, refuse uninvited accounts in your own sign-up hook
   * (`isInvited(email)` answers it). Default: `open`.
   */
  mode?: InvitationMode
  /** The link the panel offers to copy. */
  signUpUrl?: string
  /** Without it an invitation never expires. */
  expiresInDays?: number
}

type Hook<Payload> = (payload: Payload, ctx: HookContext) => void | Promise<void>

export type PeopleHooks = {
  /** Send the invitation from here; `ctx.email` is the `email` option. */
  onInvite?: Hook<{ invitation: InvitationRow; signUpUrl: string | null; actor: HostUser }>
  onRevoke?: Hook<{ invitation: InvitationRow; actor: HostUser }>
  onStatusChange?: Hook<{
    userId: string
    status: UserStatus
    reason: string | null
    /** When a timed block ends; `null` for a permanent one and for other statuses. */
    expiresAt: Date | null
    actor: HostUser
  }>
}

/** The options every host shares; `people()` adds the Better Auth ones. */
export type PeopleCoreOptions<
  Ctx,
  Extra extends Record<string, unknown> = Record<string, unknown>,
> = {
  /** The host's accounts. */
  directory: UserDirectoryPort<Ctx>
  /** Plans, subscriptions, usage: one call per page of users. */
  enrich?: UserEnricher<Ctx, Extra>
  /** Your own events for a person's Activity tab, e.g. what `onStatusChange` recorded. */
  activity?: HostActivity<Ctx>
  /** The host's own buttons on a person. `patch` is not available to them. */
  actions?: readonly AdminAction<EnrichedUser<Extra>>[]
  /** `false` turns invitations off: no model, no routes. Default: on. */
  invitations?: boolean | InvitationOptions
  /** Tags on people and saved segments: three more models and their routes. Default: off. */
  tags?: boolean
  /** Internal notes on a person: one more model and its routes. Default: off. */
  notes?: boolean
  /**
   * A person's active sessions, and ending them, as far as the directory can.
   * No model. Default: off.
   */
  sessions?: boolean
  hooks?: PeopleHooks
  /** Handed to hooks and actions as `ctx.email`. @experimental */
  email?: EmailPort
  /** The most ids or emails one request may carry. Default: 100. */
  maxBatchSize?: number
}

export function resolveInvitations(option: boolean | InvitationOptions | undefined) {
  const given: InvitationOptions = typeof option === 'object' ? option : {}
  const enabled = option === false ? false : (given.enabled ?? true)
  const { expiresInDays } = given
  if (expiresInDays !== undefined && !(Number.isFinite(expiresInDays) && expiresInDays > 0)) {
    throw new Error('people: invitations.expiresInDays must be a positive number')
  }
  return {
    enabled,
    mode: given.mode ?? ('open' as InvitationMode),
    signUpUrl: given.signUpUrl ?? null,
    expiresInDays: expiresInDays ?? null,
  }
}

/** The models as host-neutral definitions, for any schema port. @experimental */
export function buildModels({
  invitations = true,
  tags = false,
  notes = false,
}: { invitations?: boolean; tags?: boolean; notes?: boolean } = {}) {
  const createdAt = {
    type: 'date',
    required: true,
    input: false,
    defaultValue: () => new Date(),
  } as const
  const text = { type: 'string', required: true, input: false } as const
  const uniqueText = { ...text, unique: true, index: true } as const
  const invitation: ModelDefinition = {
    key: INVITATION_MODEL,
    defaultName: INVITATION_MODEL,
    fields: {
      email: { type: 'string', required: true, unique: true, index: true, input: false },
      status: { type: [...INVITATION_STATUSES], required: true, index: true, input: false },
      invitedBy: { type: 'string', required: false, input: false },
      createdAt: { ...createdAt, index: true },
      expiresAt: { type: 'date', required: false, input: false },
      acceptedAt: { type: 'date', required: false, input: false },
      revokedAt: { type: 'date', required: false, input: false },
    },
  }
  const tag: ModelDefinition = {
    key: TAG_MODEL,
    defaultName: TAG_MODEL,
    fields: { name: text, nameKey: uniqueText, createdAt },
  }
  const userTag: ModelDefinition = {
    key: USER_TAG_MODEL,
    defaultName: USER_TAG_MODEL,
    fields: {
      tagId: {
        ...text,
        index: true,
        references: { model: TAG_MODEL, field: 'id', onDelete: 'cascade' },
      },
      userId: {
        ...text,
        index: true,
        references: { model: 'user', field: 'id', onDelete: 'cascade' },
      },
      membershipKey: uniqueText,
      createdAt,
    },
  }
  const segment: ModelDefinition = {
    key: SEGMENT_MODEL,
    defaultName: SEGMENT_MODEL,
    fields: {
      name: text,
      nameKey: uniqueText,
      status: text,
      search: { type: 'string', required: false, input: false },
      tagIds: text,
      createdAt,
    },
  }
  const note: ModelDefinition = {
    key: NOTE_MODEL,
    defaultName: NOTE_MODEL,
    fields: {
      // No index of its own: the composite one below starts with it.
      userId: { ...text, references: { model: 'user', field: 'id', onDelete: 'cascade' } },
      // No reference: a note outlives the account of whoever wrote it.
      authorId: text,
      body: text,
      createdAt,
      updatedAt: createdAt,
      version: { type: 'number', required: true, input: false, defaultValue: 1 },
    },
    // One account's notes, newest first.
    indexes: [{ fields: ['userId', 'createdAt'] }],
  }
  return [
    ...(invitations ? [invitation] : []),
    ...(tags ? [tag, userTag, segment] : []),
    ...(notes ? [note] : []),
  ]
}
