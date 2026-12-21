import {
  type AdditionalFields,
  type AdminAction,
  type AccessConfig,
  type AdminCheck,
  type BetterAuthCtx,
  type EntryHookContext,
  type HookState,
  type HostUser,
  type InferFields,
  HOOK_STATE_FIELDS,
  assertDistinctReferences,
  hookStateSchema,
  toDbField,
  type EmailPort,
} from '@admin-kit/core'

/** The Better Auth schema key of the model. `schema` options are keyed by it. */
export const EARLY_ACCESS_MODEL = 'earlyAccess'

/**
 * `pending → approved | rejected`, `approved → revoked`. `grant` is the admin's
 * way to move any non-approved entry (or a person with no entry) to `approved`.
 */
export const EARLY_ACCESS_STATUSES = ['pending', 'approved', 'rejected', 'revoked'] as const
export type EarlyAccessStatus = (typeof EARLY_ACCESS_STATUSES)[number]

export const EARLY_ACCESS_TRANSITIONS = {
  approve: { from: ['pending'], to: 'approved' },
  reject: { from: ['pending'], to: 'rejected' },
  revoke: { from: ['approved'], to: 'revoked' },
  grant: { from: ['pending', 'rejected', 'revoked'], to: 'approved' },
} as const satisfies Record<string, { from: readonly EarlyAccessStatus[]; to: EarlyAccessStatus }>
export type EarlyAccessTransition = keyof typeof EARLY_ACCESS_TRANSITIONS

/** The fields the kit owns. An `additionalFields` entry may not reuse these names. */
export const EARLY_ACCESS_BASE_FIELDS = [
  'id',
  'userId',
  'feature',
  'status',
  'note',
  'requestKey',
  'createdAt',
  'decidedAt',
  ...HOOK_STATE_FIELDS,
] as const
export type EarlyAccessBaseFieldName = (typeof EARLY_ACCESS_BASE_FIELDS)[number]

/** Names a request body already uses (`grant` takes an `email`), so extra fields cannot either. */
export const EARLY_ACCESS_RESERVED_FIELDS = [...EARLY_ACCESS_BASE_FIELDS, 'email'] as const

export type EarlyAccessEntryBase<Feature extends string = string> = {
  id: string
  userId: string
  feature: Feature
  status: EarlyAccessStatus
  /** Why the person asked, as they wrote it. */
  note: string | null
  /** `userId:feature`, unique: what makes a request idempotent under concurrency. */
  requestKey: string
  createdAt: Date
  decidedAt: Date | null
} & HookState

export type EarlyAccessEntry<
  F extends AdditionalFields = {},
  Feature extends string = string,
> = EarlyAccessEntryBase<Feature> & InferFields<F>

type Hook<Payload> = (payload: Payload, ctx: EntryHookContext) => void | Promise<void>

export type EarlyAccessHooks<Entry> = {
  /** A person asked for a feature (also fires for an auto-approved request). */
  onRequest?: Hook<{ entry: Entry; user: HostUser }>
  /** Approved by an admin, granted directly, or auto-approved (`actor` is then null). */
  onApprove?: Hook<{ entry: Entry; actor: HostUser | null }>
  onReject?: Hook<{ entry: Entry; actor: HostUser | null }>
  onRevoke?: Hook<{ entry: Entry; actor: HostUser | null }>
}

export type AutoApprove<Feature extends string = string> =
  | boolean
  | ((input: { user: HostUser; feature: Feature }) => boolean | Promise<boolean>)

export type EarlyAccessOptions<
  Features extends readonly string[] = readonly string[],
  F extends AdditionalFields = {},
> = {
  /**
   * Sends email from hooks and actions as `ctx.email`, e.g. `resendEmail(...)`
   * from `@niway/admin-kit/providers/email`. In a lifecycle hook each message
   * gets a default idempotency key from `ctx.event.id`. @experimental
   */
  email?: EmailPort
  /** The named features people can ask for. Anything else is a type error and a 400. */
  features: Features
  /**
   * Approve requests as they arrive: `true` for every feature, or a function
   * that decides per user and feature. Default: an admin decides.
   */
  autoApprove?: AutoApprove<Features[number]>
  /**
   * Never auto-approve a user whose email is not verified: the rule is not
   * even called for them, and their request waits for an admin. An unverified
   * email is only a claim, so a rule like `email.endsWith('@acme.com')` would
   * let anyone in. Turn it off only if every account's email is trusted some
   * other way. Default: `true`.
   */
  requireVerifiedEmail?: boolean
  /**
   * Renames the model and its columns, Better Auth's `modelName` / `fields`
   * convention. The API shape does not change, only the schema and queries.
   */
  schema?: {
    earlyAccess?: {
      modelName?: string
      fields?: Partial<Record<EarlyAccessBaseFieldName | (keyof F & string), string>>
    }
  }
  /** Extra typed fields: validated on request, stored, passed to hooks, listed in the panel. */
  additionalFields?: F
  hooks?: EarlyAccessHooks<EarlyAccessEntry<F, Features[number]>>
  /** Named admin actions, rendered by the panel as buttons. */
  actions?: AdminAction<EarlyAccessEntry<F, Features[number]>>[]
  /** Replaces the default admin check (the `admin` role). Not combinable with `access`. */
  isAdmin?: AdminCheck<BetterAuthCtx>
  /**
   * A policy chain that decides who is an admin, with the reason on a denial.
   * Replaces the default check. Not combinable with `isAdmin`.
   */
  access?: AccessConfig
  /** Roles that count as admin by default. Default: `['admin']`. */
  adminRoles?: string[]
  /**
   * Per-IP limits through Better Auth's rate limiter, which only runs when the
   * host enables it (on by default in production). `false` turns them off.
   * Default: `request` 10 and `status` 60 per 60 seconds.
   */
  rateLimit?:
    | false
    | { request?: Partial<EarlyAccessRateLimit>; status?: Partial<EarlyAccessRateLimit> }
  /**
   * The most ids one bulk request (bulk approve/reject/revoke, run-action,
   * retry-hook) may carry, from 1 to 500. A larger request gets a 400; the
   * panel splits a bigger selection into several requests. Lower it on hosts
   * with tight per-request limits, such as Workers. Default: `100`.
   */
  maxBatchSize?: number
}

export type EarlyAccessRateLimit = { window: number; max: number }

export const DEFAULT_RATE_LIMIT = {
  request: { window: 60, max: 10 },
  status: { window: 60, max: 60 },
} as const

/** The schema contribution of the plugin, before the host's renames are applied. */
export function buildSchema(additionalFields: AdditionalFields) {
  assertDistinctReferences(additionalFields, ['user'])
  const extra = Object.fromEntries(
    Object.entries(additionalFields).map(([name, def]) => [name, toDbField(def)]),
  )
  return {
    [EARLY_ACCESS_MODEL]: {
      modelName: EARLY_ACCESS_MODEL,
      fields: {
        // The person's account. Deleting the user deletes their requests.
        userId: {
          type: 'string' as const,
          required: true,
          input: false,
          index: true,
          references: { model: 'user', field: 'id', onDelete: 'cascade' as const },
        },
        feature: { type: 'string' as const, required: true, index: true },
        status: {
          type: 'string' as const,
          required: true,
          defaultValue: 'pending',
          input: false,
        },
        note: { type: 'string' as const, required: false },
        requestKey: { type: 'string' as const, required: true, unique: true, input: false },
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
      // The panel filters by status and sorts by createdAt: one index serves the
      // filtered list, and its `status` prefix serves the per-status counts.
      indexes: [{ fields: ['status', 'createdAt'] as [string, ...string[]] }],
    },
  }
}

export const requestKeyOf = (userId: string, feature: string) => `${userId}:${feature}`
