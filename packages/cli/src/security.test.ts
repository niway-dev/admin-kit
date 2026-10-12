import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { authCliPackage } from './add'
import { getAddon } from './addons'
import { isSafeRelativePath, resolveInside } from './paths'
import { run } from './index'
import { fakeIo, read, tanstackDrizzleApp, writeFiles } from './test-app'

const text = (io: { output: string[] }) => io.output.join('\n')
const outside = () => mkdtempSync(join(tmpdir(), 'admin-kit-outside-'))

describe('add-on lookup', () => {
  it('does not resolve inherited object keys to an add-on', async () => {
    expect(getAddon('constructor')).toBeUndefined()
    expect(getAddon('__proto__')).toBeUndefined()
    expect(getAddon('toString')).toBeUndefined()
    const io = fakeIo(tanstackDrizzleApp())
    expect(await run(['add', 'constructor'], io)).toBe(1)
    expect(text(io)).toContain('Usage: admin-kit add')
  })
})

describe('paths', () => {
  it('accepts plain relative paths and rejects the rest', () => {
    for (const ok of ['src/server/auth.ts', 'src/routes/api/auth/$.ts', 'app/(auth)/auth.ts']) {
      expect(isSafeRelativePath(ok)).toBe(true)
    }
    for (const bad of [
      '',
      '../x.ts',
      'src/../../x.ts',
      '/etc/passwd',
      'C:\\x.ts',
      '-rf',
      "src/a'b.ts",
      'src/a"b.ts',
      'src/a`b.ts',
      'src\\a.ts',
      'src/a\nb.ts',
      42,
      null,
    ]) {
      expect(isSafeRelativePath(bad)).toBe(false)
    }
  })

  it('refuses a path that leaves the project through a symlinked directory', () => {
    const root = tanstackDrizzleApp()
    symlinkSync(outside(), join(root, 'src', 'linked'))
    expect(() => resolveInside(root, 'src/linked/new.ts')).toThrow(/outside the project/)
    expect(() => resolveInside(root, 'src/server/new.ts')).not.toThrow()
  })

  it('refuses a symlinked file and a dangling symlink that point outside', () => {
    const root = tanstackDrizzleApp()
    const away = outside()
    writeFileSync(join(away, 'real.ts'), 'secret')
    symlinkSync(join(away, 'real.ts'), join(root, 'src', 'file.ts'))
    symlinkSync(join(away, 'missing.ts'), join(root, 'src', 'dangling.ts'))
    expect(() => resolveInside(root, 'src/file.ts')).toThrow(/outside the project/)
    expect(() => resolveInside(root, 'src/dangling.ts')).toThrow(/outside the project/)
  })
})

describe('admin-kit.json is not trusted', () => {
  const init = async (mutate: (config: Record<string, unknown>) => void) => {
    const root = tanstackDrizzleApp()
    await run(['init', '-y'], fakeIo(root))
    const config = JSON.parse(read(root, 'admin-kit.json')) as Record<string, unknown>
    mutate(config)
    writeFileSync(join(root, 'admin-kit.json'), JSON.stringify(config))
    return root
  }

  it('does not write outside the project when srcDir climbs out of it', async () => {
    const root = await init((c) => (c.srcDir = '../../../tmp/admin-kit-escape'))
    const io = fakeIo(root)
    expect(await run(['add', 'waitlist', '-y'], io)).toBe(1)
    expect(text(io)).toContain('"srcDir" must be a relative path inside the project')
    expect(existsSync('/tmp/admin-kit-escape')).toBe(false)
  })

  it('does not read or edit an auth file outside the project', async () => {
    const away = outside()
    writeFileSync(
      join(away, 'auth.ts'),
      "import { betterAuth } from 'better-auth'\nbetterAuth({ plugins: [] })\n",
    )
    const root = await init((c) => (c.authFile = join(away, 'auth.ts')))
    const io = fakeIo(root)
    expect(await run(['add', 'waitlist', '-y'], io)).toBe(1)
    expect(readFileSync(join(away, 'auth.ts'), 'utf8')).not.toContain('waitlist')
    expect(io.calls).toEqual([])
  })

  it('does not write through a symlink that leaves the project', async () => {
    const root = await init(() => {})
    const away = outside()
    mkdirSync(join(root, 'src', 'routes'), { recursive: true })
    symlinkSync(join(away, 'admin.tsx'), join(root, 'src', 'routes', 'admin.tsx'))
    const io = fakeIo(root)
    expect(await run(['add', 'waitlist', '-y'], io)).toBe(1)
    expect(existsSync(join(away, 'admin.tsx'))).toBe(false)
  })

  it('keeps a quote in srcDir out of the generated code', async () => {
    const root = await init((c) => (c.srcDir = "src');process.exit(1);('"))
    const io = fakeIo(root)
    expect(await run(['add', 'waitlist', '-y'], io)).toBe(1)
    expect(text(io)).toContain('"srcDir"')
  })

  it('rejects a table name that is not an identifier', async () => {
    const root = await init((c) => (c.tableNames = { waitlistEntry: 'a; DROP TABLE user' }))
    const io = fakeIo(root)
    expect(await run(['doctor'], io)).toBe(1)
    expect(text(io)).toContain('"tableNames.waitlistEntry"')
  })

  it('ignores add-on ids that are not strings and reports unknown ones', async () => {
    const root = await init((c) => (c.addons = ['constructor', 7]))
    const io = fakeIo(root)
    expect(await run(['doctor'], io)).toBe(1)
    expect(text(io)).toContain('add-on constructor: unknown to this CLI version')
  })
})

describe('running the Better Auth CLI', () => {
  it('asks before it downloads and runs it, and runs nothing without an answer', async () => {
    const root = tanstackDrizzleApp()
    await run(['init', '-y'], fakeIo(root))
    const io = fakeIo(root, {
      confirm: async (question) => !question.startsWith('Run `') && true,
    })
    // Files are approved, the command is not.
    expect(await run(['add', 'waitlist'], io)).toBe(1)
    expect(io.calls).toEqual([])
    expect(text(io)).toContain('Skipped. Run it yourself when ready')
  })

  it('pins the CLI to the installed Better Auth version', async () => {
    const root = tanstackDrizzleApp()
    expect(authCliPackage(root)).toBe('auth@latest')
    writeFiles(root, {
      'node_modules/better-auth/package.json': '{"version":"1.7.7"}',
    })
    expect(authCliPackage(root)).toBe('auth@1.7.7')
    writeFiles(root, {
      'node_modules/better-auth/package.json': '{"version":"1.7.7; rm -rf /"}',
    })
    expect(authCliPackage(root)).toBe('auth@latest')
  })
})

describe('doctor --url', () => {
  it('only probes http(s) URLs', async () => {
    const root = tanstackDrizzleApp()
    await run(['init', '-y'], fakeIo(root))
    await run(['add', 'waitlist', '-y'], fakeIo(root))
    const io = fakeIo(root)
    await run(['doctor', '--url', 'file:///etc/passwd'], io)
    expect(text(io)).toContain('--url must be http(s)://')
  })
})

describe('add early-access', () => {
  it('passes the required features option, so the plugin does not throw at startup', async () => {
    const root = tanstackDrizzleApp()
    await run(['init', '-y'], fakeIo(root))
    await run(
      ['add', 'early-access', '-y'],
      fakeIo(root, { exec: async () => ({ code: 1, output: '' }) }),
    )
    const auth = read(root, 'src/server/auth.ts')
    expect(auth).toContain("import { earlyAccess } from '@niway/admin-kit/early-access'")
    expect(auth).toContain("earlyAccess({ features: ['new-editor'] })")
  })
})
