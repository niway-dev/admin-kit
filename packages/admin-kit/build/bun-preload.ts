// Preloaded by `bun test` (see bunfig.toml). It compiles StyleX modules and
// keeps the result on disk, so that `--parallel` workers and later runs do not
// compile the same source again.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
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

// What changes the output besides the module: the compiler and its options.
const compiler = [
  createRequire(import.meta.url)('@stylexjs/babel-plugin/package.json').version as string,
  readFileSync(join(import.meta.dirname, 'stylex-plugin.ts'), 'utf8'),
]

async function compile(source: string, path: string, cached: string): Promise<string> {
  const result = await compileStylex(source, path, rootDir)
  if (!result?.code) throw new Error(`StyleX compiled nothing for ${path}`)
  mkdirSync(cacheDir, { recursive: true })
  // Renamed into place, so another worker never reads half a file.
  const partial = `${cached}.${process.pid}`
  writeFileSync(partial, result.code)
  renameSync(partial, cached)
  return result.code
}

const escapedRoot = rootDir.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')

Bun.plugin({
  name: 'admin-kit:stylex',
  setup(build) {
    // Workspace sources only: `node_modules` and `dist` load untouched.
    const filter = new RegExp(`^${escapedRoot}/(packages|apps)/[^/]+/src/.*\\.[cm]?[jt]sx?$`)
    build.onLoad({ filter }, ({ path }) => {
      const source = readFileSync(path, 'utf8')
      const loader = extname(path).slice(1).replace(/^[cm]/, '') as Loaded['loader']
      if (!usesStylex(source)) return { contents: source, loader }

      const key = createHash('sha1')
        .update(JSON.stringify([...compiler, relative(rootDir, path), source]))
        .digest('hex')
      const cached = join(cacheDir, `${key}.${loader}`)
      if (existsSync(cached)) return { contents: readFileSync(cached, 'utf8'), loader }
      return compile(source, path, cached).then((contents) => ({ contents, loader }))
    })
  },
})
