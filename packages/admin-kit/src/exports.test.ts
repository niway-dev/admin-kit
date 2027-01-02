import { execFile, execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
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

// Better Auth, Hono and Drizzle are optional peers: a host installs only the
// ones it uses. A resolve hook makes the others unresolvable, as they would be
// there, and every subpath must load with just the peers listed here. A new
// subpath has to declare what it needs.
// `module.register` needs Node 20.6 or later to run these tests; the
// published package itself still supports every Node 20.
const OPTIONAL_PEERS = ['better-auth', 'hono', 'drizzle-orm']
const needs: Record<string, string[]> = {
  './waitlist': ['better-auth'],
  './early-access': ['better-auth'],
  './features': ['better-auth'],
  './people': ['better-auth'],
  './people/definition': [],
  './banners': ['better-auth'],
  './banners/definition': [],
  './feedback': ['better-auth'],
  './feedback/definition': [],
  './adapters/better-auth': ['better-auth'],
  './adapters/hono': ['hono'],
  './adapters/drizzle': ['drizzle-orm'],
}
const execFileAsync = promisify(execFile)
const loadWithout = async (specifier: string, blocked: string[]) => {
  const hook = `const blocked = ${JSON.stringify(blocked)}
    export async function resolve(s, c, next) {
      if (blocked.some((name) => s === name || s.startsWith(name + '/'))) {
        throw Object.assign(new Error(s + ' is not installed'), { code: 'ERR_MODULE_NOT_FOUND' })
      }
      return next(s, c)
    }`
  const register = `import { register } from 'node:module'; register(${JSON.stringify(`data:text/javascript,${encodeURIComponent(hook)}`)})`
  const { stdout } = await execFileAsync(
    'node',
    [
      '--import',
      `data:text/javascript,${encodeURIComponent(register)}`,
      '--input-type=module',
      '-e',
      `try { const m = await import(${JSON.stringify(specifier)}); console.log(Object.keys(m).length > 0 ? 'loaded' : 'empty') } catch (e) { console.log(e.message) }`,
    ],
    { cwd: pkgDir },
  )
  return stdout.trim()
}

describe('published package exports', () => {
  it('declares every documented subpath', () => {
    expect(subpaths).toEqual([
      '.',
      './waitlist',
      './waitlist/definition',
      './early-access',
      './early-access/definition',
      './features',
      './features/definition',
      './people',
      './people/definition',
      './banners',
      './banners/definition',
      './feedback',
      './feedback/definition',
      './client',
      './adapters/better-auth',
      './adapters/cloudflare-access',
      './adapters/convex',
      './adapters/drizzle',
      './adapters/hono',
      './adapters/token',
      './providers/captcha',
      './providers/email',
      './react',
      './admin',
      './ui',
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
  // Up to two Node processes per case, so it gets the spawn budget the pack test has.
  it.concurrent.each(codeSubpaths)(
    'imports %s by its package specifier, with only the optional peers it declares',
    { timeout: 30_000 },
    async (subpath) => {
      const specifier = subpath === '.' ? pkg.name : `${pkg.name}${subpath.slice(1)}`
      const own = needs[subpath] ?? []
      expect(
        await loadWithout(
          specifier,
          OPTIONAL_PEERS.filter((name) => !own.includes(name)),
        ),
      ).toBe('loaded')
      // And it really needs what it declares: without it, it does not load.
      for (const name of own) {
        expect(await loadWithout(specifier, [name])).toMatch(/is not installed/)
      }
    },
  )

  it('lets the linter import each optional peer only from its own adapter', () => {
    expect(OPTIONAL_PEERS.toSorted()).toEqual(
      Object.keys(pkg.peerDependencies)
        .filter((name) => !name.startsWith('react'))
        .toSorted(),
    )
    type Override = { files: string[]; rules: Record<string, unknown> }
    const config = JSON.parse(readFileSync(join(repoRoot, '.oxlintrc.json'), 'utf8')) as {
      overrides: Override[]
    }
    const restricted = (override: Override) => {
      const rule = override.rules['no-restricted-imports']
      if (!Array.isArray(rule)) return null
      const { patterns } = rule[1] as { patterns: { regex: string }[] }
      return patterns.map(({ regex }) => /^\^([\w-]+)/.exec(regex)![1]).toSorted()
    }
    const blocks = config.overrides.filter((override) => restricted(override))
    // The source block restricts every peer; each adapter block lifts only its own.
    const owners = ['', ...OPTIONAL_PEERS]
    expect(blocks).toHaveLength(owners.length)
    for (const owner of owners) {
      const stem = owner.replace('-orm', '')
      const block = owner
        ? blocks.find((b) => b.files.some((glob) => glob.includes(`adapters/${stem}`)))
        : blocks.find((b) => b.files.includes('packages/core/src/**'))
      expect(block, owner || 'source block').toBeDefined()
      expect(restricted(block!), owner || 'source block').toEqual(
        OPTIONAL_PEERS.filter((name) => name !== owner).toSorted(),
      )
    }
  })

  it('declares the same drizzle-orm range in core and the published package', () => {
    const core = JSON.parse(readFileSync(join(repoRoot, 'packages/core/package.json'), 'utf8')) as {
      peerDependencies: Record<string, string>
    }
    expect(core.peerDependencies['drizzle-orm']).toBe(pkg.peerDependencies['drizzle-orm'])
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

const builtFiles = (extension: '.js' | '.d.ts') =>
  readdirSync(join(pkgDir, 'dist'))
    .filter((f) => f.endsWith(extension))
    .map((file) => ({ file, code: readFileSync(join(pkgDir, 'dist', file), 'utf8') }))
const builtJs = () => builtFiles('.js')

/** Top-level CSS, and the concatenated bodies of @media rules matching `media`. */
function splitMediaBlocks(css: string, media: RegExp) {
  let top = ''
  let matched = ''
  let index = 0
  while (index < css.length) {
    if (css.startsWith('@media', index)) {
      const open = css.indexOf('{', index)
      const condition = css.slice(index, open)
      let depth = 1
      let end = open + 1
      while (end < css.length && depth > 0) {
        if (css[end] === '{') depth += 1
        else if (css[end] === '}') depth -= 1
        end += 1
      }
      const body = css.slice(open + 1, end - 1)
      if (media.test(condition) || media.test(body)) matched += body
      index = end
      continue
    }
    top += css[index]
    index += 1
  }
  return { top, media: matched }
}

describe('precompiled stylesheet', () => {
  const css = readFileSync(join(pkgDir, 'dist', 'admin.css'), 'utf8')

  it('self-hosts its fonts: every url() is a relative file that ships, and none is remote', () => {
    const urls = [...css.matchAll(/url\(([^)]+)\)/g)].map((m) => m[1]!.replace(/["']/g, ''))
    expect(urls.length).toBeGreaterThanOrEqual(6)
    for (const url of urls) {
      expect(url, 'remote font').not.toMatch(/^(https?:)?\/\//)
      expect(existsSync(join(pkgDir, 'dist', url)), `${url} is missing from dist`).toBe(true)
    }
    expect(css).toContain('AdminKit Newsreader')
    expect(css).toContain('AdminKit Commissioner')
    expect(css).toContain('AdminKit Geist Mono')
    for (const family of ['Geist', 'Newsreader', 'Commissioner'])
      expect(css).not.toMatch(new RegExp(`font-family:\\s*["']?${family}\\b`))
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

  it('keeps the FilterField width at desktop and fills the phone at 560px', async () => {
    const React = await import('react')
    const { renderToStaticMarkup } = await import('react-dom/server')
    const { FilterField } = await import('../dist/ui.js')
    const html = renderToStaticMarkup(React.createElement(FilterField, { width: 280 }, 'x'))
    const classes = /class="([^"]+)"/.exec(html)?.[1]?.split(/\s+/) ?? []
    expect(classes.length).toBeGreaterThan(0)
    const setsWidth = (body: string, cls: string) =>
      [...body.matchAll(new RegExp(`\\.${cls}(?=[.:{]|$)[^{}]*\\{[^{}]*\\}`, 'g'))].some((match) =>
        match[0]
          .slice(match[0].indexOf('{') + 1, -1)
          .split(';')
          .some((declaration) => declaration.startsWith('width:')),
      )
    const { top, media } = splitMediaBlocks(css, /560px/)
    expect(classes.some((cls) => setsWidth(top, cls))).toBe(true)
    expect(classes.some((cls) => setsWidth(media, cls))).toBe(true)
  })

  it('leaves no StyleX call in the JS, so a consumer needs no StyleX setup', () => {
    for (const { file, code } of builtJs()) {
      expect(code, file).not.toMatch(/stylex\.(create|defineVars|createTheme|keyframes)\(/)
    }
  })

  it('declares every package the built JS imports', () => {
    expect(undeclared(builtJs())).toEqual([])
  })

  // A consumer type-checks against these: an import of a package it did not
  // install (lucide-react, a private workspace) breaks its build.
  it('declares every package the built declarations import', () => {
    const declarations = builtFiles('.d.ts')
    expect(declarations.map(({ file }) => file)).toContain('ui.d.ts')
    expect(undeclared(declarations)).toEqual([])
    // tsdown inlines the types of a bundled package instead of importing them,
    // so a leaked Lucide type passes the check above.
    for (const { file, code } of declarations) {
      expect(code, file).not.toMatch(/Lucide(Icon|Props)/)
    }
  })
})

/** The packages `files` import that the published package does not declare. */
function undeclared(files: { code: string }[]): string[] {
  const declared = new Set([...Object.keys(pkg.dependencies), ...Object.keys(pkg.peerDependencies)])
  const used = new Set<string>()
  for (const { code } of files) {
    // The lexer reports real imports only. A regex would also match the
    // `from '...'` text inside the CLI's route templates, which are strings.
    const { importedFiles, typeReferenceDirectives } = ts.preProcessFile(code, true, true)
    for (const { fileName: specifier } of [...importedFiles, ...typeReferenceDirectives]) {
      if (specifier.startsWith('.') || specifier.startsWith('node:')) continue
      const name = specifier.startsWith('@')
        ? specifier.split('/').slice(0, 2).join('/')
        : specifier.split('/')[0]!
      used.add(name)
    }
  }
  return [...used].filter((name) => !declared.has(name))
}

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
    // What `admin-kit up` serves.
    expect(report.files.map((f) => f.path)).toEqual(
      expect.arrayContaining([
        'dist/up/server.js',
        'dist/up/panel/index.html',
        'dist/up/panel/panel.js',
        'dist/up/THIRD_PARTY_LICENSES.txt',
        'dist/admin.css',
      ]),
    )
  })
})

describe('admin-kit up build', () => {
  /** Every specifier `file` and the files it imports name, without following `up`'s server. */
  const importsFrom = (file: string, seen = new Set<string>()): string[] => {
    if (seen.has(file)) return []
    seen.add(file)
    const { importedFiles } = ts.preProcessFile(readFileSync(file, 'utf8'), true, true)
    return importedFiles.flatMap(({ fileName }) =>
      fileName.startsWith('.') && fileName !== './up/server.js'
        ? importsFrom(resolve(dirname(file), fileName), seen)
        : [fileName],
    )
  }

  it('keeps Hono, Drizzle and bun:sqlite out of the CLI until `up` runs', () => {
    const imports = importsFrom(join(pkgDir, 'dist', 'cli.js'))
    expect(imports).toContain('./up/server.js')
    expect(imports.filter((name) => /^(hono|drizzle-orm|bun:)/.test(name))).toEqual([])
  })

  it('gives the server only imports a `bunx` install has', () => {
    const imports = importsFrom(join(pkgDir, 'dist', 'up', 'server.js'))
    const missing = imports.filter(
      (name) => !name.startsWith('node:') && name !== 'bun:sqlite' && !(name in pkg.dependencies),
    )
    expect(missing).toEqual([])
  })

  // `dist/up` redistributes other people's code, so their notices go with it.
  it('ships the licence of every package bundled into `up`', () => {
    const notices = readFileSync(join(pkgDir, 'dist', 'up', 'THIRD_PARTY_LICENSES.txt'), 'utf8')
    for (const name of ['react', 'react-dom', 'hono', 'drizzle-orm', '@base-ui/react']) {
      expect(notices).toMatch(new RegExp(`^${name} \\d+\\.\\d+`, 'm'))
    }
    expect(notices).toContain('Copyright (c) Meta Platforms, Inc.')
    expect(notices).toContain('Copyright (c) Nicolas Gallagher')
    // Ours is in LICENSE; the Apache fallback must not claim drizzle-orm for us.
    expect(notices).not.toContain('Niway')
  })

  // The panel carries React, so its size is the cost of `up` to every installer.
  it('adds less than 1 MB to the unpacked package', () => {
    const up = join(pkgDir, 'dist', 'up')
    const bytes = readdirSync(up, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .reduce((sum, entry) => sum + statSync(join(entry.parentPath, entry.name)).size, 0)
    expect(bytes).toBeGreaterThan(0)
    expect(bytes).toBeLessThan(1_000_000)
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
  const manifests = ['packages', 'apps'].flatMap((parent) =>
    readdirSync(join(repoRoot, parent))
      .map((name) => join(repoRoot, parent, name, 'package.json'))
      .filter((file) => existsSync(file))
      .map(
        (file) =>
          JSON.parse(readFileSync(file, 'utf8')) as {
            name: string
            private?: boolean
            publishConfig?: Record<string, unknown>
          },
      ),
  )
  const published = manifests.filter((manifest) => manifest.private !== true)

  it('keeps every workspace package except the two published ones private', () => {
    expect(published.map((manifest) => manifest.name).toSorted()).toEqual([
      'niway-admin-kit',
      'niway-admin-kit-convex',
    ])
  })

  it('publishes both to public npm with provenance', () => {
    for (const manifest of published) {
      expect(manifest.publishConfig, manifest.name).toEqual({ access: 'public', provenance: true })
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
