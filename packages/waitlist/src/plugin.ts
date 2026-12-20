import {
  type AdditionalFields,
  type BetterAuthCtx,
  assertUntrustedInputCanFillRequired,
  assertValidAccess,
  assertNoReservedFields,
  assertValidActions,
  betterAuthHost,
  describeActions,
  describeFields,
  ENTRY_STATUSES,
  fromAuthContext,
  fromEndpoint,
  KitError,
  requireAdmin,
  betterAuthAdminCheck,
  toApiError,
  untrustedFieldsShape,
  untrustedInputFields,
  resolveMaxBatchSize,
  warnUnsafeRateLimitConfig,
} from '@admin-kit/core'
import * as z from 'zod'
import { createAuthEndpoint } from 'better-auth/api'
import { mergeSchema } from 'better-auth/db'
import {
  BASE_FIELDS,
  DEFAULT_RATE_LIMIT,
  WAITLIST_MODEL,
  buildSchema,
  type WaitlistOptions,
} from './model'
import { MAX_LIMIT, createWaitlistService } from './service'

/** The user row as Better Auth's database hooks pass it. */
type HostUserRow = { id: string; email: string; name?: string | null; emailVerified?: boolean }

const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254))

/**
 * The waitlist as a Better Auth server plugin: the `waitlistEntry` model, the
 * public and admin endpoints under `/waitlist/*`, and the sign-up trigger that
 * completes an approved entry.
 */
export const waitlist = <const F extends AdditionalFields = {}>(
  options: WaitlistOptions<F> = {},
) => {
  const additionalFields = (options.additionalFields ?? {}) as AdditionalFields
  const actions = options.actions ?? []
  assertNoReservedFields(additionalFields, BASE_FIELDS)
  assertUntrustedInputCanFillRequired(additionalFields, 'the public /waitlist/join')
  assertValidActions(actions as never)

  const honeypotField = options.honeypotField ?? 'website'
  if (
    honeypotField in additionalFields ||
    (BASE_FIELDS as readonly string[]).includes(honeypotField)
  ) {
    throw new Error(`honeypotField "${honeypotField}" collides with a field of the model`)
  }

  if (options.access && options.isAdmin) {
    throw new Error('waitlist: pass either access or isAdmin, not both')
  }
  if (options.access) assertValidAccess(options.access)
  const isAdmin =
    options.access ?? options.isAdmin ?? (betterAuthAdminCheck(options.adminRoles) as never)
  const service = createWaitlistService<BetterAuthCtx>({
    host: betterAuthHost,
    email: options.email,
    hooks: (options.hooks ?? {}) as never,
    actions: actions as never,
    fields: additionalFields,
    requireVerifiedEmail: options.requireVerifiedEmail !== false,
    statusTokenExpiresIn: options.statusTokenExpiresIn,
  })

  const sortable = [...BASE_FIELDS, ...Object.keys(additionalFields)] as [string, ...string[]]
  const joinBody = z.object({
    email: emailSchema,
    source: z.string().trim().min(1).max(100).optional(),
    locale: z.string().trim().min(1).max(35).optional(),
    [honeypotField]: z.string().max(500).optional(),
    // Reference fields are refused: the kit cannot check that an anonymous
    // caller may point the entry at that organization or team.
    ...untrustedFieldsShape(additionalFields),
  })

  /** Runs an admin endpoint body: 401/403 first, then the work, with kit errors mapped to HTTP. */
  const asAdmin = async <T>(
    endpoint: Parameters<typeof fromEndpoint>[0],
    work: (ctx: BetterAuthCtx, actor: Awaited<ReturnType<typeof requireAdmin>>) => Promise<T>,
  ): Promise<T> => {
    try {
      const ctx = fromEndpoint(endpoint)
      const actor = await requireAdmin(betterAuthHost, ctx, isAdmin)
      return await work(ctx, actor)
    } catch (error) {
      return toApiError(error)
    }
  }

  const decisionBody = z.object({ id: z.string().min(1) })
  const maxBatchSize = resolveMaxBatchSize(options.maxBatchSize, 'waitlist')
  const idsSchema = z.array(z.string().min(1)).min(1).max(maxBatchSize)
  const bulkBody = z.object({ ids: idsSchema })

  /** A single approve/reject: the entry must exist and still be pending. */
  const decideOne = async (
    ctx: BetterAuthCtx,
    transition: 'approve' | 'reject',
    id: string,
    actor: Awaited<ReturnType<typeof requireAdmin>>,
  ) => {
    const result = await service.decide(ctx, transition, [id], actor)
    if (result.notFound.length > 0) {
      throw new KitError('NOT_FOUND', 'ENTRY_NOT_FOUND', 'Entry not found')
    }
    const skipped = result.skipped[0]
    if (skipped) {
      throw new KitError('CONFLICT', 'ENTRY_NOT_PENDING', `Entry is already ${skipped.status}`)
    }
    const failure = result.hookFailures[0]
    return { entry: result.updated[0], ...(failure ? { hookError: failure.error } : {}) }
  }

  const rate = options.rateLimit === false ? null : options.rateLimit
  const joinLimit = { ...DEFAULT_RATE_LIMIT.join, ...rate?.join }
  const statusLimit = { ...DEFAULT_RATE_LIMIT.status, ...rate?.status }

  return {
    id: 'waitlist' as const,
    schema: mergeSchema(
      buildSchema(additionalFields),
      options.schema as Parameters<typeof mergeSchema>[1],
    ),
    rateLimit:
      options.rateLimit === false
        ? []
        : [
            { pathMatcher: (path: string) => path === '/waitlist/join', ...joinLimit },
            { pathMatcher: (path: string) => path === '/waitlist/status', ...statusLimit },
          ],

    // Sign-up is the trigger: an entry with the new user's email links to the
    // user, and an approved one completes. With `requireVerifiedEmail` (the
    // default) that waits for a verified email, so the user update that marks
    // the email verified is a trigger too.
    init(authContext: Parameters<typeof fromAuthContext>[0]) {
      warnUnsafeRateLimitConfig(authContext)
      const linkUser = async (
        user: HostUserRow,
        context: Parameters<typeof fromAuthContext>[1],
      ) => {
        try {
          await service.userSignedUp(fromAuthContext(authContext, context), {
            id: user.id,
            email: user.email,
            name: user.name,
            emailVerified: user.emailVerified === true,
          })
        } catch (error) {
          authContext.logger.error('admin-kit: completing the waitlist entry failed', error)
        }
      }
      return {
        options: {
          databaseHooks: {
            user: {
              create: { after: linkUser },
              update: { after: linkUser },
            },
          },
        },
      }
    },

    endpoints: {
      waitlistJoin: createAuthEndpoint(
        '/waitlist/join',
        { method: 'POST', body: joinBody },
        async (c) => {
          try {
            const { email, source, locale, ...rest } = c.body as Record<string, unknown> & {
              email: string
              source?: string
              locale?: string
            }
            const honeypot = rest[honeypotField]
            const fields = Object.fromEntries(
              Object.keys(untrustedInputFields(additionalFields))
                .filter((name) => rest[name] !== undefined)
                .map((name) => [name, rest[name]]),
            )
            return c.json(
              await service.join(fromEndpoint(c), {
                email,
                source,
                locale,
                honeypot: typeof honeypot === 'string' ? honeypot : undefined,
                fields,
              }),
            )
          } catch (error) {
            return toApiError(error)
          }
        },
      ),

      // Public, but it only answers someone who proved they own the email:
      // the holder of the token `onJoin` received, or the signed-in user about
      // their own email. It never takes an email to look up.
      waitlistStatus: createAuthEndpoint(
        '/waitlist/status',
        { method: 'GET', query: z.object({ token: z.string().min(1).max(2000).optional() }) },
        async (c) => {
          try {
            const ctx = fromEndpoint(c)
            const token = c.query?.token
            if (token) return c.json(await service.status(ctx, { token }))
            const user = await betterAuthHost.getUser(ctx)
            if (!user) {
              throw new KitError(
                'UNAUTHORIZED',
                'UNAUTHORIZED',
                'Sign in or open the link from your email',
              )
            }
            return c.json(await service.status(ctx, { user }))
          } catch (error) {
            return toApiError(error)
          }
        },
      ),

      // Public on purpose: the join form renders its inputs from this. It
      // carries labels and types, never actions, counts or the honeypot name
      // (a bot that read it could skip the trap).
      waitlistFields: createAuthEndpoint('/waitlist/fields', { method: 'GET' }, (c) =>
        c.json({ fields: describeFields(untrustedInputFields(additionalFields)) }),
      ),

      waitlistConfig: createAuthEndpoint('/waitlist/config', { method: 'GET' }, (c) =>
        asAdmin(c, async () =>
          c.json({
            model: WAITLIST_MODEL,
            statuses: [...ENTRY_STATUSES],
            fields: describeFields(additionalFields),
            actions: describeActions(actions as never),
            maxBatchSize,
          }),
        ),
      ),

      waitlistList: createAuthEndpoint(
        '/waitlist/list',
        {
          method: 'GET',
          query: z.object({
            status: z.enum(ENTRY_STATUSES).optional(),
            search: z.string().trim().min(1).max(254).optional(),
            source: z.string().min(1).max(100).optional(),
            locale: z.string().min(1).max(35).optional(),
            hookStatus: z.enum(['ok', 'failed']).optional(),
            sortBy: z.enum(sortable).optional(),
            sortDirection: z.enum(['asc', 'desc']).optional(),
            limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
            offset: z.coerce.number().int().min(0).optional(),
          }),
        },
        (c) => asAdmin(c, async (ctx) => c.json(await service.list(ctx, c.query))),
      ),

      waitlistStats: createAuthEndpoint('/waitlist/stats', { method: 'GET' }, (c) =>
        asAdmin(c, async (ctx) => c.json(await service.stats(ctx))),
      ),

      waitlistApprove: createAuthEndpoint(
        '/waitlist/approve',
        { method: 'POST', body: decisionBody },
        (c) =>
          asAdmin(c, async (ctx, actor) =>
            c.json(await decideOne(ctx, 'approve', c.body.id, actor)),
          ),
      ),

      waitlistReject: createAuthEndpoint(
        '/waitlist/reject',
        { method: 'POST', body: decisionBody },
        (c) =>
          asAdmin(c, async (ctx, actor) =>
            c.json(await decideOne(ctx, 'reject', c.body.id, actor)),
          ),
      ),

      waitlistBulkApprove: createAuthEndpoint(
        '/waitlist/bulk-approve',
        { method: 'POST', body: bulkBody },
        (c) =>
          asAdmin(c, async (ctx, actor) =>
            c.json(await service.decide(ctx, 'approve', c.body.ids, actor)),
          ),
      ),

      waitlistBulkReject: createAuthEndpoint(
        '/waitlist/bulk-reject',
        { method: 'POST', body: bulkBody },
        (c) =>
          asAdmin(c, async (ctx, actor) =>
            c.json(await service.decide(ctx, 'reject', c.body.ids, actor)),
          ),
      ),

      waitlistRunAction: createAuthEndpoint(
        '/waitlist/run-action',
        {
          method: 'POST',
          body: z.object({ actionId: z.string().min(1), ids: idsSchema }),
        },
        (c) =>
          asAdmin(c, async (ctx) =>
            c.json(await service.runAction(ctx, c.body.actionId, c.body.ids)),
          ),
      ),

      // Runs each entry's failed latest hook again; never moves the status.
      waitlistRetryHook: createAuthEndpoint(
        '/waitlist/retry-hook',
        { method: 'POST', body: bulkBody },
        (c) =>
          asAdmin(c, async (ctx, actor) =>
            c.json(await service.retryHooks(ctx, c.body.ids, actor)),
          ),
      ),
    },
  }
}

export type WaitlistPlugin = ReturnType<typeof waitlist>
