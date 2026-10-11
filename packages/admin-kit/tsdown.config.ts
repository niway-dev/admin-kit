import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'tsdown'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/waitlist.ts',
    'src/early-access.ts',
    'src/client.ts',
    'src/react.ts',
    'src/admin.ts',
    'src/cli.ts',
  ],
  format: 'esm',
  platform: 'neutral',
  target: 'node20',
  outDir: 'dist',
  clean: true,
  dts: { eager: true },
  // The private workspace packages are folded into the bundle: what gets
  // published is ONE package, not seven. Real dependencies (better-auth,
  // react) stay external as peers and are installed by the consumer.
  noExternal: [/^@admin-kit\//],
  hooks: {
    'build:done': () => {
      mkdirSync(join(here, 'dist'), { recursive: true })
      // The panel stylesheet is a plain file; it ships next to the JS so that
      // `@niway/admin-kit/admin.css` resolves without any bundler setup.
      copyFileSync(
        join(root, 'packages', 'admin', 'src', 'admin.css'),
        join(here, 'dist', 'admin.css'),
      )
      // AGPL requires the licence text in every copy of the software.
      copyFileSync(join(root, 'LICENSE'), join(here, 'LICENSE'))
    },
  },
})
