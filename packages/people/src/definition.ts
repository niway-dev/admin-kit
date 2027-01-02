import {
  type AddonDefinition,
  type Can,
  type HostAdapter,
  type HostUser,
  KitError,
  OPERATION_DENIED,
  type PermissionId,
  type RouteDefinition,
  type UserDataProvider,
  type UserHistoryReader,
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
  INVITE_CODE_MODEL,
  MAX_CODE_LABEL_LENGTH,
  MAX_CODE_EXPIRY,
  MAX_CODE_USES,
  MAX_FILTER_TAGS,
  MAX_NAME_LENGTH,
  MAX_NOTE_LENGTH,
  PEOPLE_CONTRACT_VERSION,
  SEGMENT_LIMIT,
  USER_STATUSES,
  buildModels,
  type PeopleCoreOptions,
} from './model'
import {
  DATA_MODULES,
  type DataModule,
  type PrivacyServiceOptions,
  createPrivacyService,
} from './privacy'
import { type ActivitySource, HISTORY_MODULES, type HistoryModule } from './history'
import { MAX_LIMIT, createPeopleService } from './service'
import { parseTagIds } from './audiences'
import { MAX_NOTE_PAGE, type NoteRights } from './notes'
import { MAX_CODE_PAGE } from './invite-codes'

/** @experimental */
export type PeopleDefinitionOptions<
  Ctx,
  Extra extends Record<string, unknown> = Record<string, unknown>,
> = PeopleCoreOptions<Ctx, Extra> & {
  /** Where invitations live, who is calling, and the logger. */
  host: HostAdapter<Ctx>
  /**
   * Whether the caller may read a sibling add-on's history, decided by that
   * add-on's own admin and permission rules instead of People's. For a transport
   * where each add-on has its own; without it, People's map needs `<module>.read`.
   */
  historyAccess?: (ctx: Ctx, module: HistoryModule) => boolean | Promise<boolean>
  /** The same for a sibling's rows in an account export. */
  dataAccess?: (ctx: Ctx, module: DataModule) => boolean | Promise<boolean>
  /**
   * Whether an account belongs to staff, who are never deleted here. Default:
   * its role list contains `admin`.
   */
  isStaff?: PrivacyServiceOptions<Ctx>['isStaff']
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
  const { invitationOptions, audiences, inviteCodes, inviteCodesEnabled } = service
  const tagsEnabled = options.tags === true
  const notesEnabled = options.notes === true
  const sessionsEnabled = options.sessions === true
  const { notes, sessions } = service
  const exportEnabled = Boolean(options.accountExport)
  const deletionEnabled = options.accountDeletion !== undefined
  if (deletionEnabled && typeof options.accountDeletion!.confirm !== 'function') {
    throw new Error('people: accountDeletion needs a confirm function')
  }
  const privacy = createPrivacyService<Ctx>(options as unknown as PrivacyServiceOptions<Ctx>)

  const page = {
    limit: z.coerce.number().int().min(1).max(MAX_LIMIT).optional(),
    offset: z.coerce.number().int().min(0).optional(),
  }
  const search = z.string().trim().max(200).optional()
  // Set by `wire`, before any request runs.
  let siblingHistory: { id: HistoryModule; read: UserHistoryReader<Ctx> }[] = []

  const listShape = {
    ...page,
    search,
    status: z.enum([...USER_STATUSES, 'all']).optional(),
    cursor: z.string().max(1000).optional(),
  }
  /** Comma-separated tag ids, all required of each match. */
  const tagList = z.string().max(3000).optional()
  const id = z.string().min(1).max(255)
  const name = z.string().trim().min(1).max(MAX_NAME_LENGTH)
  const tagIds = z.array(id).min(1).max(MAX_FILTER_TAGS)
  const userIds = z.array(id).min(1).max(maxBatchSize)
  const segment = {
    name,
    status: z.enum([...USER_STATUSES, 'all']).default('all'),
    search: z.string().trim().max(200).default(''),
    tagIds: z.array(id).max(MAX_FILTER_TAGS).default([]),
  }

  const noteBody = z.string().trim().min(1).max(MAX_NOTE_LENGTH)
  const noteRef = { userId: id, id, version: z.number().int().min(1) }

  const schemas = {
    // No author field: the author is whoever is signed in.
    notes: z.object({
      userId: id,
      limit: z.coerce.number().int().min(1).max(MAX_NOTE_PAGE).optional(),
      offset: page.offset,
    }),
    createNote: z.object({ userId: id, body: noteBody }),
    updateNote: z.object({ ...noteRef, body: noteBody }),
    deleteNote: z.object(noteRef),
    sessions: z.object({ userId: id }),
    inviteCodes: z.object({
      limit: z.coerce.number().int().min(1).max(MAX_CODE_PAGE).optional(),
      offset: z.coerce.number().int().min(0).max(1_000_000).optional(),
    }),
    createInviteCode: z.object({
      label: z.string().trim().max(MAX_CODE_LABEL_LENGTH).optional(),
      maxUses: z.number().int().min(1).max(MAX_CODE_USES),
      /** An ISO instant with `Z` or an offset. Without it the code never expires. */
      expiresAt: z
        .string()
        .max(40)
        .pipe(z.iso.datetime({ offset: true }))
        .optional(),
    }),
    revokeSession: z.object({ userId: id, sessionId: id }),
    createTag: z.object({ name }),
    renameTag: z.object({ id, name }),
    byId: z.object({ id }),
    assignTags: z.object({ tagIds, userIds }),
    createSegment: z.object(segment),
    updateSegment: z.object({ id, ...segment }),
    targets: z.object({
      search,
      status: z.enum([...USER_STATUSES, 'all']).optional(),
      tags: tagList,
    }),
    profile: z.object({ userId: z.string().min(1).max(255) }),
    account: z.object({ userId: id }),
    downloadExport: z.object({ token: z.string().min(1).max(2000) }),
    deleteAccount: z.object({ userId: id, email: z.string().max(320).default('') }),
    // Without tags the schema is the one it always was.
    list: z.object({
      ...listShape,
      ...((tagsEnabled ? { tags: tagList } : {}) as { tags: typeof tagList }),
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

  /** What the directory can do with sessions and this caller may. */
  const sessionCapabilities = (can: Can | undefined) => {
    const { directory } = options
    const may = (operation: PermissionId) => !can || (can('people.read') && can(operation))
    return {
      sessionsEnabled: true,
      canListSessions: directory.listUserSessions !== undefined && may('people.sessions.read'),
      canRevokeSession: directory.revokeUserSession !== undefined && may('people.sessions.revoke'),
      canRevokeAllSessions:
        directory.revokeAllUserSessions !== undefined && may('people.sessions.revoke-all'),
    }
  }

  /** The operations this install has: without tags, `people.tags` does nothing. */
  const peopleOperations = (can: Can | undefined, codes: boolean) => {
    const { operations } = describeOperations('people', can)
    if (!operations) return {}
    return {
      operations: operations.filter(
        (id) =>
          (tagsEnabled || id !== 'people.tags') &&
          (notesEnabled || !id.startsWith('people.notes.')) &&
          (codes || !id.startsWith('people.invite-codes.')) &&
          (exportEnabled || id !== 'people.export') &&
          (deletionEnabled || id !== 'people.delete') &&
          (sessionsEnabled || !id.startsWith('people.sessions.')),
      ),
    }
  }

  const routes = {
    peopleConfig: route({
      id: 'peopleConfig',
      method: 'GET',
      path: '/people/config',
      auth: 'admin',
      operation: 'people.read',
      handler: async ({ ctx, can }) => {
        // Asked for but without an atomic write, invite codes are reported as absent.
        const codes = inviteCodesEnabled && inviteCodes.supported(ctx)
        return {
          contractVersion: PEOPLE_CONTRACT_VERSION,
          models: {
            ...(invitationOptions.enabled ? { invitation: INVITATION_MODEL } : {}),
            ...(codes ? { inviteCode: INVITE_CODE_MODEL } : {}),
          },
          invitationsEnabled: invitationOptions.enabled,
          invitationMode: invitationOptions.mode,
          signUpUrl: invitationOptions.signUpUrl,
          hasProfile: true,
          canSetStatus: canSetStatus(can),
          canSetBlockExpiry: canSetStatus(can) && options.directory.supportsBlockExpiry === true,
          actions: describeActions(permittedActions('people', actions, can)),
          maxBatchSize,
          counts: await service.counts(ctx),
          ...(tagsEnabled ? { tagsEnabled: true, segmentLimit: SEGMENT_LIMIT } : {}),
          ...(notesEnabled ? { notesEnabled: true } : {}),
          ...(sessionsEnabled ? sessionCapabilities(can) : {}),
          ...(exportEnabled && (!can || can('people.export')) ? { canExport: true } : {}),
          ...(deletionEnabled && (!can || can('people.delete')) ? { canDelete: true } : {}),
          ...(codes
            ? {
                inviteCodesEnabled: true,
                maxCodeUses: MAX_CODE_USES,
                maxCodeExpiry: MAX_CODE_EXPIRY.toISOString(),
              }
            : {}),
          ...peopleOperations(can, codes),
        }
      },
    }),

    peopleList: route({
      id: 'peopleList',
      method: 'GET',
      path: '/people/list',
      auth: 'admin',
      operation: 'people.read',
      input: schemas.list,
      handler: async ({ ctx, input, can }) => {
        const { tags, ...rest } = input
        const query = { ...rest, search: input.search || undefined, limit: input.limit ?? 25 }
        const page = tagsEnabled
          ? await service.listWithTags(ctx, { ...query, tagIds: parseTagIds(tags) })
          : await service.list(ctx, query)
        // A block reason is a moderator's note: only whoever may block reads it.
        if (!can || can('people.status')) return page
        return { ...page, users: page.users.map(withoutReason) }
      },
    }),

    peopleProfile: route({
      id: 'peopleProfile',
      method: 'GET',
      path: '/people/profile',
      auth: 'admin',
      operation: 'people.read',
      input: schemas.profile,
      handler: async ({ ctx, input, can }) => {
        // A sibling's events are its data: they need its read permission too.
        const sources: ActivitySource<Ctx>[] = siblingHistory.map(({ id, read }) => ({
          id,
          read,
          allowed: async (current: Ctx) =>
            options.historyAccess ? options.historyAccess(current, id) : !can || can(`${id}.read`),
        }))
        const profile = await service.profile(ctx, input.userId, sources)
        if (!can || can('people.status')) return profile
        return { ...profile, user: withoutReason(profile.user) }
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

  const tagRoutes = {
    peopleTags: route({
      id: 'peopleTags',
      method: 'GET',
      path: '/people/tags',
      auth: 'admin',
      operation: 'people.read',
      handler: async ({ ctx }) => ({ tags: await audiences.listTags(ctx) }),
    }),

    peopleCreateTag: route({
      id: 'peopleCreateTag',
      method: 'POST',
      path: '/people/tags/create',
      auth: 'admin',
      operation: 'people.tags',
      input: schemas.createTag,
      handler: ({ ctx, input }) => audiences.createTag(ctx, input.name),
    }),

    peopleRenameTag: route({
      id: 'peopleRenameTag',
      method: 'POST',
      path: '/people/tags/rename',
      auth: 'admin',
      operation: 'people.tags',
      input: schemas.renameTag,
      handler: ({ ctx, input }) => audiences.renameTag(ctx, input.id, input.name),
    }),

    peopleDeleteTag: route({
      id: 'peopleDeleteTag',
      method: 'POST',
      path: '/people/tags/delete',
      auth: 'admin',
      operation: 'people.tags',
      input: schemas.byId,
      handler: ({ ctx, input }) => audiences.deleteTag(ctx, input.id),
    }),

    peopleAssignTags: route({
      id: 'peopleAssignTags',
      method: 'POST',
      path: '/people/tags/assign',
      auth: 'admin',
      operation: 'people.tags',
      input: schemas.assignTags,
      handler: ({ ctx, input }) => audiences.assign(ctx, input.tagIds, input.userIds),
    }),

    peopleUnassignTags: route({
      id: 'peopleUnassignTags',
      method: 'POST',
      path: '/people/tags/unassign',
      auth: 'admin',
      operation: 'people.tags',
      input: schemas.assignTags,
      handler: ({ ctx, input }) => audiences.unassign(ctx, input.tagIds, input.userIds),
    }),

    peopleSegments: route({
      id: 'peopleSegments',
      method: 'GET',
      path: '/people/segments',
      auth: 'admin',
      operation: 'people.read',
      handler: async ({ ctx }) => ({ segments: await audiences.listSegments(ctx) }),
    }),

    peopleSegmentTargets: route({
      id: 'peopleSegmentTargets',
      method: 'GET',
      path: '/people/segments/targets',
      auth: 'admin',
      operation: 'people.read',
      input: schemas.targets,
      handler: ({ ctx, input }) =>
        audiences.targets(ctx, {
          tagIds: parseTagIds(input.tags),
          ...(input.status ? { status: input.status } : {}),
          ...(input.search ? { search: input.search } : {}),
        }),
    }),

    peopleCreateSegment: route({
      id: 'peopleCreateSegment',
      method: 'POST',
      path: '/people/segments/create',
      auth: 'admin',
      operation: 'people.tags',
      input: schemas.createSegment,
      handler: ({ ctx, input }) => audiences.createSegment(ctx, input),
    }),

    peopleUpdateSegment: route({
      id: 'peopleUpdateSegment',
      method: 'POST',
      path: '/people/segments/update',
      auth: 'admin',
      operation: 'people.tags',
      input: schemas.updateSegment,
      handler: ({ ctx, input }) => audiences.updateSegment(ctx, input.id, input),
    }),

    peopleDeleteSegment: route({
      id: 'peopleDeleteSegment',
      method: 'POST',
      path: '/people/segments/delete',
      auth: 'admin',
      operation: 'people.tags',
      input: schemas.byId,
      handler: ({ ctx, input }) => audiences.deleteSegment(ctx, input.id),
    }),
  }

  const noteRoutes = {
    peopleNotes: route({
      id: 'peopleNotes',
      method: 'GET',
      path: '/people/notes',
      auth: 'admin',
      operation: 'people.notes.read',
      input: schemas.notes,
      handler: ({ ctx, input, user, can }) =>
        notes.list(ctx, input, signedIn(user), noteRights(can)),
    }),

    peopleCreateNote: route({
      id: 'peopleCreateNote',
      method: 'POST',
      path: '/people/notes/create',
      auth: 'admin',
      operation: 'people.notes.write',
      input: schemas.createNote,
      handler: ({ ctx, input, user, can }) =>
        notes.create(ctx, input, signedIn(user), noteRights(can)),
    }),

    peopleUpdateNote: route({
      id: 'peopleUpdateNote',
      method: 'POST',
      path: '/people/notes/update',
      auth: 'admin',
      operation: 'people.notes.write',
      input: schemas.updateNote,
      handler: ({ ctx, input, user, can }) =>
        notes.update(ctx, input, signedIn(user), noteRights(can)),
    }),

    peopleDeleteNote: route({
      id: 'peopleDeleteNote',
      method: 'POST',
      path: '/people/notes/delete',
      auth: 'admin',
      // A moderator deletes without `people.notes.write`: the service asks for either.
      operation: 'people.notes.read',
      input: schemas.deleteNote,
      handler: ({ ctx, input, user, can }) =>
        notes.remove(ctx, input, signedIn(user), noteRights(can)),
    }),
  }

  // Every one also takes `people.read`: a session is data about a person.
  const sessionRoutes = {
    peopleSessions: route({
      id: 'peopleSessions',
      method: 'GET',
      path: '/people/sessions',
      auth: 'admin',
      operation: 'people.sessions.read',
      noStore: true,
      input: schemas.sessions,
      handler: ({ ctx, input, user, can }) => {
        assertMayRead(can)
        return sessions.list(ctx, input.userId, signedIn(user))
      },
    }),

    peopleRevokeSession: route({
      id: 'peopleRevokeSession',
      method: 'POST',
      path: '/people/sessions/revoke',
      auth: 'admin',
      operation: 'people.sessions.revoke',
      noStore: true,
      input: schemas.revokeSession,
      handler: ({ ctx, input, can }) => {
        assertMayRead(can)
        return sessions.revoke(ctx, input)
      },
    }),

    peopleRevokeAllSessions: route({
      id: 'peopleRevokeAllSessions',
      method: 'POST',
      path: '/people/sessions/revoke-all',
      auth: 'admin',
      operation: 'people.sessions.revoke-all',
      noStore: true,
      input: schemas.sessions,
      handler: ({ ctx, input, user, can }) => {
        assertMayRead(can)
        return sessions.revokeAll(ctx, input.userId, signedIn(user))
      },
    }),
  }

  // Every one also takes `people.read`, and answers one admin: never cached.
  const inviteCodeRoutes = {
    peopleInviteCodes: route({
      id: 'peopleInviteCodes',
      method: 'GET',
      path: '/people/invite-codes',
      auth: 'admin',
      operation: 'people.invite-codes.read',
      noStore: true,
      input: schemas.inviteCodes,
      handler: ({ ctx, input, can }) => {
        assertMayRead(can)
        return inviteCodes.list(ctx, input)
      },
    }),

    peopleCreateInviteCode: route({
      id: 'peopleCreateInviteCode',
      method: 'POST',
      path: '/people/invite-codes/create',
      auth: 'admin',
      operation: 'people.invite-codes.create',
      noStore: true,
      input: schemas.createInviteCode,
      handler: ({ ctx, input, user, can }) => {
        assertMayRead(can)
        return inviteCodes.create(ctx, input, signedIn(user))
      },
    }),

    peopleRevokeInviteCode: route({
      id: 'peopleRevokeInviteCode',
      method: 'POST',
      path: '/people/invite-codes/revoke',
      auth: 'admin',
      operation: 'people.invite-codes.revoke',
      noStore: true,
      input: schemas.byId,
      handler: ({ ctx, input, user, can }) => {
        assertMayRead(can)
        return inviteCodes.revoke(ctx, input.id, signedIn(user))
      },
    }),
  }

  /** Whether the caller may read a sibling's rows, by that add-on's rules where it has them. */
  const mayReadData = (ctx: Ctx, can: Can | undefined) => async (module: DataModule) =>
    options.dataAccess ? options.dataAccess(ctx, module) : !can || can(`${module}.read`)

  // Every one also takes `people.read`, and is about one person: never cached.
  const accountRoutes = {
    peopleAccount: route({
      id: 'peopleAccount',
      method: 'GET',
      path: '/people/account',
      auth: 'admin',
      operation: 'people.read',
      noStore: true,
      input: schemas.account,
      handler: ({ ctx, input, user, can }) =>
        privacy.overview(ctx, input.userId, signedIn(user), {
          export: !can || can('people.export'),
          delete: !can || can('people.delete'),
        }),
    }),
  }

  const exportRoutes = {
    peopleExport: route({
      id: 'peopleExport',
      method: 'POST',
      path: '/people/export',
      auth: 'admin',
      operation: 'people.export',
      noStore: true,
      input: schemas.account,
      handler: ({ ctx, input, user, can }) => {
        assertMayRead(can)
        return privacy.prepareExport(ctx, input.userId, signedIn(user), mayReadData(ctx, can))
      },
    }),

    peopleDownloadExport: route({
      id: 'peopleDownloadExport',
      method: 'POST',
      path: '/people/export/download',
      auth: 'admin',
      operation: 'people.export',
      noStore: true,
      input: schemas.downloadExport,
      handler: ({ ctx, input, user, can }) => {
        assertMayRead(can)
        return privacy.download(ctx, input.token, signedIn(user), mayReadData(ctx, can))
      },
    }),
  }

  const deletionRoutes = {
    peopleDelete: route({
      id: 'peopleDelete',
      method: 'POST',
      path: '/people/delete',
      auth: 'admin',
      operation: 'people.delete',
      noStore: true,
      input: schemas.deleteAccount,
      handler: ({ ctx, input, user, can }) => {
        assertMayRead(can)
        return privacy.deleteAccount(ctx, input, signedIn(user))
      },
    }),

    peopleDeletions: route({
      id: 'peopleDeletions',
      method: 'GET',
      path: '/people/deletions',
      auth: 'admin',
      operation: 'people.delete',
      noStore: true,
      handler: async ({ ctx, can }) => {
        assertMayRead(can)
        return { deletions: await privacy.incompleteDeletions(ctx) }
      },
    }),
  }

  const invitationRoutes: readonly string[] = ['peopleInvitations', 'peopleInvite', 'peopleRevoke']

  const definition = {
    id: 'people' as const,
    models: buildModels({
      invitations: invitationOptions.enabled,
      tags: tagsEnabled,
      notes: notesEnabled,
      inviteCodes: inviteCodesEnabled,
      deletion: deletionEnabled,
      accountLink: exportEnabled || deletionEnabled,
    }),
    routes: [
      ...Object.values(routes).filter(
        (entry) => invitationOptions.enabled || !invitationRoutes.includes(entry.id),
      ),
      ...(tagsEnabled ? Object.values(tagRoutes) : []),
      ...(notesEnabled ? Object.values(noteRoutes) : []),
      ...(sessionsEnabled ? Object.values(sessionRoutes) : []),
      ...(inviteCodesEnabled ? Object.values(inviteCodeRoutes) : []),
      ...(exportEnabled || deletionEnabled ? Object.values(accountRoutes) : []),
      ...(exportEnabled ? Object.values(exportRoutes) : []),
      ...(deletionEnabled ? Object.values(deletionRoutes) : []),
    ],
    triggers: { userSignedUp: service.userSignedUp },
    api: {
      isInvited: service.isInvited,
      /**
       * Removes what People keeps about an account: its tags, the notes about it and,
       * with `accountExport` or `accountDeletion`, the invitation it accepted. For a
       * host that deletes accounts itself on a store without foreign keys (Convex).
       */
      purgeUser: (ctx: Ctx, { userId }: { userId: string }) => privacy.purgePeople(ctx, userId),
      // Absent without tags, so whoever asks through `wire` finds no provider.
      ...(tagsEnabled
        ? { isInSegment: audiences.isInSegment, getSegment: audiences.getSegment }
        : {}),
    },
    /** Reads the history of whichever siblings are installed. */
    wire(siblings: ReadonlyMap<string, AddonDefinition<Ctx>>) {
      siblingHistory = HISTORY_MODULES.flatMap((id) => {
        const read = siblings.get(id)?.api?.historyForUser
        return typeof read === 'function' ? [{ id, read: read as UserHistoryReader<Ctx> }] : []
      })
      privacy.wire(
        new Map(
          DATA_MODULES.flatMap((id) => {
            const sibling = siblings.get(id)
            return sibling ? [[id, (sibling.api ?? {}) as UserDataProvider<Ctx>] as const] : []
          }),
        ),
      )
    },
  } satisfies AddonDefinition<Ctx>

  return {
    ...definition,
    /** The routes by id, each with its own input and output types. */
    route: {
      ...routes,
      ...tagRoutes,
      ...noteRoutes,
      ...sessionRoutes,
      ...inviteCodeRoutes,
      ...accountRoutes,
      ...exportRoutes,
      ...deletionRoutes,
    },
    /** The input schemas, for transports that validate before the route runs. */
    schemas,
    service,
  }
}

const denied = () =>
  new KitError('FORBIDDEN', OPERATION_DENIED, 'Your role does not allow this operation')

/**
 * What the caller may do with notes; refuses one who may not read them. That takes
 * `people.read` and `people.notes.read`, for writes too: a write answers with a note.
 */
function noteRights(can: Can | undefined): NoteRights {
  const has = (operation: PermissionId) => !can || can(operation)
  if (!has('people.read') || !has('people.notes.read')) throw denied()
  return { write: has('people.notes.write'), moderate: has('people.notes.moderate') }
}

function assertMayRead(can: Can | undefined) {
  if (can && !can('people.read')) throw denied()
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
