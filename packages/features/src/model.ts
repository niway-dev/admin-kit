import type {
  AccessConfig,
  AdminCheck,
  BetterAuthCtx,
  HookContext,
  HostUser,
  EmailPort,
} from '@admin-kit/core'

/** Better Auth schema keys of the two models. `schema` options are keyed by them. */
export const FEATURE_STATE_MODEL = 'featureState'
export const FEATURE_GRANT_MODEL = 'featureGrant'

/** `on` and `off` decide for everyone; `targeted` leaves it to grants, opt-ins and the default. */
export const FEATURE_MODES = ['on', 'off', 'targeted'] as const
export type FeatureMode = (typeof FEATURE_MODES)[number]

/** `granted` is written by an admin, `opt-in` by the person themselves through Labs. */
export const FEATURE_GRANT_SOURCES = ['granted', 'opt-in'] as const
export type FeatureGrantSource = (typeof FEATURE_GRANT_SOURCES)[number]

/** The version of the `GET /features/me` response contract. */
export const FEATURES_CONTRACT_VERSION = 1

export const FEATURE_KEY_PATTERN = /^[a-z][a-z0-9-]*$/
export const MAX_KEY_LENGTH = 100
export const MAX_REGISTRY_SIZE = 100

/** One flag, as the host declares it in code. Copy (titles, text) belongs to the clients. */
export type FeatureDefinition = {
  /** The value when nothing else decides, and what offline clients use. */
  default: boolean
  /** A Labs experiment: a person may opt in while an admin allows it. */
  labs?: boolean
}

export type FeatureRegistry = Record<string, FeatureDefinition>

export type FeatureStateRow = {
  id: string
  key: string
  mode: FeatureMode
  optInAllowed: boolean
  updatedBy: string | null
  updatedAt: Date
}

export type FeatureGrantRow = {
  id: string
  userId: string
  key: string
  source: FeatureGrantSource
  decidedBy: string | null
  createdAt: Date
}

type Hook<Payload> = (payload: Payload, ctx: HookContext) => void | Promise<void>

export type FeatureHooks = {
  onStateChange?: Hook<{ key: string; state: FeatureStateRow; actor: HostUser }>
  onGrant?: Hook<{ grant: FeatureGrantRow; user: HostUser; actor: HostUser }>
  onRevoke?: Hook<{ key: string; userId: string; actor: HostUser }>
  /** A person turned a Labs experiment on (`enabled`) or off. */
  onOptIn?: Hook<{ key: string; enabled: boolean; user: HostUser }>
}

export type FeatureRateLimit = {
  /** Window in seconds. Default: 60. */
  window?: number
  /** Requests per window on each user endpoint. Default: 60. */
  max?: number
}

type ModelSchemaOverride = { modelName?: string; fields?: Record<string, string> }

export type FeaturesOptions<R extends FeatureRegistry = FeatureRegistry> = {
  /**
   * Sends email from hooks and actions as `ctx.email`, e.g. `resendEmail(...)`
   * from `@niway/admin-kit/providers/email`. Feature hooks have no event id and
   * are not retried, so no default idempotency key is added; pass one yourself
   * if a send must not repeat. @experimental
   */
  email?: EmailPort
  /** The flags the app knows. The backend stores state only for these keys. */
  registry: R
  /** Renames the models and their columns, Better Auth's `modelName` / `fields` convention. */
  schema?: {
    featureState?: ModelSchemaOverride
    featureGrant?: ModelSchemaOverride
  }
  hooks?: FeatureHooks
  /** Per-IP limits on the user endpoints; `false` leaves them to Better Auth's global limit. */
  rateLimit?: FeatureRateLimit | false
  /** Replaces the default admin check (the `admin` role). Not combinable with `access`. */
  isAdmin?: AdminCheck<BetterAuthCtx>
  /**
   * A policy chain that decides who is an admin, with the reason on a denial.
   * Replaces the default check. Not combinable with `isAdmin`.
   */
  access?: AccessConfig
  /** Roles that count as admin by default. Default: `['admin']`. */
  adminRoles?: string[]
}

/** The schema contribution of the plugin, before the host's renames are applied. */
export function buildSchema() {
  return {
    [FEATURE_STATE_MODEL]: {
      modelName: FEATURE_STATE_MODEL,
      fields: {
        key: { type: 'string' as const, required: true, unique: true, input: false },
        mode: {
          type: 'string' as const,
          required: true,
          defaultValue: 'targeted',
          input: false,
        },
        optInAllowed: {
          type: 'boolean' as const,
          required: true,
          defaultValue: false,
          input: false,
        },
        updatedBy: { type: 'string' as const, required: false, input: false },
        updatedAt: {
          type: 'date' as const,
          required: true,
          input: false,
          defaultValue: () => new Date(),
        },
      },
    },
    [FEATURE_GRANT_MODEL]: {
      modelName: FEATURE_GRANT_MODEL,
      fields: {
        // The person's account. Deleting the user deletes their grants and opt-ins.
        userId: {
          type: 'string' as const,
          required: true,
          input: false,
          references: { model: 'user', field: 'id', onDelete: 'cascade' as const },
        },
        key: { type: 'string' as const, required: true, input: false },
        source: { type: 'string' as const, required: true, input: false },
        decidedBy: { type: 'string' as const, required: false, input: false },
        createdAt: {
          type: 'date' as const,
          required: true,
          input: false,
          defaultValue: () => new Date(),
        },
      },
      // One row per person and key: what makes grant and opt-in idempotent under concurrency.
      indexes: [{ fields: ['userId', 'key'] as [string, string], unique: true }],
    },
  }
}
