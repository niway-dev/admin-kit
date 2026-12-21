/**
 * Pins the peer dependencies of @niway/admin-kit to the LOWEST version each
 * declared range allows, by rewriting the root `workspaces.catalog`.
 *
 *   bun scripts/lowest-peers.ts          # rewrite package.json in place
 *   bun scripts/lowest-peers.ts --print  # only print the resolved versions
 *
 * The peers are `catalog:` references, so the range lives in the root catalog.
 * Only simple `^x.y.z`, `~x.y.z`, `>=x.y.z` (optionally with a `<` upper bound)
 * and exact ranges are understood;
 * anything else throws instead of guessing. Used by lowest-peers.yml, which
 * then runs `bun install` (not frozen) so the whole workspace resolves them.
 * The rewrite is never committed.
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** The lowest version a simple range admits. */
export function lowestOf(range: string): string {
  const match =
    /^(?:\^|~|>=)?(\d+\.\d+\.\d+)$/.exec(range.trim()) ??
    /^>=(\d+\.\d+\.\d+) <\d+(?:\.\d+){0,2}$/.exec(range.trim())
  if (!match?.[1])
    throw new Error(
      `Unsupported range "${range}": only ^, ~, >= (with an optional < bound) and exact.`,
    )
  return match[1]
}

/** Peer name -> lowest version, resolving `catalog:` through the catalog. */
export function lowestPeers(
  peers: Record<string, string>,
  catalog: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, spec] of Object.entries(peers)) {
    const range = spec === 'catalog:' ? catalog[name] : spec
    if (range === undefined) throw new Error(`Peer "${name}" is not in the catalog.`)
    out[name] = lowestOf(range)
  }
  return out
}

function main() {
  const rootFile = join(root, 'package.json')
  const rootPkg = JSON.parse(readFileSync(rootFile, 'utf8'))
  const kit = JSON.parse(readFileSync(join(root, 'packages/admin-kit/package.json'), 'utf8'))
  const lowest = lowestPeers(kit.peerDependencies ?? {}, rootPkg.workspaces.catalog)
  for (const [name, version] of Object.entries(lowest)) console.log(`${name}@${version}`)
  if (process.argv.includes('--print')) return
  Object.assign(rootPkg.workspaces.catalog, lowest)
  // The catalog only moves the workspace's own `react` and `react-dom`. A test
  // library that peers on `react-dom` would still pull the newest pair and load
  // a second copy of React ("Cannot read properties of null (reading 'useState')"),
  // so every copy is forced to the lowest version.
  rootPkg.overrides = { ...rootPkg.overrides, ...lowest }
  writeFileSync(rootFile, `${JSON.stringify(rootPkg, null, 2)}\n`)
}

if (import.meta.main) main()
