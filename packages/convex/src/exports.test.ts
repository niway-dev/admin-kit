// @vitest-environment node

import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// These tests check the *built* package, the thing consumers install. They run
// after `bun run build` in `bun run verify`; on a fresh checkout, build first.
const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')) as {
  exports: Record<string, string | Record<string, string>>
}

const built = readdirSync(join(pkgDir, 'dist'), { recursive: true, encoding: 'utf8' }).filter(
  (file) => file.endsWith('.js') || file.endsWith('.d.ts'),
)

describe('published Convex component', () => {
  it('builds every export target', () => {
    const targets = Object.values(pkg.exports).flatMap((value) =>
      typeof value === 'string' ? [value] : Object.values(value),
    )
    expect(targets.filter((target) => !existsSync(join(pkgDir, target)))).toEqual([])
  })

  it('imports nothing from the private workspace packages', () => {
    expect(built.length).toBeGreaterThan(0)
    const leaking = built.filter((file) =>
      readFileSync(join(pkgDir, 'dist', file), 'utf8').includes('@admin-kit/'),
    )
    expect(leaking).toEqual([])
  })

  it('packs the build, the manifest, the license and the README only', () => {
    const output = execFileSync('npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: pkgDir,
      encoding: 'utf8',
    })
    const [report] = JSON.parse(output) as { files: { path: string }[] }[]
    const files = report!.files.map((file) => file.path)
    expect(files.filter((file) => !file.startsWith('dist/')).toSorted()).toEqual([
      'LICENSE',
      'README.md',
      'package.json',
    ])
    // The component's own `_generated` files are what an app's codegen reads.
    expect(files).toEqual(
      expect.arrayContaining([
        'dist/client/index.js',
        'dist/component/convex.config.js',
        'dist/component/_generated/component.d.ts',
        'dist/test.js',
      ]),
    )
    expect(files.filter((file) => file.includes('.test.'))).toEqual([])
  }, 30_000)
})
