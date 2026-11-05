import { integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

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

// The kit's waitlist model, as `auth generate` writes it for this host. Column
// names here are the defaults; `waitlist({ schema })` renames them in step with
// this file. `company` is the playground's one `additionalFields` entry.
export const waitlistEntry = sqliteTable('waitlistEntry', {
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
})

// The kit's early-access model, as `auth generate` writes it for this host.
// `requestKey` (`userId:feature`) is the unique key that makes a request idempotent.
export const earlyAccess = sqliteTable('earlyAccess', {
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
})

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
