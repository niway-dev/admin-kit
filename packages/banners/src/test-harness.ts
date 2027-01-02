import { betterAuth, type BetterAuthPlugin } from 'better-auth'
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
 * A real Better Auth instance on in-memory SQLite, migrated from the plugins'
 * own schemas, driven over HTTP.
 */
export async function createHarness(plugins: BetterAuthPlugin[]) {
  const sqlite = new DatabaseSync(':memory:')
  const options = {
    baseURL: ORIGIN,
    secret: 'test-secret-test-secret-test-secret-123',
    database: sqlite,
    emailAndPassword: { enabled: true },
    rateLimit: { enabled: false },
    logger: { disabled: true },
    plugins: [admin(), ...plugins],
  }
  const { runMigrations } = await getMigrations(options)
  await runMigrations()
  const auth = betterAuth(options)

  /** GET without a body, POST with one; `headers: null` is an anonymous visitor. */
  async function call(path: string, body?: unknown, headers: Headers | null = null) {
    const response = await auth.handler(
      new Request(`${ORIGIN}/api/auth${path}`, {
        method: body ? 'POST' : 'GET',
        headers: {
          cookie: headers?.get('cookie') ?? '',
          origin: ORIGIN,
          'content-type': 'application/json',
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }),
    )
    const text = await response.text()
    return {
      status: response.status,
      headers: response.headers,
      body: (text ? JSON.parse(text) : null) as any,
    }
  }

  /** Signs a user up and returns their id and the headers that carry their session. */
  async function signUp(email: string, role?: string) {
    const response = await auth.handler(
      new Request(`${ORIGIN}/api/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, name: email.split('@')[0], password: PASSWORD }),
      }),
    )
    if (!response.ok) throw new Error(`sign-up failed: ${response.status}`)
    if (role) sqlite.prepare('UPDATE user SET role = ? WHERE email = ?').run(role, email)
    const { id } = sqlite.prepare('SELECT id FROM user WHERE email = ?').get(email) as {
      id: string
    }
    const cookie = response.headers
      .getSetCookie()
      .map((c) => c.split(';')[0])
      .join('; ')
    return { id, headers: new Headers({ cookie }) }
  }

  return { auth, sqlite, call, signUp }
}
