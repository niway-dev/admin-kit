import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { admin } from 'better-auth/plugins'
import type { Db } from '../db'
import { schema } from '../db'

export type AuthOptions = { baseURL: string; secret: string }

/** Better Auth with email/password and the admin plugin, backed by Drizzle + SQLite. */
export function createAuth(db: Db, { baseURL, secret }: AuthOptions) {
  return betterAuth({
    baseURL,
    secret,
    database: drizzleAdapter(db, { provider: 'sqlite', schema }),
    emailAndPassword: { enabled: true },
    plugins: [admin()],
  })
}

export type Auth = ReturnType<typeof createAuth>
