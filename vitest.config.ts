import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { stylexPlugin } from './packages/admin-kit/build/stylex-plugin.ts'

export default defineConfig({
  // The components import StyleX; without the compile step `stylex.create`
  // throws at runtime. Tests use the same plugin and root as the build.
  plugins: [
    stylexPlugin({ rootDir: dirname(fileURLToPath(import.meta.url)), emitCss: false }) as never,
  ],
  test: {
    include: ['{packages,apps}/*/src/**/*.test.{ts,tsx}', 'scripts/**/*.test.ts'],
    environment: 'node',
  },
})
