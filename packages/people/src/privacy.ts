// Export and deletion of one account: what the kit holds, and the host's own calls.
import {
  type DirectoryUser,
  type HostAdapter,
  type HostUser,
  KitError,
  type UserDataExport,
  type UserDataProvider,
  type UserDataSubject,
  type UserRecordRefs,
  deleteUserRows,
  pickFields,
  readUserRows,
  rolesOf,
  signToken,
  verifyToken,
} from '@admin-kit/core'
import {
  DELETION_MODEL,
  INVITATION_MODEL,
  NOTE_MODEL,
  TAG_MODEL,
  USER_TAG_MODEL,
  type DeletionRow,
  type InvitationRow,
  type PeopleCoreOptions,
  type TagRow,
  type UserTagRow,
  resolveInvitations,
} from './model'

/** The kit add-ons that keep rows about a person, besides People itself. */
export const DATA_MODULES = ['waitlist', 'early-access', 'features', 'feedback', 'banners'] as const
export type DataModule = (typeof DATA_MODULES)[number]
export type PrivacyModule = 'account' | 'people' | DataModule

/** What an export never carries, and a deletion says it leaves. */
export const EXPORT_EXCLUSIONS = [
  'internal-notes',
  'request-notes',
  'moderation-details',
  'other-people',
  'credentials-and-tokens',
  'invite-code-redemptions',
  'host-data',
] as const

export const DELETION_RETAINED = [
  'actor-ids',
  'invite-code-redemptions',
  'unlinked-records',
  'deletion-record',
  'host-data',
] as const

export type DeletionStage = 'suspend' | 'sessions' | 'people' | DataModule | 'account' | 'verify'

/** A record nobody could prove is the account's: look at it and decide by hand. */
export type ReviewRecord = { module: PrivacyModule; id: string }

export type ExportModuleStatus =
  | 'included'
  /** Some records point at the account and were left out: see `review`. */
  | 'needs-review'
  /** The caller may not read that add-on. */
  | 'not-permitted'
  /** The add-on cannot export. */
  | 'unsupported'
  | 'failed'
  /** More rows than an export carries. */
  | 'truncated'

export type ExportModule = { id: PrivacyModule; status: ExportModuleStatus }

export type AccountArchive = {
  format: 'admin-kit.account-export'
  version: 1
  generatedAt: string
  userId: string
  /** `false` when any module below is not `included`. */
  complete: boolean
  modules: (ExportModule & { records?: Record<string, unknown> })[]
  /** Not in this export: records that point at the account but may be another person's. */
  review: ReviewRecord[]
  excluded: readonly (typeof EXPORT_EXCLUSIONS)[number][]
}

export type PreparedExport = {
  /** Short-lived, and good only for the admin who asked. */
  token: string
  expiresAt: string
  complete: boolean
  modules: ExportModule[]
  review: ReviewRecord[]
}

export type DeletionBlocker = 'self' | 'protected' | 'missing-provider'

export type DeletionOutcome = {
  operationId: string
  userId: string
  status: 'completed' | 'incomplete' | 'running'
  /** The stage that did not finish, for `incomplete`. */
  stage: DeletionStage | null
  /**
   * Records this deletion did not remove and did not count as covered: they point
   * at the account or its address but may be another person's.
   */
  review: ReviewRecord[]
}

export type AccountPrivacy = {
  export: {
    modules: PrivacyModule[]
    excluded: readonly (typeof EXPORT_EXCLUSIONS)[number][]
  } | null
  deletion: {
    modules: PrivacyModule[]
    retained: readonly (typeof DELETION_RETAINED)[number][]
    blocker: DeletionBlocker | null
    /** With `missing-provider`: what the server lacks. */
    missing: string[]
    /** What a deletion would leave for a person to look at. */
    review: ReviewRecord[]
    operation: DeletionOutcome | null
  } | null
}

export type ListedDeletion = DeletionOutcome & {
  startedAt: Date
  /** `null` once the host account is gone. */
  account: { email: string; name: string | null } | null
}

export type AccountExportOptions = {
  /** How long a prepared download works, in seconds, 30 to 3600. Default: 300. */
  downloadSeconds?: number
}

export type AccountDeletionOptions<Ctx> = {
  /**
   * Your fresh confirmation of this one deletion, e.g. that the admin signed in
   * minutes ago. Check that it is `actorId` who confirms. Anything but `true` refuses it. It runs again on every retry.
   */
  confirm: (ctx: Ctx, input: { actorId: string; userId: string }) => boolean | Promise<boolean>
  /** Accounts that must never be deleted here, on top of staff accounts. */
  protect?: (ctx: Ctx, user: DirectoryUser) => boolean | Promise<boolean>
}

/** How long one attempt holds an operation before another may take it over. */
const LEASE_MS = 2 * 60 * 1000
const DOWNLOAD_PURPOSE = 'people-export'
const INCOMPLETE_LIMIT = 50

/** What the operation remembers: records to review, and those not yet confirmed removed. */
type Records = { review: ReviewRecord[]; pending: ReviewRecord[] }

function recordsOf(row: DeletionRow): Records {
  const stored = row.records ? (JSON.parse(row.records) as Partial<Records>) : {}
  return { review: stored.review ?? [], pending: stored.pending ?? [] }
}

const keyOf = (record: ReviewRecord) => `${record.module}:${record.id}`

const union = (a: ReviewRecord[], b: ReviewRecord[]) => [
  ...new Map([...a, ...b].map((record) => [keyOf(record), record])).values(),
]

const without = (from: ReviewRecord[], removed: ReviewRecord[]) => {
  const gone = new Set(removed.map(keyOf))
  return from.filter((record) => !gone.has(keyOf(record)))
}

const named = (module: PrivacyModule, ids: readonly string[]) => ids.map((id) => ({ module, id }))

const subjectOf = (userId: string, account: DirectoryUser | null): UserDataSubject =>
  account
    ? {
        userId,
        email: account.email,
        emailVerified: account.emailVerified === true,
        createdAt: account.createdAt,
      }
    : { userId, email: '' }

export type PrivacyServiceOptions<Ctx> = PeopleCoreOptions<Ctx, Record<string, unknown>> & {
  host: HostAdapter<Ctx>
  /** Whether the account belongs to staff, who are never deleted here. */
  isStaff?: (ctx: Ctx, user: DirectoryUser) => boolean | Promise<boolean>
}

export function resolveDownloadSeconds(option: boolean | AccountExportOptions | undefined) {
  const seconds = (typeof option === 'object' ? option.downloadSeconds : undefined) ?? 300
  if (!(Number.isInteger(seconds) && seconds >= 30 && seconds <= 3600)) {
    throw new Error('people: accountExport.downloadSeconds must be a whole number from 30 to 3600')
  }
  return seconds
}

const normalized = (email: string) => email.trim().toLowerCase()

export function createPrivacyService<Ctx>(options: PrivacyServiceOptions<Ctx>) {
  const { host, directory } = options
  const downloadSeconds = resolveDownloadSeconds(options.accountExport)
  const invitationsEnabled = resolveInvitations(options.invitations).enabled
  const tagsEnabled = options.tags === true
  const notesEnabled = options.notes === true
  /** Only then do invitations have the `acceptedUserId` column. */
  const linksAccounts = Boolean(options.accountExport) || options.accountDeletion !== undefined
  // Set by `wire`. Until then which add-ons hold data is unknown, so nothing is deleted.
  let siblings: ReadonlyMap<DataModule, UserDataProvider<Ctx>> | null = null

  const deletions = (ctx: Ctx) => host.store<DeletionRow>(ctx, DELETION_MODEL)

  const accountOf = async (ctx: Ctx, userId: string): Promise<DirectoryUser | null> => {
    const found = await directory.findUsersByIds!(ctx, [userId])
    return found.find((user) => user.id === userId) ?? null
  }

  // --- export ---

  const invitations = (ctx: Ctx) => host.store<InvitationRow>(ctx, INVITATION_MODEL)

  /**
   * This account's invitations are the ones its sign-up accepted, whatever its
   * address is now. Any other one with its address is for a person to look at.
   */
  async function invitationsOf(ctx: Ctx, subject: UserDataSubject) {
    if (!invitationsEnabled) return { owned: [] as InvitationRow[], review: [] as string[] }
    const linked = await readUserRows(invitations(ctx), [
      { field: 'acceptedUserId', value: subject.userId },
    ])
    if (linked.truncated) throw new Error('admin-kit: too many invitations for one account')
    const atAddress = subject.email
      ? await invitations(ctx).findOne([{ field: 'email', value: normalized(subject.email) }])
      : null
    const review =
      atAddress && atAddress.acceptedUserId !== subject.userId ? [String(atAddress.id)] : []
    return { owned: linked.rows, review }
  }

  async function exportPeople(ctx: Ctx, account: DirectoryUser): Promise<UserDataExport> {
    const records: Record<string, unknown> = {}
    let truncated = false
    if (tagsEnabled) {
      const memberships = await readUserRows(host.store<UserTagRow>(ctx, USER_TAG_MODEL), [
        { field: 'userId', value: account.id },
      ])
      const ids = memberships.rows.map((row) => row.tagId)
      const tags = ids.length
        ? await host.store<TagRow>(ctx, TAG_MODEL).findMany({
            where: [{ field: 'id', operator: 'in', value: ids }],
            limit: ids.length,
          })
        : []
      records.tags = tags.map((tag) => tag.name)
      truncated = memberships.truncated
    }
    const invited = await invitationsOf(ctx, subjectOf(account.id, account))
    if (invited.owned.length > 0) {
      records.invitations = invited.owned.map((row) =>
        pickFields(row, ['email', 'status', 'createdAt', 'acceptedAt']),
      )
    }
    return { records, truncated, review: invited.review }
  }

  async function exportAccount(ctx: Ctx, account: DirectoryUser): Promise<UserDataExport> {
    const own = await directory.exportUserData?.(ctx, account.id)
    return {
      records: {
        // Named one by one: a block reason is a moderator's note, not the person's data.
        ...pickFields(account, [
          'id',
          'email',
          'name',
          'avatarUrl',
          'status',
          'emailVerified',
          'createdAt',
          'lastActiveAt',
        ]),
        ...(own ? { host: own.records } : {}),
      },
      truncated: own?.truncated === true,
    }
  }

  async function buildArchive(
    ctx: Ctx,
    account: DirectoryUser,
    mayRead: (module: DataModule) => boolean | Promise<boolean>,
  ): Promise<AccountArchive> {
    const subject = subjectOf(account.id, account)
    const modules: AccountArchive['modules'] = []
    const review: ReviewRecord[] = []

    const collect = async (id: PrivacyModule, read: () => Promise<UserDataExport>) => {
      try {
        const data = await read()
        const left = data.review ?? []
        review.push(...named(id, left))
        modules.push({
          id,
          status: data.truncated ? 'truncated' : left.length > 0 ? 'needs-review' : 'included',
          records: data.records,
        })
      } catch (error) {
        host.logger(ctx).error(`admin-kit: could not export the ${id} records`, error)
        modules.push({ id, status: 'failed' })
      }
    }

    await collect('account', () => exportAccount(ctx, account))
    await collect('people', () => exportPeople(ctx, account))
    if (!siblings) {
      modules.push(...DATA_MODULES.map((id) => ({ id, status: 'unsupported' as const })))
    } else {
      for (const [id, provider] of siblings) {
        if (!(await mayRead(id))) modules.push({ id, status: 'not-permitted' })
        else if (!provider.exportUser) modules.push({ id, status: 'unsupported' })
        else await collect(id, () => provider.exportUser!(ctx, subject))
      }
    }
    return {
      format: 'admin-kit.account-export',
      version: 1,
      generatedAt: new Date().toISOString(),
      userId: account.id,
      complete: modules.every((module) => module.status === 'included'),
      modules,
      review,
      excluded: EXPORT_EXCLUSIONS,
    }
  }

  async function exportable(ctx: Ctx, userId: string) {
    if (!directory.findUsersByIds) {
      throw new KitError(
        'CONFLICT',
        'EXPORT_UNAVAILABLE',
        'This user directory cannot read one account',
      )
    }
    const account = await accountOf(ctx, userId)
    if (!account) throw new KitError('NOT_FOUND', 'USER_NOT_FOUND', 'No such account')
    return account
  }

  async function prepareExport(
    ctx: Ctx,
    userId: string,
    actor: HostUser,
    mayRead: (module: DataModule) => boolean | Promise<boolean>,
  ): Promise<PreparedExport> {
    const archive = await buildArchive(ctx, await exportable(ctx, userId), mayRead)
    const token = await signToken(
      host.secret(ctx),
      DOWNLOAD_PURPOSE,
      { userId, actorId: actor.id },
      downloadSeconds,
    )
    return {
      token,
      expiresAt: new Date(Date.now() + downloadSeconds * 1000).toISOString(),
      complete: archive.complete,
      modules: archive.modules.map(({ id, status }) => ({ id, status })),
      review: archive.review,
    }
  }

  async function download(
    ctx: Ctx,
    token: string,
    actor: HostUser,
    mayRead: (module: DataModule) => boolean | Promise<boolean>,
  ): Promise<AccountArchive> {
    const claims = await verifyToken(host.secret(ctx), DOWNLOAD_PURPOSE, token)
    if (!claims?.userId || claims.actorId !== actor.id) {
      throw new KitError(
        'FORBIDDEN',
        'DOWNLOAD_EXPIRED',
        'This download has expired. Request the export again.',
      )
    }
    // Built again, so permissions are the ones the caller has now and nothing is stored.
    return buildArchive(ctx, await exportable(ctx, claims.userId), mayRead)
  }

  // --- deletion ---

  /** What the server lacks to delete an account from everywhere it is kept. */
  function missingProviders(): string[] {
    const missing = (
      ['findUsersByIds', 'setUserStatus', 'revokeAllUserSessions', 'deleteUser'] as const
    ).flatMap((name) => (directory[name] ? [] : [`directory.${name}`]))
    if (!siblings) return [...missing, 'add-ons']
    for (const [id, provider] of siblings) {
      if (!provider.purgeUser) missing.push(`${id}.purgeUser`)
    }
    return missing
  }

  async function isProtected(ctx: Ctx, account: DirectoryUser): Promise<boolean> {
    const staff = options.isStaff
      ? await options.isStaff(ctx, account)
      : rolesOf(account).includes('admin')
    return staff || (await options.accountDeletion?.protect?.(ctx, account)) === true
  }

  const isSelf = (actor: HostUser, userId: string, account: DirectoryUser | null) =>
    actor.id === userId ||
    // An identity of its own may name the same person by another id.
    (account !== null && normalized(actor.email) === normalized(account.email))

  const outcomeOf = (row: DeletionRow): DeletionOutcome => ({
    operationId: String(row.id),
    userId: row.userId,
    status:
      row.status === 'completed'
        ? 'completed'
        : row.status === 'running' && leaseLive(row)
          ? 'running'
          : 'incomplete',
    stage: row.status === 'completed' ? null : ((row.stage as DeletionStage | null) ?? null),
    review: recordsOf(row).review,
  })

  const leaseLive = (row: DeletionRow) =>
    row.leaseUntil !== null && new Date(row.leaseUntil).getTime() > Date.now()

  const operationOf = (ctx: Ctx, userId: string) =>
    deletions(ctx).findOne([{ field: 'userId', value: userId }])

  const inProgress = () =>
    new KitError('CONFLICT', 'DELETION_IN_PROGRESS', 'This deletion is already running')

  /** Takes the operation for this attempt. Only one attempt holds it at a time. */
  async function claim(ctx: Ctx, userId: string, actorId: string): Promise<DeletionRow> {
    const store = deletions(ctx)
    const lease = () => new Date(Date.now() + LEASE_MS)
    let row = await operationOf(ctx, userId)
    if (!row) {
      try {
        return await store.create({
          userId,
          actorId,
          status: 'running',
          stage: 'suspend',
          version: 1,
          records: null,
          leaseUntil: lease(),
          createdAt: new Date(),
          completedAt: null,
        })
      } catch (error) {
        row = await operationOf(ctx, userId)
        if (!row) throw error
      }
    }
    // Finished stays finished, whoever asks again: the stored outcome is the answer.
    if (row.status === 'completed') return row
    if (row.status === 'running' && leaseLive(row)) throw inProgress()
    const version = row.version + 1
    const taken = await store.updateWhere(
      [
        { field: 'id', value: row.id },
        { field: 'version', value: row.version },
      ],
      { version, actorId, status: 'running', leaseUntil: lease() },
    )
    if (taken !== 1) throw inProgress()
    return { ...row, version, status: 'running' }
  }

  /** Writes on the operation only while this attempt still holds it. */
  async function advance(ctx: Ctx, row: DeletionRow, patch: Partial<DeletionRow>) {
    const changed = await deletions(ctx).updateWhere(
      [
        { field: 'id', value: row.id },
        { field: 'version', value: row.version },
      ],
      { ...patch, version: row.version + 1 },
    )
    if (changed !== 1) throw inProgress()
    Object.assign(row, patch, { version: row.version + 1 })
  }

  /** Removes the rows that are the account's by id. */
  async function purgePeople(ctx: Ctx, userId: string) {
    const own = [{ field: 'userId', value: userId }]
    if (tagsEnabled) await deleteUserRows(host.store(ctx, USER_TAG_MODEL), own)
    if (notesEnabled) await deleteUserRows(host.store(ctx, NOTE_MODEL), own)
    if (invitationsEnabled && linksAccounts) {
      await deleteUserRows(host.store(ctx, INVITATION_MODEL), [
        { field: 'acceptedUserId', value: userId },
      ])
    }
  }

  async function runStages(ctx: Ctx, row: DeletionRow, actorId: string) {
    const { userId } = row
    let account = await accountOf(ctx, userId)
    // Taken before anything is removed or rewritten: the proof of ownership.
    const subject = subjectOf(userId, account)
    const stage = (name: DeletionStage) =>
      advance(ctx, row, { stage: name, leaseUntil: new Date(Date.now() + LEASE_MS) })
    const remember = (records: Records) => advance(ctx, row, { records: JSON.stringify(records) })

    /**
     * Records the ids first and purges second: once the account is gone, the
     * address that finds the unproven ones is no longer known.
     */
    const purge = async (
      module: PrivacyModule,
      find: () => Promise<UserRecordRefs> | undefined,
      run: () => Promise<void>,
    ) => {
      const found = await find()
      const owned = named(module, found?.owned ?? [])
      if (found) {
        const stored = recordsOf(row)
        await remember({
          review: union(stored.review, named(module, found.review)),
          pending: union(stored.pending, owned),
        })
      }
      await run()
      if (owned.length > 0) {
        const stored = recordsOf(row)
        await remember({
          review: without(stored.review, owned),
          pending: without(stored.pending, owned),
        })
      }
    }

    const purgeAll = async (mark: (name: DataModule | 'people') => Promise<void>) => {
      await mark('people')
      await purge(
        'people',
        async () => {
          const found = await invitationsOf(ctx, subject)
          return { owned: found.owned.map((item) => String(item.id)), review: found.review }
        },
        () => purgePeople(ctx, userId),
      )
      for (const [id, provider] of siblings!) {
        await mark(id)
        await purge(
          id,
          () => provider.findUserRecords?.(ctx, subject),
          () => provider.purgeUser!(ctx, subject),
        )
      }
    }

    if (account) {
      // Both run on every attempt: someone may have lifted the block in between.
      await stage('suspend')
      // A timed block could end halfway through, so it is made permanent.
      if (account.status !== 'blocked' || account.banExpiresAt) {
        await directory.setUserStatus!(ctx, {
          userId,
          status: 'blocked',
          ...(account.banReason ? { reason: account.banReason } : {}),
        })
        account = await accountOf(ctx, userId)
        if (account && (account.status !== 'blocked' || account.banExpiresAt)) {
          throw new Error('admin-kit: the account could not be blocked for good')
        }
      }
      await stage('sessions')
      await directory.revokeAllUserSessions!(ctx, userId)
    }

    await purgeAll(stage)

    // Also when the account is already gone: a host may have left sign-ins behind.
    await stage('account')
    await directory.deleteUser!(ctx, { userId, actorId, operationId: String(row.id) })
    // A failed delete does not always throw.
    if (await accountOf(ctx, userId)) {
      throw new Error('admin-kit: the host still holds the account')
    }
    const left = await directory.listUserSessions?.(ctx, userId, { limit: 1 })
    if (left && left.sessions.length > 0) {
      throw new Error('admin-kit: the host still holds sessions of the account')
    }

    // Whatever was written while this ran, e.g. by a cached session.
    await stage('verify')
    await purgeAll(async () => {})
  }

  function assertAvailable() {
    const missing = missingProviders()
    if (missing.length > 0) {
      throw new KitError(
        'CONFLICT',
        'DELETION_UNAVAILABLE',
        `This server cannot delete accounts yet. Missing: ${missing.join(', ')}`,
        { missing: missing.join(', ') },
      )
    }
  }

  async function deleteAccount(
    ctx: Ctx,
    input: { userId: string; email: string },
    actor: HostUser,
  ): Promise<DeletionOutcome> {
    const { userId } = input
    // Every check runs before anything changes.
    assertAvailable()
    let account = await accountOf(ctx, userId)
    if (isSelf(actor, userId, account)) {
      throw new KitError('FORBIDDEN', 'CANNOT_DELETE_SELF', 'You cannot delete your own account')
    }
    const existing = await operationOf(ctx, userId)
    if (existing?.status === 'completed') {
      // Read again: another attempt may have finished since the read above.
      account = account ? await accountOf(ctx, userId) : null
      if (!account) return outcomeOf(existing)
      // E.g. a restored backup. It is not reopened, and not reported as deleted.
      throw new KitError(
        'CONFLICT',
        'ACCOUNT_RESTORED',
        'This account was deleted before and exists again. Delete it in your app.',
      )
    }
    if (!account) {
      if (!existing) throw new KitError('NOT_FOUND', 'USER_NOT_FOUND', 'No such account')
    } else {
      if (normalized(input.email) !== normalized(account.email)) {
        throw new KitError(
          'CONFLICT',
          'EMAIL_MISMATCH',
          'The email does not match this account. Reload and try again.',
        )
      }
      if (await isProtected(ctx, account)) {
        throw new KitError('FORBIDDEN', 'PROTECTED_ACCOUNT', 'This account is protected')
      }
    }
    const confirmed = await options.accountDeletion!.confirm(ctx, { actorId: actor.id, userId })
    if (confirmed !== true) {
      throw new KitError(
        'FORBIDDEN',
        'CONFIRMATION_REQUIRED',
        'Confirm your identity: sign in again, then retry.',
      )
    }

    const row = await claim(ctx, userId, actor.id)
    // Finished by a concurrent attempt since the checks above.
    if (row.status === 'completed') return outcomeOf(row)
    try {
      await runStages(ctx, row, actor.id)
      const { review, pending } = recordsOf(row)
      await advance(ctx, row, {
        // What was never confirmed removed is reported, not counted as covered.
        records: JSON.stringify({ review: union(review, pending), pending: [] }),
        status: 'completed',
        stage: null,
        leaseUntil: null,
        completedAt: new Date(),
      })
    } catch (error) {
      if (error instanceof KitError && error.code === 'DELETION_IN_PROGRESS') throw error
      host
        .logger(ctx)
        .error(`admin-kit: account deletion ${row.id} stopped at "${row.stage}"`, error)
      await advance(ctx, row, { status: 'failed', leaseUntil: null })
    }
    return outcomeOf(row)
  }

  /** The operations that did not finish, newest first. */
  async function incompleteDeletions(ctx: Ctx): Promise<ListedDeletion[]> {
    const rows = await deletions(ctx).findMany({
      where: [{ field: 'status', operator: 'ne', value: 'completed' }],
      sortBy: { field: 'createdAt', direction: 'desc' },
      limit: INCOMPLETE_LIMIT,
    })
    if (rows.length === 0) return []
    const ids = rows.map((row) => row.userId)
    const accounts = new Map(
      ((await directory.findUsersByIds?.(ctx, ids)) ?? []).map((user) => [user.id, user]),
    )
    return rows.map((row) => {
      const account = accounts.get(row.userId)
      return {
        ...outcomeOf(row),
        startedAt: row.createdAt,
        account: account ? { email: account.email, name: account.name ?? null } : null,
      }
    })
  }

  /** What the panel shows before an export or a deletion, for the parts the caller may use. */
  async function overview(
    ctx: Ctx,
    userId: string,
    actor: HostUser,
    may: { export: boolean; delete: boolean },
  ): Promise<AccountPrivacy> {
    let deletion: AccountPrivacy['deletion'] = null
    if (may.delete && options.accountDeletion) {
      const missing = missingProviders()
      const account = directory.findUsersByIds ? await accountOf(ctx, userId) : null
      const operation = await operationOf(ctx, userId)
      let review = operation ? recordsOf(operation).review : []
      if (account && operation?.status !== 'completed') {
        const subject = subjectOf(userId, account)
        review = union(review, named('people', (await invitationsOf(ctx, subject)).review))
        for (const [id, provider] of siblings ?? []) {
          const found = await provider.findUserRecords?.(ctx, subject)
          if (found) review = union(review, named(id, found.review))
        }
      }
      deletion = {
        review,
        modules: ['account', 'people', ...(siblings?.keys() ?? [])],
        retained: DELETION_RETAINED,
        blocker: isSelf(actor, userId, account)
          ? 'self'
          : account && (await isProtected(ctx, account))
            ? 'protected'
            : missing.length > 0
              ? 'missing-provider'
              : null,
        missing,
        operation: operation ? outcomeOf(operation) : null,
      }
    }
    const modules: PrivacyModule[] = ['account', 'people', ...(siblings?.keys() ?? [])]
    return {
      export: may.export && options.accountExport ? { modules, excluded: EXPORT_EXCLUSIONS } : null,
      deletion,
    }
  }

  return {
    /** The installed add-ons that keep rows about people, as `wire` found them. */
    wire(found: ReadonlyMap<DataModule, UserDataProvider<Ctx>>) {
      siblings = found
    },
    purgePeople,
    overview,
    prepareExport,
    download,
    deleteAccount,
    incompleteDeletions,
  }
}
