import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

// The tables Better Auth expects, plus the columns its `admin` plugin adds
// (user.role/banned/banReason/banExpires, session.impersonatedBy). Timestamps
// are stored as unix-ms integers.
export const user = sqliteTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: integer('email_verified', { mode: 'boolean' }).notNull().default(false),
  image: text('image'),
  role: text('role'),
  banned: integer('banned', { mode: 'boolean' }).default(false),
  banReason: text('ban_reason'),
  banExpires: integer('ban_expires', { mode: 'timestamp_ms' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})

export const session = sqliteTable('session', {
  id: text('id').primaryKey(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  token: text('token').notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  impersonatedBy: text('impersonated_by'),
})

export const account = sqliteTable('account', {
  id: text('id').primaryKey(),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  idToken: text('id_token'),
  accessTokenExpiresAt: integer('access_token_expires_at', { mode: 'timestamp_ms' }),
  refreshTokenExpiresAt: integer('refresh_token_expires_at', { mode: 'timestamp_ms' }),
  scope: text('scope'),
  password: text('password'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})

export const verification = sqliteTable('verification', {
  id: text('id').primaryKey(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }),
})

// The kit's waitlist model, as `auth generate` writes it for Drizzle: physical
// table `waitlist_entry`, export `waitlistEntry` (the model key the adapter
// looks up). Column names are the defaults; `waitlist({ schema })` renames them
// in step with this file. `company` is the playground's one `additionalFields`
// entry. The indexes cover what the panel filters and sorts by.
export const waitlistEntry = sqliteTable(
  'waitlist_entry',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull().unique(),
    source: text('source'),
    locale: text('locale'),
    status: text('status').notNull().default('pending'),
    position: integer('position').notNull(),
    userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
    company: text('company'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    decidedAt: integer('decided_at', { mode: 'timestamp_ms' }),
    lastHookName: text('last_hook_name'),
    lastHookStatus: text('last_hook_status'),
    lastHookError: text('last_hook_error'),
    lastHookAt: integer('last_hook_at', { mode: 'timestamp_ms' }),
    lastHookAttempts: integer('last_hook_attempts').default(0).notNull(),
    // `waitlist({ referrals: true })`.
    referralCode: text('referral_code').unique(),
    referrerId: text('referrer_id'),
    referralCount: integer('referral_count').default(0),
    referralCreditedAt: integer('referral_credited_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    index('waitlistEntry_status_position_idx').on(table.status, table.position),
    index('waitlistEntry_source_idx').on(table.source),
    index('waitlistEntry_locale_idx').on(table.locale),
    index('waitlistEntry_position_idx').on(table.position),
    index('waitlistEntry_userId_idx').on(table.userId),
    index('waitlistEntry_createdAt_idx').on(table.createdAt),
    index('waitlistEntry_decidedAt_idx').on(table.decidedAt),
    index('waitlistEntry_lastHookStatus_idx').on(table.lastHookStatus),
    index('waitlistEntry_referrerId_idx').on(table.referrerId),
    index('waitlistEntry_status_referralCount_position_idx').on(
      table.status,
      table.referralCount,
      table.position,
    ),
  ],
)

// The kit's early-access model, as `auth generate` writes it for Drizzle:
// physical table `early_access`. `requestKey` (`userId:feature`) is the unique
// key that makes a request idempotent.
export const earlyAccess = sqliteTable(
  'early_access',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    feature: text('feature').notNull(),
    status: text('status').notNull().default('pending'),
    note: text('note'),
    requestKey: text('request_key').notNull().unique(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    decidedAt: integer('decided_at', { mode: 'timestamp_ms' }),
    lastHookName: text('last_hook_name'),
    lastHookStatus: text('last_hook_status'),
    lastHookError: text('last_hook_error'),
    lastHookAt: integer('last_hook_at', { mode: 'timestamp_ms' }),
    lastHookAttempts: integer('last_hook_attempts').default(0).notNull(),
  },
  (table) => [
    index('earlyAccess_status_createdAt_idx').on(table.status, table.createdAt),
    index('earlyAccess_userId_idx').on(table.userId),
    index('earlyAccess_feature_idx').on(table.feature),
    index('earlyAccess_createdAt_idx').on(table.createdAt),
    index('earlyAccess_decidedAt_idx').on(table.decidedAt),
    index('earlyAccess_lastHookStatus_idx').on(table.lastHookStatus),
  ],
)

// The kit's people model, one row per invited address.
export const peopleInvitation = sqliteTable(
  'peopleInvitation',
  {
    id: text('id').primaryKey(),
    email: text('email').notNull().unique(),
    status: text('status').notNull().default('pending'),
    invitedBy: text('invited_by'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
    acceptedAt: integer('accepted_at', { mode: 'timestamp_ms' }),
    // Who accepted it: the only provable link a deletion or export can act on.
    acceptedUserId: text('accepted_user_id'),
    revokedAt: integer('revoked_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    index('peopleInvitation_status_createdAt_idx').on(table.status, table.createdAt),
    index('peopleInvitation_createdAt_idx').on(table.createdAt),
    index('peopleInvitation_acceptedUserId_idx').on(table.acceptedUserId),
  ],
)

// People tags and saved segments (`people({ tags: true })`). `membershipKey`
// keeps one membership per person and tag; a segment stores its tag ids as a
// bounded JSON string.
export const peopleTag = sqliteTable('peopleTag', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  nameKey: text('name_key').notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
})

export const peopleUserTag = sqliteTable(
  'peopleUserTag',
  {
    id: text('id').primaryKey(),
    tagId: text('tag_id')
      .notNull()
      .references(() => peopleTag.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    membershipKey: text('membership_key').notNull().unique(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('peopleUserTag_tagId_idx').on(table.tagId),
    index('peopleUserTag_userId_idx').on(table.userId),
  ],
)

export const peopleSegment = sqliteTable('peopleSegment', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  nameKey: text('name_key').notNull().unique(),
  status: text('status').notNull(),
  search: text('search'),
  tagIds: text('tag_ids').notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
})

// Internal notes on a person (`people({ notes: true })`). `authorId` references
// nothing, so a note stays when its author's account is deleted.
export const peopleNote = sqliteTable(
  'peopleNote',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    authorId: text('author_id').notNull(),
    body: text('body').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
    version: integer('version').notNull().default(1),
  },
  (table) => [index('peopleNote_userId_createdAt_idx').on(table.userId, table.createdAt)],
)

// One row per account deletion (`people({ accountDeletion })`). `userId`
// references nothing: the row outlives the account.
export const peopleDeletion = sqliteTable(
  'peopleDeletion',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull().unique(),
    actorId: text('actor_id').notNull(),
    status: text('status').notNull(),
    stage: text('stage'),
    version: integer('version').notNull().default(1),
    // JSON: records left to review by hand, and ids not yet confirmed removed.
    records: text('records'),
    leaseUntil: integer('lease_until', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    completedAt: integer('completed_at', { mode: 'timestamp_ms' }),
  },
  (table) => [index('peopleDeletion_status_createdAt_idx').on(table.status, table.createdAt)],
)

// Limited sign-up codes (`people({ inviteCodes: true })`). Only the code's digest
// is stored; `claims` holds its holds and redemptions, guarded by `version`.
export const peopleInviteCode = sqliteTable(
  'peopleInviteCode',
  {
    id: text('id').primaryKey(),
    codeHash: text('code_hash').notNull().unique(),
    label: text('label'),
    maxUses: integer('max_uses').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }),
    revokedAt: integer('revoked_at', { mode: 'timestamp_ms' }),
    revokedBy: text('revoked_by'),
    claims: text('claims').notNull(),
    version: integer('version').notNull().default(1),
  },
  (table) => [index('peopleInviteCode_createdAt_idx').on(table.createdAt)],
)

// The kit's features models, as `auth generate` writes them for this host. A
// key has a state row only once an admin touches it; `featureGrant` holds one
// row per person and key, an admin grant or the person's own Labs opt-in.
export const featureState = sqliteTable('featureState', {
  id: text('id').primaryKey(),
  key: text('key').notNull().unique(),
  mode: text('mode').notNull().default('targeted'),
  optInAllowed: integer('opt_in_allowed', { mode: 'boolean' }).notNull().default(false),
  updatedBy: text('updated_by'),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
})

export const featureGrant = sqliteTable(
  'featureGrant',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    source: text('source').notNull(),
    decidedBy: text('decided_by'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [uniqueIndex('featureGrant_userId_key_uidx').on(table.userId, table.key)],
)

// The kit's banners models, as `auth generate` writes them for this host. `draft`
// and `published` are the banner's content as JSON; a dismissal is one row per
// banner, publication and person.
export const banner = sqliteTable(
  'banner',
  {
    id: text('id').primaryKey(),
    state: text('state').notNull(),
    draft: text('draft').notNull(),
    published: text('published'),
    revision: integer('revision').notNull(),
    version: integer('version').notNull(),
    liveUntil: integer('live_until', { mode: 'timestamp_ms' }),
    publishedAt: integer('published_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
    createdBy: text('created_by'),
    updatedBy: text('updated_by'),
  },
  (table) => [
    index('banner_state_idx').on(table.state),
    index('banner_createdAt_idx').on(table.createdAt),
    index('banner_state_liveUntil_idx').on(table.state, table.liveUntil),
  ],
)

export const bannerDismissal = sqliteTable(
  'bannerDismissal',
  {
    id: text('id').primaryKey(),
    dismissalKey: text('dismissal_key').notNull().unique(),
    bannerId: text('banner_id')
      .notNull()
      .references(() => banner.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('bannerDismissal_bannerId_idx').on(table.bannerId),
    index('bannerDismissal_userId_idx').on(table.userId),
  ],
)

// The kit's feedback models, as `auth generate` writes them for this host. The
// vote rows are the count; `voteKey` is the unique item/person pair.
export const feedbackItem = sqliteTable(
  'feedbackItem',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    body: text('body').notNull(),
    category: text('category'),
    status: text('status').notNull().default('open'),
    published: integer('published', { mode: 'boolean' }).notNull().default(false),
    publicTitle: text('public_title'),
    publicBody: text('public_body'),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
    publishedAt: integer('published_at', { mode: 'timestamp_ms' }),
  },
  (table) => [
    index('feedbackItem_userId_idx').on(table.userId),
    index('feedbackItem_category_idx').on(table.category),
    index('feedbackItem_status_idx').on(table.status),
    index('feedbackItem_published_idx').on(table.published),
    index('feedbackItem_createdAt_idx').on(table.createdAt),
    index('feedbackItem_publishedAt_idx').on(table.publishedAt),
  ],
)

export const feedbackVote = sqliteTable(
  'feedbackVote',
  {
    id: text('id').primaryKey(),
    itemId: text('item_id')
      .notNull()
      .references(() => feedbackItem.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    voteKey: text('vote_key').notNull().unique(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('feedbackVote_itemId_idx').on(table.itemId),
    index('feedbackVote_userId_idx').on(table.userId),
    index('feedbackVote_createdAt_idx').on(table.createdAt),
  ],
)
