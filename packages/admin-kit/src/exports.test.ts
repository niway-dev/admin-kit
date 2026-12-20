import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transform } from 'lightningcss'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// These tests check the *built* package, the thing consumers install. They run
// after `bun run build` in `bun run verify`; on a fresh checkout, build first.
const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = resolve(pkgDir, '..', '..')
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as {
  name: string
  bin: Record<string, string>
  exports: Record<string, string | Record<string, string>>
  dependencies: Record<string, string>
  devDependencies: Record<string, string>
  peerDependencies: Record<string, string>
  publishConfig: { access: string; provenance?: boolean }
}

function targets(value: string | Record<string, string>): string[] {
  return typeof value === 'string' ? [value] : Object.values(value)
}

const subpaths = Object.keys(pkg.exports).filter((key) => key !== './package.json')
const codeSubpaths = subpaths.filter((key) => !key.endsWith('.css'))

// Better Auth is an optional peer: a host on another stack (a Cloudflare
// Worker behind Access, say) installs none of it. A resolve hook makes every
// `better-auth` import fail, as it would there, and each subpath is sorted
// into "loads" or "needs Better Auth". A new subpath has to pick a side.
// `module.register` needs Node 20.6 or later to run these tests; the
// published package itself still supports every Node 20.
const needsBetterAuth = ['./waitlist', './early-access', './features', './adapters/better-auth']
const withoutBetterAuth = (specifier: string) => {
  const hook = `export async function resolve(s, c, next) {
    if (s === 'better-auth' || s.startsWith('better-auth/')) {
      throw Object.assign(new Error('better-auth is not installed: ' + s), { code: 'ERR_MODULE_NOT_FOUND' })
    }
    return next(s, c)
  }`
  const register = `import { register } from 'node:module'; register(${JSON.stringify(`data:text/javascript,${encodeURIComponent(hook)}`)})`
  return execFileSync(
    'node',
    [
      '--import',
      `data:text/javascript,${encodeURIComponent(register)}`,
      '--input-type=module',
      '-e',
      `try { await import(${JSON.stringify(specifier)}); console.log('loaded') } catch (e) { console.log(e.message) }`,
    ],
    { cwd: pkgDir, encoding: 'utf8' },
  ).trim()
}

describe('published package exports', () => {
  it('declares every documented subpath', () => {
    expect(subpaths).toEqual([
      '.',
      './waitlist',
      './early-access',
      './features',
      './client',
      './adapters/better-auth',
      './adapters/cloudflare-access',
      './providers/captcha',
      './providers/email',
      './react',
      './admin',
      './admin.css',
    ])
  })

  it.each(Object.entries(pkg.exports))(
    'resolves every target of %s to a built file',
    (_, value) => {
      for (const target of targets(value)) {
        expect(existsSync(join(pkgDir, target)), `${target} is missing; run bun run build`).toBe(
          true,
        )
      }
    },
  )

  it('points the admin-kit bin at an executable built file', () => {
    expect(pkg.bin['admin-kit']).toBeDefined()
    const out = execFileSync('node', [join(pkgDir, pkg.bin['admin-kit']!), '--help'], {
      encoding: 'utf8',
    })
    expect(out).toContain('Usage: admin-kit')
  })

  // A real import through Node's resolver by package name (self-reference), so
  // the exports map itself is exercised, not just the files behind it.
  it.each(codeSubpaths)('imports %s by its package specifier', (subpath) => {
    const specifier = subpath === '.' ? pkg.name : `${pkg.name}${subpath.slice(1)}`
    const out = execFileSync(
      'node',
      [
        '--input-type=module',
        '-e',
        `const m = await import(${JSON.stringify(specifier)}); console.log(Object.keys(m).length)`,
      ],
      { cwd: pkgDir, encoding: 'utf8' },
    )
    expect(Number(out.trim())).toBeGreaterThan(0)
  })

  it.each(codeSubpaths)('loads %s without better-auth only when it does not need it', (subpath) => {
    const specifier = subpath === '.' ? pkg.name : `${pkg.name}${subpath.slice(1)}`
    const out = withoutBetterAuth(specifier)
    if (needsBetterAuth.includes(subpath)) expect(out).toMatch(/better-auth is not installed/)
    else expect(out).toBe('loaded')
  })

  it('marks every peer dependency optional', () => {
    const meta = (
      pkg as unknown as { peerDependenciesMeta: Record<string, { optional?: boolean }> }
    ).peerDependenciesMeta
    for (const name of Object.keys(pkg.peerDependencies)) {
      expect(meta[name]?.optional, name).toBe(true)
    }
  })

  it('serves the stylesheet by its package specifier', () => {
    const out = execFileSync(
      'node',
      [
        '--input-type=module',
        '-e',
        `console.log(import.meta.resolve(${JSON.stringify(`${pkg.name}/admin.css`)}))`,
      ],
      { cwd: pkgDir, encoding: 'utf8' },
    )
    expect(out.trim()).toMatch(/\/dist\/admin\.css$/)
  })

  it('does not leak the private workspace packages as imports', () => {
    for (const file of readdirSync(join(pkgDir, 'dist')).filter((f) => f.endsWith('.js'))) {
      const code = readFileSync(join(pkgDir, 'dist', file), 'utf8')
      expect(code, file).not.toMatch(/from ["']@admin-kit\//)
    }
  })
})

const builtJs = () =>
  readdirSync(join(pkgDir, 'dist'))
    .filter((f) => f.endsWith('.js'))
    .map((file) => ({ file, code: readFileSync(join(pkgDir, 'dist', file), 'utf8') }))

describe('precompiled stylesheet', () => {
  const css = readFileSync(join(pkgDir, 'dist', 'admin.css'), 'utf8')

  it('self-hosts its fonts: every url() is a relative file that ships, and none is remote', () => {
    const urls = [...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]!.replace(/["']/g, ''))
    expect(urls.length).toBeGreaterThanOrEqual(4)
    for (const url of urls) {
      expect(url, 'remote font').not.toMatch(/^(https?:)?\/\//)
      expect(existsSync(join(pkgDir, 'dist', url)), `${url} is missing from dist`).toBe(true)
    }
    expect(css).toContain('AdminKit Geist')
    expect(css).not.toMatch(/font-family:\s*["']?Geist\b/)
  })

  it('bundles the icon set instead of asking the host to install it', () => {
    for (const file of readdirSync(join(pkgDir, 'dist')).filter((f) => f.endsWith('.js'))) {
      expect(readFileSync(join(pkgDir, 'dist', file), 'utf8'), file).not.toContain('"lucide-react"')
    }
  })

  // Every rule must belong to the kit: a class with the kit's prefix, or the
  // `:root` that holds the design tokens. A bare `button {}` or `* {}` would
  // restyle the host app, which is exactly what the panel promises not to do.
  it('only styles classes with the kit prefix, never the host page', () => {
    const foreign: string[] = []
    transform({
      filename: 'admin.css',
      code: Buffer.from(css),
      visitor: {
        Rule: {
          style(rule) {
            for (const selector of rule.value.selectors) {
              const owned = selector.some(
                (part) => part.type === 'class' && part.name.startsWith('ak-'),
              )
              const root = selector.every(
                (part) => part.type === 'pseudo-class' && part.kind === 'root',
              )
              if (!owned && !root) foreign.push(JSON.stringify(selector))
            }
          },
        },
      },
    })
    expect(foreign).toEqual([])
  })

  it('carries the tokens, a dark scheme and the focus states', () => {
    expect(css.length).toBeGreaterThan(5_000)
    expect(css).toContain('prefers-color-scheme:dark')
    expect(css).toContain(':focus-visible')
    expect(css).not.toContain('@import')
  })

  it('leaves no StyleX call in the JS, so a consumer needs no StyleX setup', () => {
    for (const { file, code } of builtJs()) {
      expect(code, file).not.toMatch(/stylex\.(create|defineVars|createTheme|keyframes)\(/)
    }
  })

  it('declares every package the built JS imports', () => {
    const declared = new Set([
      ...Object.keys(pkg.dependencies),
      ...Object.keys(pkg.peerDependencies),
    ])
    const used = new Set<string>()
    for (const { code } of builtJs()) {
      // The lexer reports real imports only. A regex would also match the
      // `from '...'` text inside the CLI's route templates, which are strings.
      for (const { fileName: specifier } of ts.preProcessFile(code, true, true).importedFiles) {
        if (specifier.startsWith('.') || specifier.startsWith('node:')) continue
        const name = specifier.startsWith('@')
          ? specifier.split('/').slice(0, 2).join('/')
          : specifier.split('/')[0]!
        used.add(name)
      }
    }
    expect([...used].filter((name) => !declared.has(name))).toEqual([])
  })
})

describe('npm pack', () => {
  // Spawns npm, which takes seconds when the whole suite runs in parallel.
  it('contains dist plus the mandatory package metadata, nothing else', { timeout: 30_000 }, () => {
    const raw = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: pkgDir,
      encoding: 'utf8',
    })
    const [report] = JSON.parse(raw) as [{ files: { path: string }[] }]
    const allowed = new Set(['package.json', 'README.md', 'LICENSE'])
    const stray = report.files
      .map((f) => f.path)
      .filter((p) => !p.startsWith('dist/') && !allowed.has(p))
    expect(stray).toEqual([])
    expect(report.files.some((f) => f.path.startsWith('dist/'))).toBe(true)
  })
})

// Every text file in the repository, minus generated and vendored trees.
const skippedDirs = new Set(['node_modules', '.git', '.worktrees', 'dist', '.turbo', 'coverage'])
function repositoryFiles(rel = ''): string[] {
  return readdirSync(join(repoRoot, rel), { withFileTypes: true }).flatMap((entry) => {
    const path = join(rel, entry.name)
    if (entry.isDirectory()) return skippedDirs.has(entry.name) ? [] : repositoryFiles(path)
    return [path]
  })
}

describe('public distribution', () => {
  it('publishes to public npm with provenance', () => {
    expect(pkg.publishConfig.access).toBe('public')
    expect(pkg.publishConfig.provenance).toBe(true)
  })

  it('references GitHub Packages nowhere in the repository', () => {
    // A regex, so this file does not contain the literal host it forbids.
    const githubPackages = /npm\.pkg\.github\.com/
    const hits = repositoryFiles().filter((file) =>
      githubPackages.test(readFileSync(join(repoRoot, file), 'utf8')),
    )
    expect(hits).toEqual([])
  })
})

describe('workspace packages', () => {
  it('keeps every workspace package except the published one private', () => {
    for (const parent of ['packages', 'apps']) {
      for (const name of readdirSync(join(repoRoot, parent))) {
        const file = join(repoRoot, parent, name, 'package.json')
        if (!existsSync(file)) continue
        const json = JSON.parse(readFileSync(file, 'utf8')) as { name: string; private?: boolean }
        if (json.name === pkg.name) continue
        expect(json.private, json.name).toBe(true)
      }
    }
  })
})

describe('declaration build', () => {
  // rolldown-plugin-dts (tsdown `dts.eager`) opens a fresh TypeScript program,
  // and keeps it, for every module that is not a root of this tsconfig. With
  // the six bundled packages missing from `include`, one build opened 16
  // programs and needed 8 GB. A brace glob (`../{a,b}/src/**/*`) matches
  // nothing: TypeScript does not expand braces. This checks what the compiler
  // actually sees, not the text of the config.
  it('types every bundled workspace source in the one program', () => {
    const tsconfigPath = join(pkgDir, 'tsconfig.json')
    const { config, error } = ts.readConfigFile(tsconfigPath, ts.sys.readFile)
    expect(error).toBeUndefined()
    const parsed = ts.parseJsonConfigFileContent(config, ts.sys, pkgDir)
    const roots = new Set(parsed.fileNames.map((file) => resolve(file)))

    const bundled = Object.keys(pkg.devDependencies).filter((name) =>
      name.startsWith('@admin-kit/'),
    )
    expect(bundled.length).toBeGreaterThan(0)
    for (const name of bundled) {
      const srcDir = join(repoRoot, 'packages', name.slice('@admin-kit/'.length), 'src')
      const sources = readdirSync(srcDir, { recursive: true, encoding: 'utf8' })
        .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
        .map((file) => resolve(srcDir, file))
      expect(sources.length, `${name} has no sources`).toBeGreaterThan(0)
      for (const source of sources) {
        expect(roots.has(source), `${source} is not a root of ${tsconfigPath}`).toBe(true)
      }
    }
  })
})
