import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { run } from './index'
import { detect } from './detect'
import {
  AUTH_SOURCE,
  cleanupTempDirs,
  fakeIo,
  nextPrismaApp,
  read,
  tanstackDrizzleApp,
  writeFiles,
} from './test-app'

const text = (io: { output: string[] }) => io.output.join('\n')

afterEach(cleanupTempDirs)

/** What `drizzle-kit generate` would leave behind for the generated schema. */
const migrate = (root: string) =>
  writeFiles(root, {
    'drizzle/0000_waitlist.sql':
      'CREATE TABLE `waitlist_entry` (`id` text PRIMARY KEY NOT NULL, `email` text NOT NULL);\n',
  })

describe('detect', () => {
  it('finds TanStack Start, Drizzle and the Better Auth files', () => {
    expect(detect(tanstackDrizzleApp())).toEqual({
      framework: 'tanstack-start',
      orm: 'drizzle',
      authFile: 'src/server/auth.ts',
      authClientFile: 'src/lib/auth-client.ts',
      srcDir: 'src',
    })
  })

  it('finds Next.js, Prisma and a root-level app directory', () => {
    expect(detect(nextPrismaApp())).toEqual({
      framework: 'next',
      orm: 'prisma',
      authFile: 'lib/auth.ts',
      authClientFile: 'lib/auth-client.ts',
      srcDir: '',
    })
  })

  it('prefers the full-stack framework over Hono, and ignores node_modules', () => {
    const root = tanstackDrizzleApp()
    writeFiles(root, {
      'package.json': JSON.stringify({
        dependencies: { hono: '^4', '@tanstack/react-start': '^1' },
      }),
      'node_modules/better-auth/auth.ts': AUTH_SOURCE,
    })
    expect(detect(root)?.framework).toBe('tanstack-start')
    expect(detect(root)?.authFile).toBe('src/server/auth.ts')
  })

  it('returns null outside an app', () => {
    expect(detect(join(tanstackDrizzleApp(), 'src'))).toBeNull()
  })
})

describe('scripted install on a fresh TanStack Start + Drizzle + Better Auth app', () => {
  it('init + add waitlist wires the server, the client, the schema, the panel and the form', async () => {
    const root = tanstackDrizzleApp()

    expect(await run(['init', '--yes'], fakeIo(root))).toBe(0)
    const config = JSON.parse(read(root, 'admin-kit.json'))
    expect(config).toMatchObject({ framework: 'tanstack-start', orm: 'drizzle', addons: [] })

    const io = fakeIo(root)
    expect(await run(['add', 'waitlist', '--yes'], io)).toBe(0)

    // Backend: server plugin + import in the Better Auth config.
    const auth = read(root, 'src/server/auth.ts')
    expect(auth).toContain("import { waitlist } from 'niway-admin-kit/waitlist'")
    expect(auth).toContain('plugins: [admin(), waitlist()]')
    // Client plugin.
    const authClient = read(root, 'src/lib/auth-client.ts')
    expect(authClient).toContain("import { waitlistClient } from 'niway-admin-kit/client'")
    expect(authClient).toContain('plugins: [adminClient(), waitlistClient()]')
    // Panel route, the shared client and the example form.
    expect(read(root, 'src/routes/admin.tsx')).toContain(
      "import { adminClient } from '../lib/admin-client'",
    )
    expect(read(root, 'src/routes/admin.tsx')).toContain('<AdminPanel client={adminClient}')
    expect(read(root, 'src/lib/admin-client.ts')).toContain('createAdminKitClient()')
    expect(read(root, 'src/routes/waitlist.tsx')).toContain('<WaitlistForm')
    // Migration: the real Better Auth generator's output, written next to the schema.
    expect(read(root, 'src/db/auth-schema.ts')).toContain(
      'export const waitlistEntry = sqliteTable(\n  "waitlist_entry"',
    )
    expect(io.calls[0]).toEqual([
      'bunx',
      'auth@latest',
      'generate',
      '--config',
      'src/server/auth.ts',
      '--output',
      expect.stringContaining('auth-schema.ts'),
      '-y',
    ])
    expect(JSON.parse(read(root, 'admin-kit.json'))).toMatchObject({
      addons: ['waitlist'],
      adminRoute: 'src/routes/admin.tsx',
    })

    // `drizzle-kit generate` is the host's own step; once it ran, doctor is green.
    migrate(root)
    const doctor = fakeIo(root)
    expect(await run(['doctor'], doctor)).toBe(0)
    expect(text(doctor)).toContain('✓ Waitlist: table')
    expect(text(doctor)).toContain('All checks passed.')
  })

  it('is idempotent: a second add changes nothing', async () => {
    const root = tanstackDrizzleApp()
    await run(['init', '-y'], fakeIo(root))
    await run(['add', 'waitlist', '-y'], fakeIo(root))
    const snapshot = [
      'src/server/auth.ts',
      'src/lib/auth-client.ts',
      'src/routes/admin.tsx',
      'admin-kit.json',
    ].map((f) => read(root, f))
    const again = fakeIo(root)
    expect(await run(['add', 'waitlist', '-y'], again)).toBe(0)
    expect(
      [
        'src/server/auth.ts',
        'src/lib/auth-client.ts',
        'src/routes/admin.tsx',
        'admin-kit.json',
      ].map((f) => read(root, f)),
    ).toEqual(snapshot)
    expect(text(again)).toContain('already has waitlist()')
  })
})

describe('no write without a diff', () => {
  it('writes nothing when the user declines, after showing every diff', async () => {
    const root = tanstackDrizzleApp()
    const io = fakeIo(root, { confirm: async () => false })
    expect(await run(['init'], io)).toBe(1)
    expect(existsSync(join(root, 'admin-kit.json'))).toBe(false)
    expect(text(io)).toContain('+++ b/admin-kit.json')
  })

  it('writes nothing without --yes when there is no terminal to ask', async () => {
    const root = tanstackDrizzleApp()
    await run(['init', '-y'], fakeIo(root))
    const before = read(root, 'src/server/auth.ts')
    // The default confirm in a pipe (stdin is not a TTY) answers no.
    const io = fakeIo(root, { confirm: async () => false })
    expect(await run(['add', 'waitlist'], io)).toBe(1)
    expect(read(root, 'src/server/auth.ts')).toBe(before)
    expect(existsSync(join(root, 'src/routes/admin.tsx'))).toBe(false)
    expect(io.calls).toEqual([])
  })

  it('shows the diff before it writes, and asks per file', async () => {
    const root = tanstackDrizzleApp()
    await run(['init', '-y'], fakeIo(root))
    const asked: string[] = []
    const io = fakeIo(root, {
      confirm: async (question) => {
        // By the time the question is asked, the diff for that file is already printed.
        const file = question.replace(/^Write |\?$/g, '')
        expect(text(io)).toContain(`+++ b/${file}`)
        asked.push(file)
        return file === 'src/server/auth.ts'
      },
    })
    expect(await run(['add', 'waitlist'], io)).toBe(1)
    expect(asked).toContain('src/server/auth.ts')
    expect(read(root, 'src/server/auth.ts')).toContain('waitlist()')
    expect(read(root, 'src/lib/auth-client.ts')).not.toContain('waitlistClient')
  })

  it('still prints the diff with --yes', async () => {
    const root = tanstackDrizzleApp()
    const io = fakeIo(root)
    await run(['init', '--yes'], io)
    expect(text(io)).toContain('+++ b/admin-kit.json')
  })
})

describe('add: unknown shapes and missing setup', () => {
  it('needs init first', async () => {
    const io = fakeIo(tanstackDrizzleApp())
    expect(await run(['add', 'waitlist', '-y'], io)).toBe(1)
    expect(text(io)).toContain('admin-kit init')
  })

  it('rejects an unknown add-on', async () => {
    const io = fakeIo(tanstackDrizzleApp())
    expect(await run(['add', 'nope'], io)).toBe(2)
    expect(text(io)).toContain('waitlist | early-access')
  })

  it('prints exact manual steps instead of guessing when the auth config has an unknown shape', async () => {
    const root = tanstackDrizzleApp()
    writeFiles(root, {
      'src/server/auth.ts': `import { betterAuth } from 'better-auth'\nconst options = { plugins: [] }\nexport const auth = betterAuth(options)\n`,
    })
    await run(['init', '-y'], fakeIo(root))
    const original = read(root, 'src/server/auth.ts')
    const io = fakeIo(root)
    expect(await run(['add', 'waitlist', '-y'], io)).toBe(0)
    expect(read(root, 'src/server/auth.ts')).toBe(original)
    expect(text(io)).toContain('Could not edit src/server/auth.ts')
    expect(text(io)).toContain("import { waitlist } from 'niway-admin-kit/waitlist'")
    expect(text(io)).toContain('plugins: [..., waitlist()]')
    // No schema is generated while the server plugin is missing.
    expect(io.calls).toEqual([])
  })

  it('uses the App Router layout on Next.js and reports a failing Better Auth CLI', async () => {
    const root = nextPrismaApp()
    await run(['init', '-y'], fakeIo(root))
    const calls: string[][] = []
    const io = fakeIo(root, {
      exec: async (command, args) => {
        calls.push([command, ...args])
        return { code: 1, output: 'boom' }
      },
    })
    expect(await run(['add', 'waitlist', '-y'], io)).toBe(1)
    expect(read(root, 'app/admin/page.tsx')).toContain("'use client'")
    expect(read(root, 'app/admin/page.tsx')).toContain("from '../../lib/admin-client'")
    expect(read(root, 'app/waitlist/page.tsx')).toContain('<WaitlistForm')
    // An npm project runs the CLI through npx and starts Prisma from the host's own schema.
    expect(calls[0]?.slice(0, 3)).toEqual(['npx', '--yes', 'auth@latest'])
    expect(text(io)).toContain('boom')
    expect(text(io)).toContain('The Better Auth CLI failed')
  })

  it('hands over only the waitlist table when the host keeps the auth tables in its own schema', async () => {
    const root = tanstackDrizzleApp()
    rmSync(join(root, 'src/db/auth-schema.ts'))
    writeFiles(root, {
      'drizzle.config.ts': `export default { schema: './src/db/schema.ts', out: './drizzle' }\n`,
      'src/db/schema.ts': `import { sqliteTable, text } from 'drizzle-orm/sqlite-core'\nexport const user = sqliteTable('user', { id: text('id') })\n`,
    })
    await run(['init', '-y'], fakeIo(root))
    const io = fakeIo(root)
    expect(await run(['add', 'waitlist', '-y'], io)).toBe(0)
    expect(existsSync(join(root, 'src/db/auth-schema.ts'))).toBe(false)
    expect(text(io)).toContain('add the Waitlist table to your Drizzle schema')
    expect(text(io)).toMatch(/export const waitlistEntry = sqliteTable\(\s+"waitlist_entry"/)
    expect(text(io)).not.toContain('export const session ')
  })
})

/** An app with the waitlist installed through the CLI. */
const installed = async () => {
  const root = tanstackDrizzleApp()
  await run(['init', '-y'], fakeIo(root))
  await run(['add', 'waitlist', '-y'], fakeIo(root))
  return root
}

describe('doctor', () => {
  it('reports a missing table and exits non-zero', async () => {
    const root = tanstackDrizzleApp()
    await run(['init', '-y'], fakeIo(root))
    // Plugins are wired, but the schema was never generated.
    await run(
      ['add', 'waitlist', '-y'],
      fakeIo(root, { exec: async () => ({ code: 0, output: '' }) }),
    )
    const io = fakeIo(root)
    expect(await run(['doctor'], io)).toBe(1)
    expect(text(io)).toMatch(
      /✗ Waitlist: table: no table waitlistEntry \/ waitlist_entry in src\/db\/auth-schema\.ts/,
    )
    expect(text(io)).toContain('1 check failed.')
  })

  it('reports a missing column', async () => {
    const root = await installed()
    migrate(root)
    writeFiles(root, {
      'src/db/auth-schema.ts': read(root, 'src/db/auth-schema.ts').replace(
        /\n\s*decidedAt: .*\n/,
        '\n',
      ),
    })
    const io = fakeIo(root)
    expect(await run(['doctor'], io)).toBe(1)
    expect(text(io)).toContain('✗ Waitlist: columns')
    expect(text(io)).toContain('decidedAt')
  })

  it('reports a table that has no migration yet', async () => {
    const root = await installed()
    const io = fakeIo(root)
    expect(await run(['doctor'], io)).toBe(1)
    expect(text(io)).toContain('✗ Waitlist: migration')
    expect(text(io)).toContain('drizzle-kit generate')
  })

  it('reports a plugin missing from the Better Auth config', async () => {
    const root = await installed()
    migrate(root)
    writeFiles(root, { 'src/server/auth.ts': AUTH_SOURCE })
    const io = fakeIo(root)
    expect(await run(['doctor'], io)).toBe(1)
    expect(text(io)).toContain('✗ Waitlist: server plugin')
  })

  it.each([
    ['too short', 'short-token', 'is shorter than 32 characters'],
    ['padded with a space', `${'x'.repeat(32)} `, 'has leading or trailing whitespace'],
    ['ending in a newline', `${'x'.repeat(32)}\n`, 'has leading or trailing whitespace'],
  ])('warns when the configured token is %s', async (_, token, problem) => {
    const root = await installed()
    migrate(root)
    const io = fakeIo(root, { env: { ADMIN_KIT_TOKEN: token } })
    expect(await run(['doctor'], io)).toBe(0)
    expect(text(io)).toContain(
      `! ADMIN_KIT_TOKEN: ${problem}; a server configured with it refuses to start, so requests to it fail`,
    )
    expect(text(io)).not.toContain(token.trim())
  })

  it('says nothing about a token a server accepts', async () => {
    const root = await installed()
    migrate(root)
    const io = fakeIo(root, { env: { ADMIN_KIT_TOKEN: 'x'.repeat(32) } })
    await run(['doctor'], io)
    expect(text(io)).not.toContain('ADMIN_KIT_TOKEN')
  })

  it('requires an admin role source', async () => {
    const root = await installed()
    migrate(root)
    writeFiles(root, {
      'src/server/auth.ts': read(root, 'src/server/auth.ts')
        .replace('admin(), ', '')
        .replace("import { admin } from 'better-auth/plugins'\n", ''),
    })
    const io = fakeIo(root)
    expect(await run(['doctor'], io)).toBe(1)
    expect(text(io)).toContain('✗ Waitlist: admin role')
  })

  it('accepts an access policy chain as the admin source', async () => {
    const root = await installed()
    migrate(root)
    writeFiles(root, {
      'src/server/auth.ts': read(root, 'src/server/auth.ts')
        .replace('admin(), ', '')
        .replace("import { admin } from 'better-auth/plugins'\n", '')
        .replace('waitlist()', 'waitlist({ access: { policies: [policies.adminSince()] } })'),
    })
    const io = fakeIo(root)
    await run(['doctor'], io)
    expect(text(io)).toContain('✓ Waitlist: admin role: custom access / isAdmin / adminRoles')
  })

  it('does not take an unrelated access key for an admin source', async () => {
    const root = await installed()
    migrate(root)
    writeFiles(root, {
      'src/server/auth.ts': read(root, 'src/server/auth.ts')
        .replace('admin(), ', "other({ access: 'public' }), ")
        .replace("import { admin } from 'better-auth/plugins'\n", ''),
    })
    const io = fakeIo(root)
    expect(await run(['doctor'], io)).toBe(1)
    expect(text(io)).toContain('✗ Waitlist: admin role')
  })

  it('warns when the rate limiter has no trusted IP source, and passes once it has one', async () => {
    const root = await installed()
    migrate(root)
    const io = fakeIo(root)
    expect(await run(['doctor'], io)).toBe(0)
    expect(text(io)).toMatch(/! rate-limit IP source: .*cf-connecting-ip/)

    // The access allowlist's own trustedProxies key says nothing about the limiter.
    writeFiles(root, {
      'src/server/auth.ts': read(root, 'src/server/auth.ts').replace(
        'betterAuth({',
        "betterAuth({\n  // policies.ipAllowlist(['10.0.0.0/8'], { trustedProxies: ['10.0.0.1'] })\n",
      ),
    })
    const allowlistOnly = fakeIo(root)
    await run(['doctor'], allowlistOnly)
    expect(text(allowlistOnly)).toMatch(/! rate-limit IP source/)

    writeFiles(root, {
      'src/server/auth.ts': read(root, 'src/server/auth.ts').replace(
        'betterAuth({',
        "betterAuth({\n  advanced: { ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] } },",
      ),
    })
    const fixed = fakeIo(root)
    expect(await run(['doctor'], fixed)).toBe(0)
    expect(text(fixed)).toContain('✓ rate-limit IP source')

    writeFiles(root, {
      'src/server/auth.ts': read(root, 'src/server/auth.ts').replace(
        "ipAddress: { ipAddressHeaders: ['cf-connecting-ip'] }",
        'ipAddress: { disableIpTracking: true }',
      ),
    })
    const untracked = fakeIo(root)
    await run(['doctor'], untracked)
    expect(text(untracked)).toContain('✓ rate-limit IP source')
  })

  it('fails when the origin or CSRF check is turned off', async () => {
    const root = await installed()
    migrate(root)
    writeFiles(root, {
      'src/server/auth.ts': read(root, 'src/server/auth.ts').replace(
        'betterAuth({',
        'betterAuth({\n  advanced: { disableCSRFCheck: true },',
      ),
    })
    const io = fakeIo(root)
    expect(await run(['doctor'], io)).toBe(1)
    expect(text(io)).toContain('✗ origin and CSRF checks: disableCSRFCheck is true')
  })

  it('probes a running server: 401 passes, an open endpoint fails', async () => {
    const root = await installed()
    migrate(root)
    const protectedIo = fakeIo(root, { fetch: async () => ({ status: 403 }) })
    expect(await run(['doctor', '--url', 'http://localhost:3000/'], protectedIo)).toBe(0)
    expect(text(protectedIo)).toContain('http://localhost:3000/api/auth/waitlist/stats answers 403')

    const openIo = fakeIo(root, { fetch: async () => ({ status: 200 }) })
    expect(await run(['doctor', '--url', 'http://localhost:3000'], openIo)).toBe(1)
    expect(text(openIo)).toContain('✗ Waitlist: admin endpoint protected')
  })

  it('fails when the better-auth version is outside the range the kit supports', async () => {
    const root = await installed()
    migrate(root)
    mkdirSync(join(root, 'node_modules/niway-admin-kit'), { recursive: true })
    mkdirSync(join(root, 'node_modules/better-auth'), { recursive: true })
    writeFileSync(
      join(root, 'node_modules/niway-admin-kit/package.json'),
      JSON.stringify({ version: '0.1.0', peerDependencies: { 'better-auth': '^1.7.7' } }),
    )
    writeFileSync(
      join(root, 'node_modules/better-auth/package.json'),
      JSON.stringify({ version: '1.6.0' }),
    )
    const io = fakeIo(root)
    expect(await run(['doctor'], io)).toBe(1)
    expect(text(io)).toContain('1.6.0 does not satisfy ^1.7.7')

    writeFileSync(
      join(root, 'node_modules/better-auth/package.json'),
      JSON.stringify({ version: '1.7.9' }),
    )
    expect(await run(['doctor'], fakeIo(root))).toBe(0)
  })

  it('asks for init when there is no config', async () => {
    const io = fakeIo(tanstackDrizzleApp())
    expect(await run(['doctor'], io)).toBe(1)
    expect(text(io)).toContain('admin-kit init')
  })
})
