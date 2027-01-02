import {
  ADMIN_OPERATIONS,
  composeIdentity,
  type IdentityPort,
  type Permissions,
} from 'niway-admin-kit'
import { banners } from 'niway-admin-kit/banners'
import { betterAuthIdentity, type BetterAuthCtx } from 'niway-admin-kit/adapters/better-auth'
import { tokenIdentity } from 'niway-admin-kit/adapters/token'
import { earlyAccess } from 'niway-admin-kit/early-access'
import { features } from 'niway-admin-kit/features'
import { feedback } from 'niway-admin-kit/feedback'
import {
  betterAuthUserDirectory,
  people,
  recentSignIn,
  type HostActivityEvent,
} from 'niway-admin-kit/people'
import { waitlist } from 'niway-admin-kit/waitlist'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { admin } from 'better-auth/plugins'
import type { Db } from '../db'
import { schema } from '../db'

export type AuthOptions = {
  baseURL: string
  secret: string
  /** Lets the operator CLI in with `Authorization: Bearer`. At least 32 characters. */
  adminToken?: string
  /** Waitlist share codes and ranking. Default: on. The columns are there either way. */
  waitlistReferrals?: boolean
}

type Identity = IdentityPort<BetterAuthCtx> | undefined

/**
 * Who may do what. An `admin` does everything. `support` views accounts,
 * invites people, ends one of their sessions and reads the invite codes, but
 * cannot block them, end all their sessions, revoke an invitation or create or
 * revoke a code. `agent` views
 * accounts and writes internal notes, which `support` cannot see; only an
 * `admin` deletes someone else's note. `cli` is the role of the operator token:
 * a program never gets `*`, so its operations are listed. Leave both options out
 * and every admin may do everything.
 */
const access: { adminRoles: string[]; permissions: Permissions } = {
  adminRoles: ['admin', 'support', 'agent', 'cli'],
  permissions: {
    admin: ['*'],
    support: [
      'people.read',
      'people.invite',
      'people.sessions.read',
      'people.sessions.revoke',
      'people.invite-codes.read',
    ],
    agent: ['people.read', 'people.notes.read', 'people.notes.write'],
    cli: ADMIN_OPERATIONS.filter((operation) => !operation.startsWith('people.')),
  },
}

/**
 * With an admin token set, the add-ons check it before the Better Auth session,
 * so `admin-kit waitlist list` works without signing in. Without one they keep
 * the session alone.
 */
export function adminIdentity(adminToken: string | undefined): Identity {
  if (!adminToken) return undefined
  const token = tokenIdentity<BetterAuthCtx>({
    tokens: [{ name: 'admin-kit-cli', token: adminToken }],
    request: (ctx) => ctx.request,
    role: 'cli',
  })
  return composeIdentity([token, betterAuthIdentity])
}

/**
 * The waitlist as a host configures it: an extra typed field, a hook that
 * stands in for "send the invite email", and one admin action the panel shows
 * as a button.
 */
export const waitlistPlugin = (
  log: (line: string) => void = console.info,
  identity?: Identity,
  referrals = true,
) =>
  waitlist({
    ...access,
    identity,
    referrals,
    additionalFields: { company: { type: 'string', label: 'Company' } },
    hooks: {
      onJoin: ({ entry, statusToken }) => {
        log(`waitlist: ${entry.email} joined at #${entry.position}`)
        // Stands in for the email that carries the status link.
        log(`waitlist: status page /waitlist?token=${statusToken}`)
      },
      onApprove: ({ entry }) => log(`waitlist: send invite to ${entry.email}`),
      onComplete: ({ entry }) => log(`waitlist: ${entry.email} signed up`),
    },
    actions: [
      {
        id: 'log-contact',
        label: 'Log contact',
        bulk: true,
        handler: (entry) => log(`waitlist: contact ${entry.email} (${entry.company ?? 'n/a'})`),
      },
      {
        // Fails for anyone not approved yet, which shows the panel's partial results.
        id: 'send-invite',
        label: 'Send invite',
        bulk: true,
        handler: (entry) => {
          if (entry.status !== 'approved') throw new Error('Only approved people can be invited')
          log(`waitlist: invite sent to ${entry.email}`)
        },
      },
    ],
  })

/**
 * Early access as a host configures it: three named features, a hook that stands
 * in for "turn the feature on", and one admin action. `hasEarlyAccess` and the
 * client hook only accept these three names.
 */
export const earlyAccessPlugin = (
  log: (line: string) => void = console.info,
  identity?: Identity,
) =>
  earlyAccess({
    ...access,
    identity,
    features: ['cloud-beta', 'alpha', 'ai-assist'],
    hooks: {
      onRequest: ({ entry, user }) => log(`early access: ${user.email} asked for ${entry.feature}`),
      onApprove: ({ entry }) => log(`early access: ${entry.feature} on for ${entry.userId}`),
      onRevoke: ({ entry }) => log(`early access: ${entry.feature} off for ${entry.userId}`),
    },
    actions: [
      {
        id: 'log-entry',
        label: 'Log entry',
        bulk: true,
        handler: (entry) => log(`early access: ${entry.feature} entry ${entry.id}`),
      },
    ],
  })

export type PlaygroundEarlyAccess = ReturnType<typeof earlyAccessPlugin>

/**
 * Feature flags as a host configures them: the registry lives here, in code.
 * `new-editor` is a Labs experiment people may opt into once an admin allows
 * it; `maintenance-banner` is switched by an admin only. The backend stores
 * state for these keys and no others.
 */
export const featuresPlugin = (identity?: Identity) =>
  features({
    ...access,
    identity,
    registry: {
      'new-editor': { default: false, labs: true },
      'maintenance-banner': { default: false },
    },
  })

export type PlaygroundFeatures = ReturnType<typeof featuresPlugin>

/** What the playground shows about an account, beside the account itself. */
export type PlaygroundPersonMeta = { plan: string; storageMb: number; storageLimitMb: number }

const STORAGE_LIMIT_MB = { free: 512, pro: 10_240 } as const

/**
 * Made-up plan and usage, derived from the user id. A real host reads its
 * billing and storage tables here, in one query for the whole page.
 */
export const demoMeta = (userId: string): PlaygroundPersonMeta => {
  const sum = [...userId].reduce((total, char) => total + char.charCodeAt(0), 0)
  const plan = sum % 3 === 0 ? 'pro' : 'free'
  const storageLimitMb = STORAGE_LIMIT_MB[plan]
  return { plan, storageMb: sum % storageLimitMb, storageLimitMb }
}

/**
 * People as a host configures it: the accounts Better Auth already has, the
 * host's plan and usage beside each one, invitations whose hook stands in for
 * "send the email", the host's own record of status changes for the Activity
 * tab, and account export and deletion.
 */
export const peoplePlugin = (
  baseURL: string,
  log: (line: string) => void = console.info,
  identity?: Identity,
) => {
  // A real host writes its own table here. In memory, a restart forgets it.
  const changes: (HostActivityEvent & { userId: string })[] = []
  return people({
    ...access,
    identity,
    enrich: async (_ctx, users) =>
      Object.fromEntries(users.map((user) => [user.id, demoMeta(user.id)])),
    invitations: { signUpUrl: `${baseURL}/sign-up` },
    tags: true,
    notes: true,
    sessions: true,
    inviteCodes: true,
    // Export and deletion of one account. Both are off unless a host asks.
    directory: betterAuthUserDirectory({ allowDelete: true }),
    accountExport: true,
    accountDeletion: {
      // The admin must have signed in during the last 10 minutes.
      confirm: recentSignIn(),
      // Staff with an admin role are protected already. A host with other
      // accounts that must survive names them here.
      protect: () => false,
    },
    activity: async (_ctx, { userId }) =>
      changes.filter((change) => change.userId === userId).toReversed(),
    hooks: {
      onInvite: ({ invitation }) => log(`people: send invite to ${invitation.email}`),
      onRevoke: ({ invitation }) => log(`people: invitation of ${invitation.email} revoked`),
      onStatusChange: ({ userId, status, expiresAt, actor }) => {
        const until = expiresAt ? ` until ${expiresAt.toISOString()}` : ''
        changes.push({
          id: crypto.randomUUID(),
          userId,
          event: `Status changed to ${status}${until}`,
          occurredAt: new Date(),
          actorId: actor.id,
        })
        if (changes.length > 500) changes.shift()
        log(`people: ${userId} is ${status}${until}`)
      },
    },
  })
}

/**
 * Banners as a host configures them: the default. Because People runs with
 * `tags: true`, a banner can also target a saved segment.
 */
export const bannersPlugin = (identity?: Identity) => banners({ ...access, identity })

/**
 * The feedback inbox as a host configures it: ideas from signed-in people,
 * private until an admin publishes their public wording, and two categories.
 */
export const feedbackPlugin = (identity?: Identity) =>
  feedback({ ...access, identity, categories: ['Data', 'Editor'] })

/**
 * Better Auth with email/password, the admin plugin, the waitlist, early
 * access, feature flags, people, banners and feedback, backed by Drizzle + SQLite. `hasEarlyAccess` and
 * `isFeatureEnabled` are the kit's server flags, kept next to the auth instance
 * they belong to.
 */
export function createAuth(
  db: Db,
  { baseURL, secret, adminToken, waitlistReferrals }: AuthOptions,
) {
  const identity = adminIdentity(adminToken)
  const earlyAccessInstance = earlyAccessPlugin(console.info, identity)
  const featuresInstance = featuresPlugin(identity)
  const auth = betterAuth({
    baseURL,
    secret,
    database: drizzleAdapter(db, { provider: 'sqlite', schema }),
    emailAndPassword: { enabled: true },
    plugins: [
      admin(),
      waitlistPlugin(console.info, identity, waitlistReferrals),
      earlyAccessInstance,
      featuresInstance,
      peoplePlugin(baseURL, console.info, identity),
      bannersPlugin(identity),
      feedbackPlugin(identity),
    ],
  })
  return Object.assign(auth, {
    hasEarlyAccess: earlyAccessInstance.hasEarlyAccess,
    isFeatureEnabled: featuresInstance.isEnabled,
  })
}

export type Auth = ReturnType<typeof createAuth>
