import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { generateDrizzleSchema } from 'auth/api'
import { admin } from 'better-auth/plugins'
import { waitlist } from '@admin-kit/waitlist'
import type { ExecResult, Io } from './types'

// Fixtures for the CLI tests: small apps shaped like a fresh install of each
// supported stack, written to a temporary directory.

const tempDirs = new Set<string>()

/** A new directory in the OS temp folder, removed by `cleanupTempDirs`. */
export function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.add(dir)
  return dir
}

export function cleanupTempDirs() {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true })
  tempDirs.clear()
}

export function writeFiles(root: string, files: Record<string, string>) {
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, file)), { recursive: true })
    writeFileSync(join(root, file), content)
  }
}

export function read(root: string, file: string): string {
  return readFileSync(join(root, file), 'utf8')
}

export const AUTH_SOURCE = `import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { admin } from 'better-auth/plugins'
import { db } from './db'

export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: 'sqlite' }),
  emailAndPassword: { enabled: true },
  plugins: [admin()],
})
`

export const AUTH_CLIENT_SOURCE = `import { adminClient } from 'better-auth/client/plugins'
import { createAuthClient } from 'better-auth/react'

export const authClient = createAuthClient({ plugins: [adminClient()] })
`

const pkg = (deps: Record<string, string>) =>
  JSON.stringify({ name: 'app', private: true, dependencies: deps }, null, 2)

/** A fresh TanStack Start + Drizzle + Better Auth app. */
export function tanstackDrizzleApp(): string {
  const root = makeTempDir('admin-kit-app-')
  writeFiles(root, {
    'package.json': pkg({
      'niway-admin-kit': '0.1.0',
      '@tanstack/react-start': '^1.0.0',
      'better-auth': '^1.7.7',
      'drizzle-orm': '^0.45.0',
    }),
    'bun.lock': '',
    'drizzle.config.ts': `import { defineConfig } from 'drizzle-kit'

export default defineConfig({ dialect: 'sqlite', schema: './src/db/auth-schema.ts', out: './drizzle' })
`,
    'src/db/auth-schema.ts': `import { sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const user = sqliteTable('user', { id: text('id').primaryKey(), email: text('email').notNull() })
`,
    'src/db/index.ts': 'export const db = {} as never\n',
    'src/server/auth.ts': AUTH_SOURCE,
    'src/lib/auth-client.ts': AUTH_CLIENT_SOURCE,
  })
  return root
}

/** A Next.js + Prisma + Better Auth app (App Router, no `src`). */
export function nextPrismaApp(): string {
  const root = makeTempDir('admin-kit-app-')
  writeFiles(root, {
    'package.json': pkg({ next: '^16.0.0', '@prisma/client': '^7.0.0', 'better-auth': '^1.7.7' }),
    'package-lock.json': '{}',
    'prisma/schema.prisma': 'model User {\n  id String @id\n}\n',
    'app/page.tsx': 'export default function Page() { return null }\n',
    'lib/auth.ts': AUTH_SOURCE.replace('drizzleAdapter', 'prismaAdapter'),
    'lib/auth-client.ts': AUTH_CLIENT_SOURCE,
  })
  return root
}

export const CONVEX_CONFIG_SOURCE = `import { defineApp } from 'convex/server'
import betterAuth from '@convex-dev/better-auth/convex.config'
import staticHosting from '@convex-dev/static-hosting/convex.config'

const app = defineApp()
app.use(betterAuth)
app.use(staticHosting)

export default app
`

/** A TanStack Start app on Convex, with Better Auth running as a Convex component. */
export function convexApp(): string {
  const root = makeTempDir('admin-kit-app-')
  writeFiles(root, {
    'package.json': pkg({
      '@tanstack/react-start': '^1.0.0',
      '@convex-dev/better-auth': '^0.10.0',
      '@convex-dev/static-hosting': '^0.1.0',
      'better-auth': '^1.7.7',
      convex: '^1.52.0',
    }),
    'bun.lock': '',
    'convex/convex.config.ts': CONVEX_CONFIG_SOURCE,
    'convex/auth.ts': `import { betterAuth } from 'better-auth'

export const createAuth = (database: never) => betterAuth({ database, plugins: [] })
`,
    'src/lib/auth-client.ts': AUTH_CLIENT_SOURCE,
  })
  return root
}

export type FakeIo = Io & { output: string[]; calls: string[][] }

/**
 * An `Io` that records what the CLI printed and ran. `exec` stands in for the
 * Better Auth CLI: it writes the schema the real generator produces for the
 * plugins found in the auth file.
 */
export function fakeIo(root: string, overrides: Partial<Io> = {}): FakeIo {
  const output: string[] = []
  const calls: string[][] = []
  return {
    cwd: root,
    yes: false,
    output,
    calls,
    write: (text) => void output.push(text),
    writeError: (text) => void output.push(text),
    env: {},
    apiFetch: async () => new Response(null, { status: 404 }),
    confirm: async () => false,
    fetch: async () => ({ status: 401 }),
    async exec(command, args): Promise<ExecResult> {
      calls.push([command, ...args])
      const flag = (name: string) => args[args.indexOf(name) + 1]
      const out = flag('--output')
      if (args.includes('generate') && out) {
        const source = readFileSync(join(root, flag('--config')!), 'utf8')
        const plugins = [admin(), ...(/\bwaitlist\(\)/.test(source) ? [waitlist()] : [])]
        const { code } = await generateDrizzleSchema({
          adapter: { id: 'drizzle', options: { provider: 'sqlite', adapterConfig: {} } } as never,
          options: { plugins },
          file: out,
        })
        writeFileSync(out, code ?? '')
      }
      return { code: 0, output: '' }
    },
    ...overrides,
  }
}
