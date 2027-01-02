import {
  type AdditionalFields,
  type AdminAction,
  type EntryHookContext,
  type EntryStatus,
  type ModelDefinition,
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

/** The fields `referrals: true` adds. An `additionalFields` entry may not reuse them then. */
export const REFERRAL_FIELDS = [
  'referralCode',
  'referrerId',
  'referralCount',
  'referralCreditedAt',
] as const
export type ReferralFieldName = (typeof REFERRAL_FIELDS)[number]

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
  /** With `referrals`: the entry's opaque share code. Never in admin lists. */
  referralCode?: string | null
  /** With `referrals`: the entry whose code this one joined with. */
  referrerId?: string | null
  /** With `referrals`: how many entries referred by this one linked a verified account. */
  referralCount?: number | null
  /** With `referrals`: when this entry earned its referrer one credit. */
  referralCreditedAt?: Date | null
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

/**
 * The options every host shares. The Better Auth plugin adds its own
 * (`schema`, `isAdmin`, `access`, `adminRoles`, `identity`, `captcha`) in
 * `WaitlistOptions`.
 */
export type WaitlistCoreOptions<F extends AdditionalFields = {}> = {
  /**
   * Sends email from hooks and actions as `ctx.email`, e.g. `resendEmail(...)`
   * from `niway-admin-kit/providers/email`. In a lifecycle hook each message
   * gets a default idempotency key from `ctx.event.id`. @experimental
   */
  email?: EmailPort
  /**
   * Rewards verified referrals. Every entry gets an opaque share code, a join
   * that carries it records its referrer, and the referrer gets one credit when
   * that person links an account with a verified email. `status` returns the
   * code, the credits and the rank; the panel gets a ranking view. It adds four
   * columns to the model, so run your migration before turning it on. Default:
   * `false`. @experimental
   */
  referrals?: boolean
  /** Extra typed fields: validated on join, stored, passed to hooks, listed in the panel. */
  additionalFields?: F
  hooks?: WaitlistHooks<WaitlistEntry<F>>
  /** Named admin actions, rendered by the panel as buttons. */
  actions?: AdminAction<WaitlistEntry<F>>[]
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
   * Per-client limits on join and status. On Better Auth, its rate limiter
   * enforces them when the host enables it (`rateLimit.enabled`, on by default
   * in production); on other hosts, the runtime's `rateLimit` provider with a
   * `clientIp` resolver does.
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

/** @experimental */
export type WaitlistModelOptions = {
  /** Adds the referral columns. Pass what the add-on itself got. */
  referrals?: boolean
}

// None of them is required: rows written before `referrals` was turned on have
// no value, and a column that may be empty can be added to a table with rows.
const referralFields = {
  // Unique once set; rows from before referrals get theirs on first `status`.
  referralCode: { type: 'string' as const, required: false, unique: true, input: false },
  referrerId: { type: 'string' as const, required: false, input: false, index: true },
  referralCount: { type: 'number' as const, required: false, input: false, defaultValue: 0 },
  // The durable credit: at most one per referred entry, because it is a column of it.
  referralCreditedAt: { type: 'date' as const, required: false, input: false },
}

/** The model as a host-neutral definition, for any schema port. @experimental */
export function buildModels(
  additionalFields: AdditionalFields,
  options: WaitlistModelOptions = {},
): ModelDefinition[] {
  const { modelName, fields, indexes } = buildSchema(additionalFields, options)[WAITLIST_MODEL]
  return [{ key: WAITLIST_MODEL, defaultName: modelName, fields, indexes }]
}

/** The schema contribution of the plugin, before the host's renames are applied. */
export function buildSchema(
  additionalFields: AdditionalFields,
  { referrals = false }: WaitlistModelOptions = {},
) {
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
        // Typed as always absent, so the plugin's types do not change with the option.
        ...((referrals ? referralFields : {}) as {}),
      },
      // The panel filters by status and sorts by position: one index serves the
      // filtered list, and its `status` prefix serves the per-status counts.
      indexes: [
        { fields: ['status', 'position'] as [string, ...string[]] },
        // The ranking counts pending entries by credits, then by position.
        ...(referrals
          ? [{ fields: ['status', 'referralCount', 'position'] as [string, ...string[]] }]
          : []),
      ],
    },
  }
}
