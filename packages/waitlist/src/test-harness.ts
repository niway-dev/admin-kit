import { betterAuth, type BetterAuthOptions } from 'better-auth'
import { getMigrations } from 'better-auth/db/migration'
import { admin } from 'better-auth/plugins'
import { createRequire } from 'node:module'
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite'
import { waitlist } from './plugin'

// Vite 5 does not know `node:sqlite` is a builtin and fails to resolve a static import.
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as {
  DatabaseSync: new (path: string) => DatabaseSyncType
}

const ORIGIN = 'http://localhost:3000'
const PASSWORD = 'correct-horse-battery'

// Better Auth keeps its memory rate limiter in a module-level Map, which
// `isolate: false` shares across test files: each harness signs up from its own
// address. The second octet keeps this file's addresses apart from other harnesses'.
let harnessCount = 0
const nextHarnessIp = () => {
  harnessCount += 1
  return `10.2.${harnessCount >> 8}.${harnessCount & 255}`
}

/**
 * A real Better Auth instance on in-memory SQLite, migrated from the plugin's
 * own schema, so tests exercise the generated tables and the real adapter.
 */
export async function createHarness<const P extends ReturnType<typeof waitlist<any>>>(
  plugin: P,
  authOptions: Omit<BetterAuthOptions, 'plugins' | 'database'> & {
    /** An existing database, to install the plugin over rows another harness wrote. */
    database?: InstanceType<typeof DatabaseSync>
  } = {},
  adminOptions: Parameters<typeof admin>[0] = {},
) {
  const harnessIp = nextHarnessIp()
  const { database, ...hostOptions } = authOptions
  const sqlite = database ?? new DatabaseSync(':memory:')
  const options = {
    baseURL: ORIGIN,
    secret: 'test-secret-test-secret-test-secret-123',
    database: sqlite,
    // Plain text instead of scrypt: no test here asserts on hashing, and scrypt
    // was most of the suite's CPU time.
    emailAndPassword: {
      enabled: true,
      password: {
        hash: async (password: string) => password,
        verify: async ({ hash, password }: { hash: string; password: string }) => hash === password,
      },
    },
    rateLimit: { enabled: false },
    logger: { disabled: true },
    plugins: [admin(adminOptions), plugin],
    ...hostOptions,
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
    const response = await post(
      '/sign-up/email',
      { email, name, password: PASSWORD },
      { 'x-forwarded-for': harnessIp },
    )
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

  /**
   * Marks the email verified through Better Auth's own user update, so the
   * database hooks run as they do after a real verification link.
   */
  async function verifyEmail(email: string) {
    const context = await auth.$context
    await context.internalAdapter.updateUserByEmail(email, { emailVerified: true })
  }

  /** Signs up and verifies the email, like a person who clicked the verification link. */
  async function verifiedSessionFor(email: string, role?: string) {
    const headers = await sessionFor(email, role)
    await verifyEmail(email)
    return headers
  }

  return {
    auth,
    sqlite,
    signUp,
    sessionFor,
    verifyEmail,
    verifiedSessionFor,
    post,
    ORIGIN,
    PASSWORD,
  }
}

export type Harness = Awaited<ReturnType<typeof createHarness>>
