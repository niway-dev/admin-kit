/**
 * Installs niway-admin-kit into examples/tanstack-start the way an outside
 * developer gets it: as a packed tarball, never from the workspace sources.
 *
 *   bun run example:install
 *
 * 1. builds the kit (the build bundles the private workspace packages in);
 * 2. packs it with `bun pm pack`, which also resolves the `catalog:` ranges in
 *    the peer dependencies to real versions;
 * 3. copies the tarball to examples/tanstack-start/vendor/niway-admin-kit.tgz
 *    (gitignored; the example's package.json points at it);
 * 4. reinstalls the example: the old kit copy and the example's
 *    lockfile are removed first, because the tarball hash changes on every pack.
 *
 * The example installs the tarball, not npm, so it runs this checkout's code.
 */
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const kit = join(root, 'packages', 'admin-kit')
const example = join(root, 'examples', 'tanstack-start')

function run(command: string, args: string[], cwd: string) {
  console.info(`\n$ ${command} ${args.join(' ')}   (in ${cwd.replace(root, '.')})`)
  const result = spawnSync(command, args, { cwd, stdio: 'inherit' })
  if (result.status !== 0) {
    console.error(`${command} ${args.join(' ')} failed`)
    process.exit(result.status ?? 1)
  }
}

run('bun', ['run', 'build'], kit)

const out = mkdtempSync(join(tmpdir(), 'admin-kit-pack-'))
run('bun', ['pm', 'pack', '--destination', out], kit)
const tarball = readdirSync(out).find((file) => file.endsWith('.tgz'))
if (!tarball) {
  console.error(`bun pm pack wrote no .tgz to ${out}`)
  process.exit(1)
}

mkdirSync(join(example, 'vendor'), { recursive: true })
copyFileSync(join(out, tarball), join(example, 'vendor', 'niway-admin-kit.tgz'))
rmSync(out, { recursive: true, force: true })

rmSync(join(example, 'node_modules', 'niway-admin-kit'), { recursive: true, force: true })
rmSync(join(example, 'bun.lock'), { force: true })
run('bun', ['install'], example)

console.info(
  '\nInstalled niway-admin-kit from the tarball. Next: cd examples/tanstack-start && bun run dev',
)
