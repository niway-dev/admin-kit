import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, sep } from 'node:path'
import type { Addon } from './addons'
import type { KitConfig } from './types'

// `doctor` reads the host's own schema and migration files; it never opens the
// database. A table is "missing" when no schema file declares it, a column is
// missing when the declaration lacks it, and the migration is missing when no
// SQL file creates the table.

const snake = (name: string) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)

/** Every name the model's table can go by: the model key, its snake_case form, a configured rename. */
export function tableNameCandidates(addon: Addon, config: KitConfig): string[] {
  const renamed = config.tableNames?.[addon.model]
  return [...new Set([addon.model, snake(addon.model), ...(renamed ? [renamed] : [])])]
}

function filesUnder(root: string, dir: string, extension: RegExp, depth = 3): string[] {
  const out: string[] = []
  let entries: string[]
  try {
    entries = readdirSync(join(root, dir)).toSorted()
  } catch {
    return out
  }
  for (const name of entries) {
    const path = join(dir, name)
    const stat = statSync(join(root, path))
    if (stat.isDirectory()) {
      if (depth > 0 && name !== 'node_modules')
        out.push(...filesUnder(root, path, extension, depth - 1))
    } else if (extension.test(name)) out.push(path.split(sep).join('/'))
  }
  return out
}

function readDrizzleConfig(root: string): string {
  for (const name of [
    'drizzle.config.ts',
    'drizzle.config.mts',
    'drizzle.config.js',
    'drizzle.config.mjs',
  ]) {
    try {
      return readFileSync(join(root, name), 'utf8')
    } catch {
      continue
    }
  }
  return ''
}

/** The schema files a Drizzle project declares, plus `auth-schema.ts` beside them. */
export function drizzleSchemaFiles(root: string): string[] {
  const config = readDrizzleConfig(root)
  const declared = /schema\s*:\s*(\[[^\]]*\]|['"`][^'"`]+['"`])/.exec(config)?.[1]
  const entries = declared
    ? [...declared.matchAll(/['"`]([^'"`]+)['"`]/g)].map((m) => m[1]!)
    : ['src/db/schema.ts', 'src/db/schema', 'db/schema.ts', 'db/schema']
  const files = new Set<string>()
  const dirs = new Set<string>()
  for (const raw of entries) {
    const entry = raw.replace(/^\.\//, '')
    const base = entry.includes('*') ? entry.slice(0, entry.indexOf('*')).replace(/\/$/, '') : entry
    if (!existsSync(join(root, base))) continue
    if (statSync(join(root, base)).isDirectory()) {
      dirs.add(base)
      for (const file of filesUnder(root, base, /\.(ts|js|mjs)$/)) files.add(file)
    } else {
      files.add(base)
      dirs.add(dirname(base))
    }
  }
  for (const dir of dirs) {
    const authSchema = join(dir, 'auth-schema.ts').split(sep).join('/')
    if (existsSync(join(root, authSchema))) files.add(authSchema)
  }
  return [...files]
}

/** The directory `add` writes the generated Drizzle schema to. */
export function drizzleSchemaDir(root: string, srcDir: string): string {
  const files = drizzleSchemaFiles(root)
  const first = files.find((file) => !file.endsWith('auth-schema.ts')) ?? files[0]
  if (first) return dirname(first)
  return join(srcDir, 'db').split(sep).join('/')
}

/** True when a Drizzle schema file already declares the Better Auth `user` table. */
export function hostDeclaresAuthTables(root: string): boolean {
  return drizzleSchemaFiles(root).some((file) =>
    /\b\w+Table\(\s*['"`]user['"`]/.test(readFileSync(join(root, file), 'utf8')),
  )
}

export function drizzleMigrationsDir(root: string): string {
  return (
    /\bout\s*:\s*['"`]([^'"`]+)['"`]/.exec(readDrizzleConfig(root))?.[1]?.replace(/^\.\//, '') ??
    'drizzle'
  )
}

function matchingBrace(text: string, open: number): number {
  let depth = 0
  for (let i = open; i < text.length; i++) {
    if (text[i] === '{') depth++
    else if (text[i] === '}' && --depth === 0) return i
  }
  return text.length
}

export type TableCheck =
  | { status: 'unchecked'; reason: string }
  | { status: 'missing-table'; where: string[] }
  | { status: 'missing-columns'; columns: string[]; file: string }
  | { status: 'ok'; file: string }

/** Finds the model's declaration in the host's schema files and checks its columns. */
export function checkSchema(root: string, addon: Addon, config: KitConfig): TableCheck {
  const names = tableNameCandidates(addon, config)
  if (config.orm === 'drizzle') {
    const files = drizzleSchemaFiles(root)
    for (const file of files) {
      const text = readFileSync(join(root, file), 'utf8')
      for (const match of text.matchAll(
        /const\s+(\w+)\s*=\s*\w+\(\s*['"`]([^'"`]+)['"`]\s*,\s*\{/g,
      )) {
        if (!names.includes(match[1]!) && !names.includes(match[2]!)) continue
        const open = match.index! + match[0].length - 1
        const block = text.slice(open, matchingBrace(text, open))
        const columns = addon.columns.filter(
          (column) => !new RegExp(`\\b${column}\\s*:`).test(block),
        )
        return columns.length > 0
          ? { status: 'missing-columns', columns, file }
          : { status: 'ok', file }
      }
    }
    return { status: 'missing-table', where: files }
  }
  if (config.orm === 'prisma') {
    const files = [
      ...(existsSync(join(root, 'prisma/schema.prisma')) ? ['prisma/schema.prisma'] : []),
      ...filesUnder(root, 'prisma/schema', /\.prisma$/, 1),
    ]
    for (const file of files) {
      const text = readFileSync(join(root, file), 'utf8')
      for (const match of text.matchAll(/model\s+(\w+)\s*\{/g)) {
        const open = match.index! + match[0].length - 1
        const block = text.slice(open, matchingBrace(text, open))
        const mapped = /@@map\(\s*"([^"]+)"/.exec(block)?.[1]
        const modelNames = names.map((name) => name.charAt(0).toUpperCase() + name.slice(1))
        if (!modelNames.includes(match[1]!) && !(mapped && names.includes(mapped))) continue
        const columns = addon.columns.filter(
          (column) => !new RegExp(`^\\s*${column}\\s`, 'm').test(block),
        )
        return columns.length > 0
          ? { status: 'missing-columns', columns, file }
          : { status: 'ok', file }
      }
    }
    return { status: 'missing-table', where: files }
  }
  return {
    status: 'unchecked',
    reason: `doctor reads schema files; ${config.orm === 'kysely' ? 'Kysely has none' : 'the ORM is unknown'}`,
  }
}

/** True when a SQL migration creates one of the model's table names. */
export function migrationCreatesTable(
  root: string,
  addon: Addon,
  config: KitConfig,
): boolean | null {
  const dir =
    config.orm === 'drizzle'
      ? drizzleMigrationsDir(root)
      : config.orm === 'prisma'
        ? 'prisma/migrations'
        : null
  if (dir === null) return null
  const names = tableNameCandidates(addon, config)
  const create = /create\s+table\s+(?:if\s+not\s+exists\s+)?[`"']?(?:\w+\.)?[`"']?(\w+)[`"']?/gi
  for (const file of filesUnder(root, dir, /\.sql$/, 4)) {
    const text = readFileSync(join(root, file), 'utf8')
    for (const match of text.matchAll(create)) {
      if (names.includes(match[1]!)) return true
    }
  }
  return false
}
