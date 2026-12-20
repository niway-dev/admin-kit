import { sql } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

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

// The two kit models, copied from the output of the Better Auth schema
// generator (`auth generate`) for this host, which `admin-kit add` runs. The CLI
// cannot run it here: it needs `export const auth = betterAuth(...)`, and this
// app builds Better Auth in a factory. See README, "What the CLI did not do".
export const waitlistEntry = sqliteTable('waitlist_entry', {
  id: text('id').primaryKey(),
  email: text('email').notNull().unique(),
  source: text('source'),
  locale: text('locale'),
  status: text('status').default('pending').notNull(),
  position: integer('position').notNull(),
  userId: text('user_id').references(() => user.id, { onDelete: 'set null' }),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull(),
  decidedAt: integer('decided_at', { mode: 'timestamp_ms' }),
  lastHookName: text('last_hook_name'),
  lastHookStatus: text('last_hook_status'),
  lastHookError: text('last_hook_error'),
  lastHookAt: integer('last_hook_at', { mode: 'timestamp_ms' }),
  lastHookAttempts: integer('last_hook_attempts').default(0).notNull(),
})

export const earlyAccess = sqliteTable('early_access', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => user.id, { onDelete: 'cascade' }),
  feature: text('feature').notNull(),
  status: text('status').default('pending').notNull(),
  note: text('note'),
  requestKey: text('request_key').notNull().unique(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
    .notNull(),
  decidedAt: integer('decided_at', { mode: 'timestamp_ms' }),
  lastHookName: text('last_hook_name'),
  lastHookStatus: text('last_hook_status'),
  lastHookError: text('last_hook_error'),
  lastHookAt: integer('last_hook_at', { mode: 'timestamp_ms' }),
  lastHookAttempts: integer('last_hook_attempts').default(0).notNull(),
})
