import {
  type AccessConfig,
  type AdditionalFields,
  type BetterAuthCtx,
  type AdminAction,
  type AdminCheck,
  type EntryStatus,
  type InferFields,
  type LifecycleHooks,
  assertDistinctReferences,
  toDbField,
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
}

export type WaitlistEntry<F extends AdditionalFields = {}> = WaitlistEntryBase & InferFields<F>

export type WaitlistRateLimit = { window: number; max: number }

export type WaitlistOptions<F extends AdditionalFields = {}> = {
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
  hooks?: LifecycleHooks<WaitlistEntry<F>>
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
  /** A hidden form field that humans leave empty. Default: `website`. */
  honeypotField?: string
  /**
   * Per-IP limits through Better Auth's rate limiter. It only runs when the
   * host enables it (`rateLimit.enabled`, on by default in production).
   */
  rateLimit?: false | { join?: Partial<WaitlistRateLimit>; status?: Partial<WaitlistRateLimit> }
}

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
      },
      // The panel filters by status and sorts by position: one index serves the
      // filtered list, and its `status` prefix serves the per-status counts.
      indexes: [{ fields: ['status', 'position'] as [string, ...string[]] }],
    },
  }
}
