/**
 * The kit's provider ports: the narrow interfaces a host fills to run the
 * add-ons. Better Auth is one set of adapters; a Worker with its own identity
 * provider and database is another. Nothing in this file imports a host.
 *
 * @experimental Every type here is new and may change before 1.0. The Better
 * Auth plugins (`waitlist()`, `earlyAccess()`, `features()`) stay the stable
 * entry points.
 */

import type { Can, PermissionId, Permissions } from './permissions'
import type { AccessConfig } from './policies'
import type { AdminCheck, HostUser, Logger, RecordStore } from './host'
import type { UserDataExport } from './user-data'

/**
 * The Standard Schema v1 interface (https://standardschema.dev), inlined so the
 * kit carries no runtime dependency for it. Zod 4 implements it natively.
 *
 * @experimental
 */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly '~standard': {
    readonly version: 1
    readonly vendor: string
    readonly validate: (
      value: unknown,
    ) => StandardSchemaV1.Result<Output> | Promise<StandardSchemaV1.Result<Output>>
    readonly types?: { readonly input: Input; readonly output: Output } | undefined
  }
}

export declare namespace StandardSchemaV1 {
  type Result<Output> = SuccessResult<Output> | FailureResult
  type SuccessResult<Output> = { readonly value: Output; readonly issues?: undefined }
  type FailureResult = { readonly issues: ReadonlyArray<Issue> }
  type Issue = {
    readonly message: string
    readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined
  }
  type InferOutput<S extends StandardSchemaV1> = NonNullable<S['~standard']['types']>['output']
}

/** A user as a directory lookup returns it. @experimental */
export type IdentityUserRef = {
  id: string
  email: string
  name: string | null
  /** Whether the provider verified the email, when it knows. Missing means unverified. */
  emailVerified?: boolean
}

/** @experimental */
export type UserStatus = 'active' | 'inactive' | 'blocked'

/** An account as the host's user directory lists it. @experimental */
export type DirectoryUser = {
  id: string
  email: string
  name: string | null
  avatarUrl?: string | null
  status: UserStatus
  createdAt: Date
  lastActiveAt?: Date | null
  /** Whether the host verified the email. Missing means unverified. */
  emailVerified?: boolean
  /** Comma-separated roles, when the host has them. */
  role?: string | null
  /** Why the account is blocked. Set only while it is. */
  banReason?: string | null
  /** When the block ends by itself. Set only while a timed block is running. */
  banExpiresAt?: Date | null
}

/**
 * One thing that happened to a person, from a record that really says when.
 *
 * @experimental
 */
export type UserHistoryEvent = {
  /** Unique within its source: the source and this id identify the event. */
  id: string
  /** What happened, e.g. `approved`. */
  event: string
  occurredAt: Date
  /** The stable user id of whoever did it. Missing or `null` means unknown. */
  actorId?: string | null
  /** What it was about, e.g. a feature name. */
  subject?: string | null
}

/**
 * Whose history is being read. `email` is set only when the host verified it:
 * never attach an event to a person by an email alone. `createdAt` is when the
 * account was created: what was only matched to it by address and is older may
 * belong to whoever had that address before.
 *
 * @experimental
 */
export type UserHistorySubject = { userId: string; email: string | null; createdAt: Date }

/** An add-on's `api.historyForUser`: read-only, and matched by user id. @experimental */
export type UserHistoryReader<Ctx> = (
  ctx: Ctx,
  user: UserHistorySubject,
) => Promise<readonly UserHistoryEvent[]>

/** @experimental */
export type UserDirectoryQuery = {
  search?: string
  status?: UserStatus | 'all'
  limit: number
  offset?: number
  cursor?: string
}

/**
 * One page. A directory pages by offset and reports `total`, or pages by `nextCursor`;
 * without a `total`, only `nextCursor` says there is more.
 *
 * @experimental
 */
export type UserDirectoryPage = {
  users: DirectoryUser[]
  total?: number
  nextCursor?: string | null
}

/** One place an account is signed in, as the host still holds it. @experimental */
export type DirectorySession = {
  /** Opaque: names the session to `revokeUserSession`. Never its token. */
  id: string
  /** What signed in, e.g. `Chrome · macOS`. No IP address and no raw user agent. */
  device: string | null
  createdAt: Date
  expiresAt: Date
  /** The session making this request. */
  current?: boolean
}

/** An account's live sessions, newest first. @experimental */
export type UserSessions = {
  sessions: DirectorySession[]
  /** There are more live sessions than `limit`. */
  truncated?: boolean
  /**
   * For how many seconds a device may still pass a check that trusts a cached copy
   * of its ended session.
   */
  revocationDelaySeconds?: number
}

/**
 * The host's user accounts, read page by page. The kit never copies them into a
 * table of its own.
 *
 * @experimental
 */
export interface UserDirectoryPort<Ctx> {
  listUsers(ctx: Ctx, query: UserDirectoryQuery): Promise<UserDirectoryPage>
  /**
   * The accounts with these ids, for the host's admin actions. Without it they
   * are searched for page by page, which gets slow on a large directory.
   */
  findUsersByIds?(ctx: Ctx, ids: readonly string[]): Promise<DirectoryUser[]>
  /** Without it the panel offers no block or activate control. */
  setUserStatus?(
    ctx: Ctx,
    input: { userId: string; status: UserStatus; reason?: string; expiresAt?: Date | null },
  ): Promise<void>
  /**
   * `true` only if `setUserStatus` honors `expiresAt`: the block must stop applying
   * at that instant. Without it a timed block is refused, never made permanent.
   */
  supportsBlockExpiry?: boolean
  /**
   * The account's sessions that have not expired or been ended, at most `limit`.
   * Without it the panel lists none.
   */
  listUserSessions?(ctx: Ctx, userId: string, options: { limit: number }): Promise<UserSessions>
  /**
   * Ends one session of one account, everywhere the host holds it. `false` when
   * that account has no live session with that id.
   */
  revokeUserSession?(ctx: Ctx, input: { userId: string; sessionId: string }): Promise<boolean>
  /** Ends every session of the account, everywhere the host holds them. */
  revokeAllUserSessions?(ctx: Ctx, userId: string): Promise<void>
  countByStatus?(ctx: Ctx): Promise<Partial<Record<UserStatus, number>> & { total?: number }>
  /**
   * What the host holds about the account beyond the directory's own fields:
   * allowlisted values only, never a credential, token or provider secret.
   * `null` when there is no such account.
   */
  exportUserData?(ctx: Ctx, userId: string): Promise<UserDataExport | null>
  /**
   * Deletes the account in the host. Without it no account can be deleted.
   * Resolve only once the account, its sign-in methods, its sessions and any
   * cached copy of them are gone, and throw when one remains. It is called again
   * with the same `operationId` when an attempt is retried, also when the account
   * is already gone: remove what is left, and do not throw for a missing account.
   * The caller reads the account back too: a delete that did nothing fails.
   */
  deleteUser?(
    ctx: Ctx,
    input: { userId: string; actorId: string; operationId: string; reason?: string },
  ): Promise<void>
}

/**
 * The host's own data about a page of users (plan, subscription, usage), keyed
 * by user id. It is called once per page, so batch the lookup.
 *
 * @experimental
 */
export type UserEnricher<Ctx, Extra extends Record<string, unknown> = Record<string, unknown>> = (
  ctx: Ctx,
  users: readonly DirectoryUser[],
) => Promise<ReadonlyMap<string, Extra> | Record<string, Extra>>

/**
 * Who is calling. A session cookie (Better Auth), a verified edge JWT
 * (Cloudflare Access), or several of them in order (`composeIdentity`).
 *
 * @experimental
 */
export interface IdentityPort<Ctx> {
  readonly id: string
  /**
   * The signed-in user of this request, or null. `authoritative` asks the
   * provider to re-validate the session against its server-side store (admin
   * checks need it); providers without a cache may ignore it.
   */
  getUser(ctx: Ctx, options?: { authoritative?: boolean }): Promise<HostUser | null>
  /**
   * Directory lookups used by early access (grant, list) and features (grants).
   * A host without a local user table can query its identity provider, or
   * leave them out; the add-ons then fall back to their own records.
   */
  findUserById?(ctx: Ctx, id: string): Promise<IdentityUserRef | null>
  findUserByEmail?(ctx: Ctx, email: string): Promise<IdentityUserRef | null>
  findUsersByIds?(ctx: Ctx, ids: readonly string[]): Promise<IdentityUserRef[]>
  /**
   * People whose email or name contains `query`, ignoring case, at most `limit`.
   * With it and `findUserById` an admin picks people from a list; otherwise
   * they type an email.
   */
  searchUsers?(ctx: Ctx, query: string, limit: number): Promise<IdentityUserRef[]>
}

/**
 * The host's database, one model at a time. `model` is the kit's logical
 * model key; the adapter maps it to the host's table and column names.
 *
 * @experimental
 */
export interface StorePort<Ctx> {
  readonly id: string
  store<Row>(ctx: Ctx, model: string): RecordStore<Row>
  transaction?<T>(ctx: Ctx, work: (txCtx: Ctx) => Promise<T>): Promise<T>
}

/** A column, in host-neutral terms. @experimental */
export type KitSchemaField = {
  type: 'string' | 'number' | 'boolean' | 'date' | string[]
  required: boolean
  unique?: boolean
  index?: boolean
  /** `false`: the column is never filled from client input. */
  input?: boolean
  defaultValue?: string | number | boolean | (() => Date)
  references?: {
    model: string
    field: string
    onDelete: 'no action' | 'restrict' | 'cascade' | 'set null' | 'set default'
  }
}

/** @experimental */
export type ModelIndex = { fields: [string, ...string[]]; unique?: boolean }

/**
 * A model an add-on owns, declared without any host import. `key` is the
 * logical name the services query (`store(ctx, key)`); `defaultName` is the
 * table name before the host's renames.
 *
 * @experimental
 */
export type ModelDefinition = {
  key: string
  defaultName: string
  fields: Record<string, KitSchemaField>
  indexes?: ModelIndex[]
}

/**
 * The host's renames, keyed by model key: Better Auth's `modelName` / `fields`
 * convention, which every schema port honours.
 *
 * @experimental
 */
export type SchemaOverrides = Record<
  string,
  { modelName?: string; fields?: Record<string, string | undefined> } | undefined
>

/** Turns model definitions into the host's schema format. @experimental */
export interface SchemaPort<HostSchema = unknown> {
  readonly id: string
  emit(models: readonly ModelDefinition[], overrides?: SchemaOverrides): HostSchema
}

/**
 * Who may call a route:
 * - `public`: nobody is looked up.
 * - `optional-user`: the caller is resolved, and may be null.
 * - `user`: a signed-in caller, else 401.
 * - `admin`: the runtime's admin check or access policy chain, else 401 / 403.
 *
 * @experimental
 */
export type RouteAuth = 'public' | 'optional-user' | 'user' | 'admin'

/**
 * A per-client limit: at most `max` requests per `window` seconds. `key`
 * names the bucket; the client address is appended to it.
 *
 * @experimental
 */
export type RateLimitSpec = { key: string; window: number; max: number }

/**
 * One operation of an add-on, independent of the HTTP framework that serves
 * it. Each transport adapter mounts it under its own base path.
 *
 * @experimental
 */
export type RouteDefinition<Ctx, Input = unknown, Output = unknown> = {
  /** Stable operation id, e.g. `waitlistJoin` (also the Better Auth endpoint key). */
  id: string
  method: 'GET' | 'POST'
  /** Logical path without the base path, e.g. `/waitlist/join`. */
  path: string
  auth: RouteAuth
  /** Validates the body (POST) or query (GET). */
  input?: StandardSchemaV1<unknown, Input>
  /** Where the input comes from. Default: `body` for POST, `query` for GET. */
  inputSource?: 'body' | 'query'
  /** When true and a captcha provider is configured, the token is verified before the handler. */
  captcha?: boolean
  rateLimit?: RateLimitSpec | null
  /** The answer depends on who asks: the transport sends `Cache-Control: private, no-store`. */
  noStore?: boolean
  /**
   * What an `admin` route needs when the runtime has `permissions`, checked on
   * the validated input. With a map, an `admin` route without one is denied.
   */
  operation?: PermissionId | ((input: Input) => PermissionId)
  handler(args: {
    ctx: Ctx
    input: Input
    user: HostUser | null
    request: Request | null
    /** What this caller may run. Absent when no `permissions` are configured. */
    can?: Can
  }): Promise<Output>
}

/** A message the kit (or a hook) sends. @experimental */
export type EmailMessage = {
  to: string | readonly string[]
  from?: string
  replyTo?: string
  subject: string
  html?: string
  text?: string
  headers?: Record<string, string>
  /** Sent as the provider's idempotency key where it has one (Resend `Idempotency-Key`). */
  idempotencyKey?: string
  tags?: Record<string, string>
}

/** @experimental */
export type EmailSendResult = { id: string }

/** Sends email: Resend, Cloudflare Email, an SMTP transport, or memory in tests. @experimental */
export interface EmailPort {
  readonly id: string
  send(message: EmailMessage): Promise<EmailSendResult>
}

/** @experimental */
export type CaptchaVerifyInput = {
  token: string
  /** The client address from the adapter's trusted resolver, when it has one. */
  remoteIp?: string | null
  action?: string
  request: Request
}

/** @experimental */
export type CaptchaVerifyResult = { ok: true } | { ok: false; code?: string }

/** Verifies a captcha token: Turnstile, a Better Auth passthrough, or a test double. @experimental */
export interface CaptchaPort {
  readonly id: string
  /** The header that carries the token. Default: `x-captcha-response`. */
  readonly headerName?: string
  /**
   * The body field that carries the token when the header is absent. Default:
   * `captchaToken`. Only on transports that hand the router the raw body: on
   * Better Auth the body schema drops the field first, so send the header.
   */
  readonly bodyField?: string
  /**
   * `true` when something else already verified the token (Better Auth's
   * `captcha()` plugin). The router then neither requires nor redeems it, so
   * a single-use token is never spent twice.
   */
  readonly passthrough?: boolean
  /**
   * Bound the provider call yourself (for example `AbortSignal.timeout`): the
   * router waits for it. A rejection counts as a failed verification.
   */
  verify(input: CaptchaVerifyInput): Promise<CaptchaVerifyResult>
}

/** @experimental */
export type RateLimitHit = {
  allowed: boolean
  remaining: number
  /**
   * When the window resets, in epoch milliseconds. A refusal reports it to the
   * client as `retryAfter` seconds in the 429 body; transports may also set a
   * `Retry-After` header.
   */
  resetAt: number
}

/** Counts requests per key: memory in tests, a Cloudflare Rate Limiting binding on Workers. @experimental */
export interface RateLimitPort {
  readonly id: string
  /** `window` is in seconds. Bound slow backends yourself: the router waits for the answer. */
  check(input: { key: string; window: number; max: number }): Promise<RateLimitHit>
}

/**
 * Reads the client address from a request. Only trust a header your edge
 * overwrites (`cloudflareClientIp`, `trustedHeaderClientIp`); `x-forwarded-for`
 * is client-controlled unless a proxy rewrites it.
 *
 * @experimental
 */
export type ClientIpResolver = (request: Request) => string | null

/**
 * Everything a transport needs to run the add-ons' routes for one host.
 *
 * @experimental
 */
export type KitRuntime<Ctx> = {
  identity: IdentityPort<Ctx>
  /** Who is an admin on `auth: 'admin'` routes: a check or an access policy chain. */
  admin: AdminCheck<Ctx> | AccessConfig
  /** What each role may do on `admin` routes. Without it every admin may do everything. */
  permissions?: Permissions
  /** The request of this operation, for captcha, policies and client-IP keys. */
  request(ctx: Ctx): Request | null
  logger(ctx: Ctx): Logger
  email?: EmailPort
  captcha?: CaptchaPort
  rateLimit?: RateLimitPort
  /** Required with `rateLimit`: the limiter keys on it. */
  clientIp?: ClientIpResolver
}

/**
 * An add-on in host-neutral form: its models, its routes, and what the host
 * can call on it. A transport adapter mounts the routes; a schema port emits
 * the models.
 *
 * @experimental
 */
export type AddonDefinition<Ctx> = {
  id: string
  models: ModelDefinition[]
  // Each route carries its own input and output types.
  routes: RouteDefinition<Ctx, any, any>[]
  /** Host-triggered lifecycle hooks, e.g. the waitlist's `userSignedUp`. */
  triggers?: Record<string, (...args: never[]) => Promise<void>>
  /** A programmatic server API, e.g. `earlyAccess.has`. */
  api?: Record<string, unknown>
  /** Called once with every installed add-on, so one can read through another. */
  wire?(siblings: ReadonlyMap<string, AddonDefinition<Ctx>>): void
}
