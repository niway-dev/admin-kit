import {
  type AddonDefinition,
  type Can,
  type HostAdapter,
  type HostUser,
  type RouteDefinition,
  assertValidActions,
  describeActions,
  describeOperations,
  permittedActions,
  resolveMaxBatchSize,
} from '@admin-kit/core'
import * as z from 'zod'
import {
  INVITATION_MODEL,
  INVITATION_STATUSES,
  PEOPLE_CONTRACT_VERSION,
  USER_STATUSES,
  buildModels,
  type PeopleCoreOptions,
} from './model'
import { MAX_LIMIT, createPeopleService } from './service'

/** @experimental */
export type PeopleDefinitionOptions<
  Ctx,
  Extra extends Record<string, unknown> = Record<string, unknown>,
> = PeopleCoreOptions<Ctx, Extra> & {
  /** Where invitations live, who is calling, and the logger. */
  host: HostAdapter<Ctx>
}

/**
 * People as a host-neutral add-on: the host's accounts, optional invitations and
 * the host's own data on each person. `people()` is the Better Auth adapter.
 *
 * @experimental
 */
export function peopleDefinition<
  Ctx = unknown,
  Extra extends Record<string, unknown> = Record<string, unknown>,
>(options: PeopleDefinitionOptions<Ctx, Extra>) {
  const actions = options.actions ?? []
  assertValidActions(actions as never)
  const maxBatchSize = resolveMaxBatchSize(options.maxBatchSize, 'people')
  const service = createPeopleService<Ctx, Extra>(options)
  const { invitationOptions } = service

  const page = {
    limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
    offset: z.coerce.number().int().min(0).optional(),
  }
  const search = z.string().trim().max(200).optional()
  const schemas = {
    list: z.object({
      ...page,
      search,
      status: z.enum([...USER_STATUSES, 'all']).optional(),
      cursor: z.string().max(1000).optional(),
    }),
    setStatus: z.object({
      userId: z.string().min(1),
      status: z.enum(USER_STATUSES),
      reason: z.string().trim().max(500).optional(),
      /** When the block ends, as an ISO instant with `Z` or an offset. Only with `blocked`. */
      expiresAt: z.iso.datetime({ offset: true }).optional(),
    }),
    runAction: z.object({
      actionId: z.string().min(1),
      userIds: z.array(z.string().min(1)).min(1).max(maxBatchSize),
    }),
    invitations: z.object({ ...page, search, status: z.enum(INVITATION_STATUSES).optional() }),
    // Addresses are validated one by one, so one typo does not refuse the others.
    invite: z.object({ emails: z.array(z.string().max(320)).min(1).max(maxBatchSize) }),
    revoke: z.object({ ids: z.array(z.string().min(1)).min(1).max(maxBatchSize) }),
  }

  const route = <Input, Output>(definition: RouteDefinition<Ctx, Input, Output>) => definition

  const canSetStatus = (can: Can | undefined) =>
    options.directory.setUserStatus !== undefined && (!can || can('people.status'))

  const routes = {
    peopleConfig: route({
      id: 'peopleConfig',
      method: 'GET',
      path: '/people/config',
      auth: 'admin',
      operation: 'people.read',
      handler: async ({ ctx, can }) => ({
        contractVersion: PEOPLE_CONTRACT_VERSION,
        models: invitationOptions.enabled ? { invitation: INVITATION_MODEL } : {},
        invitationsEnabled: invitationOptions.enabled,
        invitationMode: invitationOptions.mode,
        signUpUrl: invitationOptions.signUpUrl,
        canSetStatus: canSetStatus(can),
        canSetBlockExpiry: canSetStatus(can) && options.directory.supportsBlockExpiry === true,
        actions: describeActions(permittedActions('people', actions, can)),
        maxBatchSize,
        counts: await service.counts(ctx),
        ...describeOperations('people', can),
      }),
    }),

    peopleList: route({
      id: 'peopleList',
      method: 'GET',
      path: '/people/list',
      auth: 'admin',
      operation: 'people.read',
      input: schemas.list,
      handler: async ({ ctx, input, can }) => {
        const page = await service.list(ctx, {
          ...input,
          search: input.search || undefined,
          limit: input.limit ?? 25,
        })
        // A block reason is a moderator's note: only whoever may block reads it.
        if (!can || can('people.status')) return page
        return { ...page, users: page.users.map(withoutReason) }
      },
    }),

    peopleSetStatus: route({
      id: 'peopleSetStatus',
      method: 'POST',
      path: '/people/set-status',
      auth: 'admin',
      operation: 'people.status',
      input: schemas.setStatus,
      handler: ({ ctx, input, user }) => service.setStatus(ctx, input, signedIn(user)),
    }),

    peopleRunAction: route({
      id: 'peopleRunAction',
      method: 'POST',
      path: '/people/run-action',
      auth: 'admin',
      operation: ({ actionId }) => `people.action.${actionId}`,
      input: schemas.runAction,
      handler: ({ ctx, input }) => service.runAction(ctx, input.actionId, input.userIds),
    }),

    peopleInvitations: route({
      id: 'peopleInvitations',
      method: 'GET',
      path: '/people/invitations',
      auth: 'admin',
      operation: 'people.read',
      input: schemas.invitations,
      handler: ({ ctx, input }) => service.listInvitations(ctx, input),
    }),

    peopleInvite: route({
      id: 'peopleInvite',
      method: 'POST',
      path: '/people/invitations/create',
      auth: 'admin',
      operation: 'people.invite',
      input: schemas.invite,
      handler: ({ ctx, input, user }) => service.invite(ctx, input.emails, signedIn(user)),
    }),

    peopleRevoke: route({
      id: 'peopleRevoke',
      method: 'POST',
      path: '/people/invitations/revoke',
      auth: 'admin',
      operation: 'people.revoke',
      input: schemas.revoke,
      handler: ({ ctx, input, user }) => service.revoke(ctx, input.ids, signedIn(user)),
    }),
  }

  const invitationRoutes: readonly string[] = ['peopleInvitations', 'peopleInvite', 'peopleRevoke']

  const definition = {
    id: 'people' as const,
    models: buildModels({ invitations: invitationOptions.enabled }),
    routes: Object.values(routes).filter(
      (entry) => invitationOptions.enabled || !invitationRoutes.includes(entry.id),
    ),
    triggers: { userSignedUp: service.userSignedUp },
    api: { isInvited: service.isInvited },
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

function withoutReason<User extends { banReason?: string | null }>(user: User): User {
  const copy = { ...user }
  delete copy.banReason
  return copy
}

/** On `admin` routes `executeRoute` has already resolved the caller. */
function signedIn(user: HostUser | null): HostUser {
  return user as HostUser
}

export type PeopleDefinition<
  Ctx = unknown,
  Extra extends Record<string, unknown> = Record<string, unknown>,
> = ReturnType<typeof peopleDefinition<Ctx, Extra>>
