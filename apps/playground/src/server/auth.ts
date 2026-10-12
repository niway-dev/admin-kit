import { earlyAccess } from '@niway/admin-kit/early-access'
import { waitlist } from '@niway/admin-kit/waitlist'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { admin } from 'better-auth/plugins'
import type { Db } from '../db'
import { schema } from '../db'

export type AuthOptions = { baseURL: string; secret: string }

/**
 * The waitlist as a host configures it: an extra typed field, a hook that
 * stands in for "send the invite email", and one admin action the panel shows
 * as a button.
 */
export const waitlistPlugin = (log: (line: string) => void = console.info) =>
  waitlist({
    additionalFields: { company: { type: 'string', label: 'Company' } },
    hooks: {
      onJoin: ({ entry }) => log(`waitlist: ${entry.email} joined at #${entry.position}`),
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
export const earlyAccessPlugin = (log: (line: string) => void = console.info) =>
  earlyAccess({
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
 * Better Auth with email/password, the admin plugin, the waitlist and early
 * access, backed by Drizzle + SQLite. `hasEarlyAccess` is the kit's server flag,
 * kept next to the auth instance it belongs to.
 */
export function createAuth(db: Db, { baseURL, secret }: AuthOptions) {
  const earlyAccessInstance = earlyAccessPlugin()
  const auth = betterAuth({
    baseURL,
    secret,
    database: drizzleAdapter(db, { provider: 'sqlite', schema }),
    emailAndPassword: { enabled: true },
    plugins: [admin(), waitlistPlugin(), earlyAccessInstance],
  })
  return Object.assign(auth, { hasEarlyAccess: earlyAccessInstance.hasEarlyAccess })
}

export type Auth = ReturnType<typeof createAuth>
