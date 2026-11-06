import { earlyAccess } from '@niway/admin-kit/early-access'
import { waitlist } from '@niway/admin-kit/waitlist'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { admin } from 'better-auth/plugins'
import { schema, type Db } from './db.server'

export type AuthOptions = { baseURL: string; secret: string }

// `features` is the only list of feature names: the client hook and
// `hasEarlyAccess` accept these two strings and nothing else.
export const earlyAccessPlugin = earlyAccess({ features: ['cloud-beta', 'alpha'] })

/** Better Auth with email/password, the admin plugin and the kit, on Drizzle + SQLite. */
export function createAuth(db: Db, { baseURL, secret }: AuthOptions) {
  return betterAuth({
    baseURL,
    secret,
    // Only this origin may call the auth endpoints from a browser.
    trustedOrigins: [baseURL],
    database: drizzleAdapter(db, { provider: 'sqlite', schema }),
    emailAndPassword: { enabled: true },
    plugins: [
      admin(),
      waitlist({
        hooks: {
          // The kit has no mailer; a real app would send the invite here.
          onApprove: ({ entry }) => console.info(`waitlist: send invite to ${entry.email}`),
        },
      }),
      earlyAccessPlugin,
    ],
  })
}

export type Auth = ReturnType<typeof createAuth>
