import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { configDefaults, defineConfig } from 'vitest/config'
import { stylexPlugin } from './packages/admin-kit/build/stylex-plugin.ts'

export default defineConfig({
  test: {
    projects: [
      {
        // The components import StyleX; without the compile step `stylex.create`
        // throws at runtime. Tests use the same plugin and root as the build.
        plugins: [
          stylexPlugin({
            rootDir: dirname(fileURLToPath(import.meta.url)),
            emitCss: false,
          }) as never,
        ],
        test: {
          name: 'workspace',
          include: ['{packages,apps}/*/src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
          exclude: [...configDefaults.exclude, 'packages/convex/**'],
          environment: 'node',
          // Workers are reused across test files, so module-level state (Better Auth's
          // rate limiter, for one) outlives a file: tests must not depend on a fresh one.
          isolate: false,
        },
      },
      {
        test: {
          name: 'convex',
          include: ['packages/convex/src/**/*.test.ts'],
          // The Convex runtime is a V8 isolate, not Node.
          environment: 'edge-runtime',
          server: { deps: { inline: ['convex-test'] } },
        },
      },
    ],
  },
})
