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
    ],
  })

/** Better Auth with email/password, the admin plugin and the waitlist, backed by Drizzle + SQLite. */
export function createAuth(db: Db, { baseURL, secret }: AuthOptions) {
  return betterAuth({
    baseURL,
    secret,
    database: drizzleAdapter(db, { provider: 'sqlite', schema }),
    emailAndPassword: { enabled: true },
    plugins: [admin(), waitlistPlugin()],
  })
}

export type Auth = ReturnType<typeof createAuth>
