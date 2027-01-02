import type { ModelDefinition } from '@admin-kit/core'

/** The version of the `/feedback/*` response contract. */
export const FEEDBACK_CONTRACT_VERSION = 1

/** The schema keys of the two models this add-on owns. */
export const FEEDBACK_ITEM_MODEL = 'feedbackItem'
export const FEEDBACK_VOTE_MODEL = 'feedbackVote'

/** A `closed` item takes no more votes, and none can be withdrawn. */
export const FEEDBACK_STATUSES = ['open', 'planned', 'in_progress', 'shipped', 'closed'] as const
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number]

export const FEEDBACK_TITLE_MAX = 140
export const FEEDBACK_BODY_MAX = 2000

export type FeedbackItemRow = {
  id: string
  userId: string
  /** What the submitter wrote. Only admins read it. */
  title: string
  body: string
  category: string | null
  status: FeedbackStatus
  published: boolean
  /** The wording a moderator approved. Only this is shown to other people. */
  publicTitle: string | null
  publicBody: string | null
  createdAt: Date
  updatedAt: Date
  /** The first publication: republishing keeps it, so the public order is stable. */
  publishedAt: Date | null
}

export type FeedbackVoteRow = {
  id: string
  itemId: string
  userId: string
  /** `itemId:userId`, unique: one vote per person per item on every host. */
  voteKey: string
  createdAt: Date
}

export type FeedbackRateLimit = { window: number; max: number }

/** The options every host shares; `feedback()` adds the Better Auth ones. */
export type FeedbackCoreOptions = {
  /** The categories a submitter may pick from. Without it there is no category. */
  categories?: readonly string[]
  /**
   * The hidden bot-trap field of the submit form: a filled one is answered as
   * success and stores nothing. Default: `website`.
   */
  honeypotField?: string
  /**
   * Per-IP limits. `false` turns them off. On Better Auth its limiter enforces
   * them when the host enables it (on by default in production).
   */
  rateLimit?:
    | false
    | {
        submit?: Partial<FeedbackRateLimit>
        vote?: Partial<FeedbackRateLimit>
        list?: Partial<FeedbackRateLimit>
      }
}

export function resolveCategories(categories: readonly string[] = []): string[] {
  const resolved = categories.map((category) => category.trim())
  if (resolved.some((category) => category === '' || category.length > 40)) {
    throw new Error('feedback: a category must have 1 to 40 characters')
  }
  if (new Set(resolved).size !== resolved.length) {
    throw new Error('feedback: categories must be unique')
  }
  return resolved
}

/** The models as host-neutral definitions, for any schema port. @experimental */
export function buildModels() {
  const userId = {
    type: 'string',
    required: true,
    index: true,
    input: false,
    // Deleting an account removes what it wrote and how it voted.
    references: { model: 'user', field: 'id', onDelete: 'cascade' },
  } as const
  const createdAt = {
    type: 'date',
    required: true,
    index: true,
    input: false,
    defaultValue: () => new Date(),
  } as const

  const item: ModelDefinition = {
    key: FEEDBACK_ITEM_MODEL,
    defaultName: FEEDBACK_ITEM_MODEL,
    fields: {
      userId,
      title: { type: 'string', required: true, input: false },
      body: { type: 'string', required: true, input: false },
      category: { type: 'string', required: false, index: true, input: false },
      status: { type: [...FEEDBACK_STATUSES], required: true, index: true, input: false },
      published: { type: 'boolean', required: true, index: true, input: false },
      publicTitle: { type: 'string', required: false, input: false },
      publicBody: { type: 'string', required: false, input: false },
      createdAt,
      updatedAt: { type: 'date', required: true, input: false, defaultValue: () => new Date() },
      publishedAt: { type: 'date', required: false, index: true, input: false },
    },
  }

  const vote: ModelDefinition = {
    key: FEEDBACK_VOTE_MODEL,
    defaultName: FEEDBACK_VOTE_MODEL,
    fields: {
      itemId: {
        type: 'string',
        required: true,
        index: true,
        input: false,
        references: { model: FEEDBACK_ITEM_MODEL, field: 'id', onDelete: 'cascade' },
      },
      userId,
      voteKey: { type: 'string', required: true, unique: true, input: false },
      createdAt,
    },
  }

  return [item, vote]
}
