import { betterAuth, type BetterAuthOptions, type BetterAuthPlugin } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { admin } from 'better-auth/plugins'
import { createRequire } from 'node:module'
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite'

// Vite 5 does not know `node:sqlite` is a builtin and fails to resolve a static import.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string) => DatabaseSyncType
}

const ORIGIN = 'http://localhost:3000'
const PASSWORD = 'correct-horse-battery'

/**
 * A real Better Auth instance on in-memory SQLite, migrated from the plugin's
 * own schema, so tests exercise the generated tables and the real adapter.
 */
export async function createHarness<
  const P extends BetterAuthPlugin,
  const X extends BetterAuthPlugin[] = [],
>(
  plugin: P,
  authOptions: Omit<BetterAuthOptions, 'plugins' | 'database'> & {
    /** More plugins installed next to the one under test (the early-access agreement test). */
    extraPlugins?: X
    /** Leaves the `admin` plugin out. */
    withoutAdmin?: boolean
  } = {},
) {
  const { extraPlugins = [] as unknown as X, withoutAdmin, ...rest } = authOptions
  const sqlite = new DatabaseSync(':memory:')
  const options = {
    baseURL: ORIGIN,
    secret: 'test-secret-test-secret-test-secret-123',
    database: sqlite,
    emailAndPassword: { enabled: true },
    rateLimit: { enabled: false },
    logger: { disabled: true },
    plugins: [...(withoutAdmin ? [] : [admin()]), plugin, ...extraPlugins] as [
      ReturnType<typeof admin>,
      P,
      ...X,
    ],
    ...rest,
  }
  const { runMigrations } = await getMigrations(options)
  await runMigrations()
  const auth = betterAuth(options)

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    auth.handler(
      new Request(`${ORIGIN}/api/auth${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
      }),
    )

  async function signUp(email: string, name = 'Person') {
    const response = await post('/sign-up/email', { email, name, password: PASSWORD })
    if (!response.ok) throw new Error(`sign-up failed: ${response.status}`)
    return response.headers
  }

  /** Signs a user up and returns the request headers that carry their session. */
  async function sessionFor(email: string, role?: string) {
    const headers = await signUp(email)
    if (role) sqlite.prepare('UPDATE user SET role = ? WHERE email = ?').run(role, email)
    const cookie = headers
      .getSetCookie()
      .map((c: string) => c.split(';')[0])
      .join('; ')
    return new Headers({ cookie })
  }

  return { auth, sqlite, signUp, sessionFor, post, ORIGIN, PASSWORD }
}

export type Harness = Awaited<ReturnType<typeof createHarness>>
