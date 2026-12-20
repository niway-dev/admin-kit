import {
  type AccessConfig,
  type AdditionalFields,
  type BetterAuthCtx,
  type AdminAction,
  type EntryHookContext,
  type AdminCheck,
  type EntryStatus,
  type HookState,
  type InferFields,
  type LifecycleHooks,
  assertDistinctReferences,
  HOOK_STATE_FIELDS,
  hookStateSchema,
  toDbField,
  type EmailPort,
} from '@admin-kit/core'

/** The Better Auth schema key of the model. `schema` options are keyed by it. */
export const WAITLIST_MODEL = 'waitlistEntry'

/** The fields the kit owns. An `additionalFields` entry may not reuse these names. */
export const BASE_FIELDS = [
  'id',
  'email',
  'source',
  'locale',
  'status',
  'position',
  'userId',
  'createdAt',
  'decidedAt',
  ...HOOK_STATE_FIELDS,
] as const
export type BaseFieldName = (typeof BASE_FIELDS)[number]

export type WaitlistEntryBase = {
  id: string
  email: string
  source: string | null
  locale: string | null
  status: EntryStatus
  /** 1-based place in the order people joined. Informational, not a unique key. */
  position: number
  /** Set when the person signs up with the same email. */
  userId: string | null
  createdAt: Date
  decidedAt: Date | null
} & HookState

export type WaitlistEntry<F extends AdditionalFields = {}> = WaitlistEntryBase & InferFields<F>

export type WaitlistRateLimit = { window: number; max: number }

/**
 * The waitlist's lifecycle hooks. `onJoin` also receives `statusToken`: a
 * signed, expiring token for this entry. Email it to the address (a link to a
 * page that calls `GET /waitlist/status?token=`) to let the person check
 * their place, or to run a double opt-in. Whoever holds it proved they read
 * mail at that address.
 */
export type WaitlistHooks<Entry> = Omit<LifecycleHooks<Entry>, 'onJoin'> & {
  onJoin?: (
    payload: { entry: Entry; statusToken: string },
    ctx: EntryHookContext,
  ) => void | Promise<void>
}

export type WaitlistOptions<F extends AdditionalFields = {}> = {
  /**
   * Sends email from hooks and actions as `ctx.email`, e.g. `resendEmail(...)`
   * from `@niway/admin-kit/providers/email`. In a lifecycle hook each message
   * gets a default idempotency key from `ctx.event.id`. @experimental
   */
  email?: EmailPort
  /**
   * Renames the model and its columns, Better Auth's `modelName` / `fields`
   * convention. The API shape does not change, only the schema and queries.
   */
  schema?: {
    waitlistEntry?: {
      modelName?: string
      fields?: Partial<Record<BaseFieldName | (keyof F & string), string>>
    }
  }
  /** Extra typed fields: validated on join, stored, passed to hooks, listed in the panel. */
  additionalFields?: F
  hooks?: WaitlistHooks<WaitlistEntry<F>>
  /** Named admin actions, rendered by the panel as buttons. */
  actions?: AdminAction<WaitlistEntry<F>>[]
  /** Replaces the default admin check (the `admin` role). Not combinable with `access`. */
  isAdmin?: AdminCheck<BetterAuthCtx>
  /**
   * A policy chain that decides who is an admin, with the reason on a denial.
   * Replaces the default check. Not combinable with `isAdmin`. It moves into
   * `adminKit()` once that plugin exists.
   */
  access?: AccessConfig
  /** Roles that count as admin by default. Default: `['admin']`. */
  adminRoles?: string[]
  /**
   * Link a user to an entry, and complete an approved one, only once the
   * user's email is verified (at sign-up for OAuth, or when the verification
   * link is followed). An unverified email is only a claim, so without this
   * anyone could sign up with an invitee's address and take their place.
   * Turn it off only if every account's email is trusted some other way.
   * Default: `true`.
   */
  requireVerifiedEmail?: boolean
  /** How long the `statusToken` given to `onJoin` stays valid, in seconds. Default: 30 days. */
  statusTokenExpiresIn?: number
  /** A hidden form field that humans leave empty. Default: `website`. */
  honeypotField?: string
  /**
   * Per-IP limits through Better Auth's rate limiter. It only runs when the
   * host enables it (`rateLimit.enabled`, on by default in production).
   */
  rateLimit?: false | { join?: Partial<WaitlistRateLimit>; status?: Partial<WaitlistRateLimit> }
  /**
   * The most ids one bulk request (bulk approve/reject, run-action,
   * retry-hook) may carry, from 1 to 500. A larger request gets a 400; the
   * panel splits a bigger selection into several requests. Lower it on hosts
   * with tight per-request limits, such as Workers. Default: `100`.
   */
  maxBatchSize?: number
}

export const DEFAULT_STATUS_TOKEN_EXPIRES_IN = 60 * 60 * 24 * 30

export const DEFAULT_RATE_LIMIT = {
  join: { window: 60, max: 5 },
  status: { window: 60, max: 30 },
} as const

/** The schema contribution of the plugin, before the host's renames are applied. */
export function buildSchema(additionalFields: AdditionalFields) {
  assertDistinctReferences(additionalFields, ['user'])
  const extra = Object.fromEntries(
    Object.entries(additionalFields).map(([name, def]) => [name, toDbField(def)]),
  )
  return {
    [WAITLIST_MODEL]: {
      modelName: WAITLIST_MODEL,
      fields: {
        email: { type: 'string' as const, required: true, unique: true },
        source: { type: 'string' as const, required: false, index: true },
        locale: { type: 'string' as const, required: false, index: true },
        status: {
          type: 'string' as const,
          required: true,
          defaultValue: 'pending',
          input: false,
        },
        position: { type: 'number' as const, required: true, input: false, index: true },
        userId: {
          type: 'string' as const,
          required: false,
          input: false,
          index: true,
          references: { model: 'user', field: 'id', onDelete: 'set null' as const },
        },
        ...extra,
        createdAt: {
          type: 'date' as const,
          required: true,
          input: false,
          index: true,
          defaultValue: () => new Date(),
        },
        decidedAt: { type: 'date' as const, required: false, input: false, index: true },
        ...hookStateSchema,
      },
      // The panel filters by status and sorts by position: one index serves the
      // filtered list, and its `status` prefix serves the per-status counts.
      indexes: [{ fields: ['status', 'position'] as [string, ...string[]] }],
    },
  }
}
