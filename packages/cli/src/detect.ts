import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, parse, relative, sep } from 'node:path'
import { isSafeRelativePath } from './paths'
import type { ConvexProject, Detection, Framework, Orm } from './types'

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  '.git',
  '.next',
  '.output',
  '.turbo',
  '.vinxi',
  '.nitro',
  'coverage',
])
const CODE_FILE = /\.(ts|tsx|js|jsx|mjs|mts)$/
const MAX_DEPTH = 6

export function readPackageJson(root: string): Record<string, unknown> | null {
  try {
    return JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}

/** Every dependency name the app declares, whatever the section. */
export function dependencyNames(pkg: Record<string, unknown>): Set<string> {
  const names = new Set<string>()
  for (const section of ['dependencies', 'devDependencies', 'peerDependencies']) {
    const deps = pkg[section]
    if (deps && typeof deps === 'object') for (const name of Object.keys(deps)) names.add(name)
  }
  return names
}

export function detectFramework(deps: Set<string>): Framework {
  // TanStack Start and Next.js are full-stack frameworks that may also carry
  // Hono for their API, so they win over it.
  if (deps.has('@tanstack/react-start')) return 'tanstack-start'
  if (deps.has('next')) return 'next'
  if (deps.has('hono')) return 'hono'
  return 'unknown'
}

export function detectOrm(deps: Set<string>): Orm {
  if (deps.has('drizzle-orm')) return 'drizzle'
  if (deps.has('prisma') || deps.has('@prisma/client')) return 'prisma'
  if (deps.has('kysely')) return 'kysely'
  return 'unknown'
}

const firstExisting = (root: string, files: string[]) =>
  files.find((file) => existsSync(join(root, file))) ?? null

/** The Convex functions directory: `functions` of `convex.json` when it is a safe path. */
function convexDir(root: string): string {
  try {
    const { functions } = JSON.parse(readFileSync(join(root, 'convex.json'), 'utf8')) as {
      functions?: unknown
    }
    if (isSafeRelativePath(functions)) return functions.replace(/^(\.\/)+|\/+$/g, '') || 'convex'
  } catch {
    // No `convex.json`, or not JSON: the default directory.
  }
  return 'convex'
}

export const convexConfigCandidates = (dir: string) => [
  `${dir}/convex.config.ts`,
  `${dir}/convex.config.js`,
]

/** The app's Convex project, or null when it does not use Convex. */
export function detectConvex(root: string, deps: Set<string>): ConvexProject | null {
  const dir = convexDir(root)
  const configFile = firstExisting(root, convexConfigCandidates(dir))
  if (!deps.has('convex') && configFile === null) return null
  return { dir, configFile, httpFile: firstExisting(root, [`${dir}/http.ts`, `${dir}/http.js`]) }
}

function* walk(root: string, dir = root, depth = 0): Generator<string> {
  if (depth > MAX_DEPTH) return
  let entries: string[]
  try {
    entries = readdirSync(dir).toSorted()
  } catch {
    return
  }
  for (const name of entries) {
    if (SKIP_DIRS.has(name)) continue
    const full = join(dir, name)
    let stat
    try {
      stat = statSync(full)
    } catch {
      continue
    }
    if (stat.isDirectory()) yield* walk(root, full, depth + 1)
    else if (CODE_FILE.test(name)) yield relative(root, full).split(sep).join('/')
  }
}

/**
 * The first source file that calls `marker(` outside tests. Shallow paths win
 * over deep ones, so `src/auth.ts` beats `packages/legacy/auth.ts`.
 */
export function findFileCalling(root: string, marker: string): string | null {
  const call = new RegExp(`\\b${marker}\\s*\\(`)
  const hits: string[] = []
  for (const file of walk(root)) {
    if (/\.(test|spec)\.[a-z]+$/.test(file) || file.endsWith('.d.ts')) continue
    try {
      if (call.test(readFileSync(join(root, file), 'utf8'))) hits.push(file)
    } catch {
      // An unreadable file cannot be the one we want.
    }
  }
  hits.sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))
  return hits[0] ?? null
}

export function detectSrcDir(root: string, framework: Framework): string {
  if (framework === 'next') {
    if (existsSync(join(root, 'src', 'app'))) return 'src'
    return ''
  }
  return existsSync(join(root, 'src')) ? 'src' : existsSync(join(root, 'app')) ? 'app' : ''
}

export function detect(root: string): Detection | null {
  const pkg = readPackageJson(root)
  if (!pkg) return null
  const deps = dependencyNames(pkg)
  const framework = detectFramework(deps)
  const orm = detectOrm(deps)
  const authFile = findFileCalling(root, 'betterAuth')
  const convex = detectConvex(root, deps)
  // Better Auth on a SQL database outside the Convex functions: the app uses
  // Convex for something else, and the kit belongs with its Better Auth.
  const sqlBetterAuth =
    orm !== 'unknown' && authFile !== null && !authFile.startsWith(`${convex?.dir}/`)
  return {
    framework,
    orm,
    authFile,
    authClientFile: findFileCalling(root, 'createAuthClient'),
    srcDir: detectSrcDir(root, framework),
    ...(convex && !sqlBetterAuth ? { convex } : {}),
  }
}

/** The `version` of `name` installed in node_modules, looking from `root` up to the filesystem root. */
export function installedVersion(root: string, name: string): string | null {
  let dir = root
  for (;;) {
    try {
      const manifest = JSON.parse(
        readFileSync(join(dir, 'node_modules', name, 'package.json'), 'utf8'),
      ) as { version?: unknown }
      return typeof manifest.version === 'string' ? manifest.version : null
    } catch {
      // Not here (or not readable JSON): keep looking upwards.
    }
    if (dir === parse(dir).root) return null
    dir = dirname(dir)
  }
}
