import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'tsdown'
import { buildFontAssets } from './build/fonts.ts'
import { stylexPlugin } from './build/stylex-plugin.ts'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..', '..')

export default defineConfig({
  entry: [
    'src/index.ts',
    'src/waitlist.ts',
    'src/waitlist-definition.ts',
    'src/early-access.ts',
    'src/early-access-definition.ts',
    'src/features.ts',
    'src/features-definition.ts',
    'src/people.ts',
    'src/people-definition.ts',
    'src/banners.ts',
    'src/banners-definition.ts',
    'src/feedback.ts',
    'src/feedback-definition.ts',
    'src/client.ts',
    'src/adapters-better-auth.ts',
    'src/adapters-cloudflare-access.ts',
    'src/adapters-convex.ts',
    'src/adapters-drizzle.ts',
    'src/adapters-hono.ts',
    'src/adapters-token.ts',
    'src/providers-captcha.ts',
    'src/providers-email.ts',
    'src/react.ts',
    'src/admin.ts',
    'src/ui.ts',
    'src/cli.ts',
  ],
  format: 'esm',
  platform: 'neutral',
  target: 'node20',
  outDir: 'dist',
  clean: true,
  dts: { eager: true },
  // The private workspace packages are folded into the bundle: what gets
  // published is ONE package, not seven. So is the icon set (lucide-react,
  // tree-shaken to the icons the panel uses): the host installs nothing for it.
  // Real dependencies (better-auth, react) stay external and are installed by
  // the consumer.
  noExternal: [/^@admin-kit\//, /^lucide-react(\/|$)/],
  // `platform: neutral` reads no `module` or `main` field, and lucide-react has
  // no `exports` map, so it has to be told where its ES build is.
  inputOptions: { resolve: { mainFields: ['module', 'main'] } },
  // StyleX is compiled here, once. The JS keeps hashed class names and the
  // matching rules are written to `dist/admin.css`, so a consumer imports a
  // plain stylesheet and needs no StyleX, Babel or PostCSS setup of its own.
  plugins: [
    stylexPlugin({ rootDir: root, fonts: buildFontAssets() }),
    {
      // `admin-kit up` loads its server from `dist/up/`, built by
      // `tsdown.up.config.ts`. Bundling it here would put Hono, Drizzle and
      // `bun:sqlite` into every command of the CLI.
      name: 'admin-kit:up-server',
      resolveId: (id) => (id === './up/server.js' ? { id, external: true } : null),
    },
  ],
  hooks: {
    'build:done': () => {
      mkdirSync(join(here, 'dist'), { recursive: true })
      // Apache-2.0 section 4(a) requires a copy of the licence with every copy of the software.
      copyFileSync(join(root, 'LICENSE'), join(here, 'LICENSE'))
    },
  },
})
