import {
  type AddonDefinition,
  type HostAdapter,
  type HostUser,
  type RouteDefinition,
  describeOperations,
} from '@admin-kit/core'
import * as z from 'zod'
import {
  FEEDBACK_BODY_MAX,
  FEEDBACK_CONTRACT_VERSION,
  FEEDBACK_ITEM_MODEL,
  FEEDBACK_STATUSES,
  FEEDBACK_TITLE_MAX,
  FEEDBACK_VOTE_MODEL,
  type FeedbackCoreOptions,
  buildModels,
} from './model'
import { MAX_LIMIT, PUBLIC_MAX_LIMIT, createFeedbackService } from './service'

const DEFAULT_RATE_LIMIT = {
  submit: { window: 60, max: 5 },
  vote: { window: 60, max: 30 },
  list: { window: 60, max: 60 },
}

/** @experimental */
export type FeedbackDefinitionOptions<Ctx> = FeedbackCoreOptions & {
  /** Where feedback lives, who is calling, and the logger. */
  host: HostAdapter<Ctx>
}

/**
 * The feedback inbox as a host-neutral add-on: signed-in people suggest and
 * vote, a moderator decides what others see. `feedback()` is the Better Auth
 * adapter.
 *
 * @experimental
 */
export function feedbackDefinition<Ctx = unknown>(options: FeedbackDefinitionOptions<Ctx>) {
  const honeypotField = options.honeypotField ?? 'website'
  if (['title', 'body', 'category'].includes(honeypotField)) {
    throw new Error(`honeypotField "${honeypotField}" collides with a field of the form`)
  }
  const service = createFeedbackService<Ctx>(options)

  const title = z.string().trim().min(1).max(FEEDBACK_TITLE_MAX)
  const body = z.string().trim().min(1).max(FEEDBACK_BODY_MAX)
  const id = z.string().min(1).max(200)
  const category = z.string().max(40).optional()
  const status = z.enum(FEEDBACK_STATUSES)
  const page = (max: number) => ({
    status: status.optional(),
    category,
    limit: z.coerce.number().int().min(1).max(max).optional(),
    offset: z.coerce.number().int().min(0).optional(),
  })
  const schemas = {
    submit: z.object({
      title,
      body,
      category,
      [honeypotField]: z.string().max(500).optional(),
    }) as unknown as z.ZodType<
      { title: string; body: string; category?: string; [key: string]: string | undefined },
      { title: string; body: string; category?: string; [key: string]: string | undefined }
    >,
    publicList: z.object(page(PUBLIC_MAX_LIMIT)),
    vote: z.object({ itemId: id, voted: z.boolean() }),
    list: z.object({ ...page(MAX_LIMIT), visibility: z.enum(['published', 'private']).optional() }),
    publish: z.object({ id, title, body }),
    unpublish: z.object({ id }),
    setStatus: z.object({ id, status }),
  }

  const rate = options.rateLimit === false ? undefined : options.rateLimit
  const limit = (name: keyof typeof DEFAULT_RATE_LIMIT) =>
    options.rateLimit === false
      ? null
      : { key: `feedback-${name}`, ...DEFAULT_RATE_LIMIT[name], ...rate?.[name] }

  const route = <Input, Output>(definition: RouteDefinition<Ctx, Input, Output>) => definition

  const routes = {
    feedbackSubmit: route({
      id: 'feedbackSubmit',
      method: 'POST',
      path: '/feedback/submit',
      auth: 'user',
      input: schemas.submit,
      captcha: true,
      rateLimit: limit('submit'),
      noStore: true,
      handler: ({ ctx, input, user }) =>
        service.submit(ctx, signedIn(user), {
          title: input.title,
          body: input.body,
          category: input.category,
          honeypot: input[honeypotField],
        }),
    }),

    feedbackPublic: route({
      id: 'feedbackPublic',
      method: 'GET',
      path: '/feedback/public',
      auth: 'optional-user',
      input: schemas.publicList,
      rateLimit: limit('list'),
      noStore: true,
      handler: ({ ctx, input, user }) => service.listPublic(ctx, user, input),
    }),

    feedbackVote: route({
      id: 'feedbackVote',
      method: 'POST',
      path: '/feedback/vote',
      auth: 'user',
      input: schemas.vote,
      rateLimit: limit('vote'),
      noStore: true,
      handler: ({ ctx, input, user }) => service.vote(ctx, signedIn(user), input),
    }),

    feedbackConfig: route({
      id: 'feedbackConfig',
      method: 'GET',
      path: '/feedback/config',
      auth: 'admin',
      operation: 'feedback.read',
      // `operations` differs per caller.
      noStore: true,
      handler: async ({ ctx, can }) => ({
        contractVersion: FEEDBACK_CONTRACT_VERSION,
        models: { item: FEEDBACK_ITEM_MODEL, vote: FEEDBACK_VOTE_MODEL },
        statuses: [...FEEDBACK_STATUSES],
        categories: service.categories,
        limits: { title: FEEDBACK_TITLE_MAX, body: FEEDBACK_BODY_MAX },
        counts: await service.counts(ctx),
        ...describeOperations('feedback', can),
      }),
    }),

    feedbackList: route({
      id: 'feedbackList',
      method: 'GET',
      path: '/feedback/list',
      auth: 'admin',
      operation: 'feedback.read',
      input: schemas.list,
      noStore: true,
      handler: ({ ctx, input }) => service.list(ctx, input),
    }),

    feedbackPublish: route({
      id: 'feedbackPublish',
      method: 'POST',
      path: '/feedback/publish',
      auth: 'admin',
      operation: 'feedback.publish',
      input: schemas.publish,
      handler: ({ ctx, input }) => service.publish(ctx, input),
    }),

    feedbackUnpublish: route({
      id: 'feedbackUnpublish',
      method: 'POST',
      path: '/feedback/unpublish',
      auth: 'admin',
      operation: 'feedback.publish',
      input: schemas.unpublish,
      handler: ({ ctx, input }) => service.unpublish(ctx, input.id),
    }),

    feedbackSetStatus: route({
      id: 'feedbackSetStatus',
      method: 'POST',
      path: '/feedback/set-status',
      auth: 'admin',
      operation: 'feedback.status',
      input: schemas.setStatus,
      handler: ({ ctx, input }) => service.setStatus(ctx, input),
    }),
  }

  const definition = {
    id: 'feedback' as const,
    models: buildModels(),
    routes: Object.values(routes),
  } satisfies AddonDefinition<Ctx>

  return {
    ...definition,
    /** The routes by id, each with its own input and output types. */
    route: routes,
    /** The input schemas, for transports that validate before the route runs. */
    schemas,
    service,
  }
}

/** On `user` routes `executeRoute` has already resolved the caller. */
function signedIn(user: HostUser | null): HostUser {
  return user as HostUser
}

export type FeedbackDefinition<Ctx = unknown> = ReturnType<typeof feedbackDefinition<Ctx>>
