// Preloaded by `bun test` (see bunfig.toml). It compiles StyleX modules and
// keeps the result on disk, so that `--parallel` workers and later runs do not
// compile the same source again.

import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { extname, join, relative, resolve } from 'node:path'
import { compileStylex, usesStylex } from './stylex-plugin.ts'

type Loaded = { contents: string; loader: 'js' | 'jsx' | 'ts' | 'tsx' }

// Only what is used here: `@types/bun` would add Bun's globals to a package
// that targets Node.
declare const Bun: {
  plugin(plugin: {
    name: string
    setup(build: {
      onLoad(
        options: { filter: RegExp },
        load: (args: { path: string }) => Loaded | Promise<Loaded>,
      ): void
    }): void
  }): void
}

// The root `vitest.config.ts` passes: StyleX hashes names from paths under it.
const rootDir = resolve(import.meta.dirname, '../../..')
const cacheDir = join(rootDir, 'node_modules/.cache/admin-kit-stylex')
const req = createRequire(import.meta.url)

const STYLEX_DEFS = /\.stylex\.[cm]?[jt]sx?$/

/**
 * StyleX reads imported `*.stylex.*` modules from disk at compile time (e.g.
 * `defineConsts` in `tokens.stylex.ts` is inlined into importers), so their
 * contents must be part of every consumer's cache key.
 */
function stylexDefinitionsFingerprint(): string[] {
  const found: string[] = []
  const walk = (dir: string) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) {
        continue
      }
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (STYLEX_DEFS.test(entry.name)) found.push(full)
    }
  }
  walk(join(rootDir, 'packages'))
  walk(join(rootDir, 'apps'))
  found.sort()
  return found.flatMap((file) => [
    relative(rootDir, file).replaceAll('\\', '/'),
    readFileSync(file, 'utf8'),
  ])
}

// What changes the output besides the module: compiler packages, options, and
// every `*.stylex.*` definition file that Babel may read and inline.
const compiler = [
  req('@stylexjs/babel-plugin/package.json').version as string,
  req('@babel/core/package.json').version as string,
  req('@babel/plugin-syntax-jsx/package.json').version as string,
  req('@babel/plugin-syntax-typescript/package.json').version as string,
  readFileSync(join(import.meta.dirname, 'stylex-plugin.ts'), 'utf8'),
  ...stylexDefinitionsFingerprint(),
]

async function compile(source: string, path: string, cached: string): Promise<string> {
  const result = await compileStylex(source, path, rootDir)
  if (!result?.code) throw new Error(`StyleX compiled nothing for ${path}`)
  const partial = `${cached}.${process.pid}.${randomBytes(6).toString('hex')}`
  try {
    mkdirSync(cacheDir, { recursive: true })
    // Renamed into place, so another worker never reads half a file.
    writeFileSync(partial, result.code)
    renameSync(partial, cached)
  } catch {
    // A concurrent writer (or Windows rename lock) must not fail test loading.
    rmSync(partial, { force: true })
  }
  return result.code
}

const escapedRoot = rootDir.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')

Bun.plugin({
  name: 'admin-kit:stylex',
  setup(build) {
    // Workspace sources only: `node_modules` and `dist` load untouched.
    const filter = new RegExp(
      `^${escapedRoot}[\\\\/](packages|apps)[\\\\/][^\\\\/]+[\\\\/]src[\\\\/].*\\.[cm]?[jt]sx?$`,
    )
    build.onLoad({ filter }, ({ path }) => {
      const source = readFileSync(path, 'utf8')
      const loader = extname(path).slice(1).replace(/^[cm]/, '') as Loaded['loader']
      if (!usesStylex(source)) return { contents: source, loader }

      const relPath = relative(rootDir, path).replaceAll('\\', '/')
      const key = createHash('sha1')
        .update(JSON.stringify([...compiler, relPath, source]))
        .digest('hex')
      const cached = join(cacheDir, `${key}.${loader}`)
      try {
        return { contents: readFileSync(cached, 'utf8'), loader }
      } catch {
        // Cache miss or concurrent eviction; compile fresh.
      }
      return compile(source, path, cached).then((contents) => ({ contents, loader }))
    })
  },
})
