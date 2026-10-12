import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { admin } from 'better-auth/plugins'
import { schema, type Db } from './db.server'

export type AuthOptions = { baseURL: string; secret: string }

/** Better Auth with email/password and the admin plugin, on Drizzle + SQLite. */
export function createAuth(db: Db, { baseURL, secret }: AuthOptions) {
  return betterAuth({
    baseURL,
    secret,
    // Only this origin may call the auth endpoints from a browser.
    trustedOrigins: [baseURL],
    database: drizzleAdapter(db, { provider: 'sqlite', schema }),
    emailAndPassword: { enabled: true },
    plugins: [admin()],
  })
}

export type Auth = ReturnType<typeof createAuth>
