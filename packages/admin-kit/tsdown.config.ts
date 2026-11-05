import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'tsdown'
import { stylexPlugin } from './build/stylex-plugin.ts'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/waitlist.ts',
    'src/early-access.ts',
    'src/features.ts',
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
  // StyleX is compiled here, once. The JS keeps hashed class names and the
  // matching rules are written to `dist/admin.css`, so a consumer imports a
  // plain stylesheet and needs no StyleX, Babel or PostCSS setup of its own.
  plugins: [stylexPlugin({ rootDir: root })],
  hooks: {
    'build:done': () => {
      mkdirSync(join(here, 'dist'), { recursive: true })
      // AGPL requires the licence text in every copy of the software.
      copyFileSync(join(root, 'LICENSE'), join(here, 'LICENSE'))
    },
  },
})
