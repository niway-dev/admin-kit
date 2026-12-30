// The files `admin-kit up` needs, built after the main bundle into `dist/up/`.
// Neither config cleans: `clean` here would delete the main build.

import { copyFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'tsdown'
import { licensesPlugin } from './build/licenses.ts'
import { stylexPlugin } from './build/stylex-plugin.ts'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')
// One plugin for both builds, so one file lists what `dist/up` redistributes.
const licenses = licensesPlugin(
  join(here, 'dist', 'up', 'THIRD_PARTY_LICENSES.txt'),
  join(root, 'LICENSE'),
)

export default defineConfig([
  {
    // The server the CLI imports. It runs on Bun, and carries what a user of
    // `bunx niway-admin-kit up` has not installed: Hono and Drizzle.
    entry: { server: '../cli/src/up/server.ts' },
    format: 'esm',
    platform: 'node',
    target: 'node20',
    outDir: 'dist/up',
    fixedExtension: false,
    clean: false,
    dts: false,
    sourcemap: false,
    minify: true,
    deps: {
      alwaysBundle: [/^@admin-kit\//, /^hono(\/|$)/, /^drizzle-orm(\/|$)/],
      neverBundle: ['bun:sqlite'],
      onlyBundle: false,
    },
    plugins: [licenses],
  },
  {
    // The panel, a static browser file: React and everything else is inside.
    entry: { panel: 'up/panel-entry.tsx' },
    format: 'esm',
    platform: 'browser',
    target: ['chrome111', 'safari16.4', 'firefox113'],
    outDir: 'dist/up/panel',
    clean: false,
    dts: false,
    sourcemap: false,
    minify: true,
    define: { 'process.env.NODE_ENV': '"production"' },
    deps: { alwaysBundle: [/./], onlyBundle: false },
    // Class names must match `dist/admin.css`, which the server serves as it is:
    // same plugin, same root, and no second stylesheet.
    plugins: [stylexPlugin({ rootDir: root, emitCss: false }), licenses],
    hooks: {
      'build:done': () => {
        copyFileSync(
          join(here, 'up', 'index.html'),
          join(here, 'dist', 'up', 'panel', 'index.html'),
        )
      },
    },
  },
])
