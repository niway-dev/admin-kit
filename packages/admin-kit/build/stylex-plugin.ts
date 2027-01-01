import { transformAsync } from '@babel/core'
import syntaxJsx from '@babel/plugin-syntax-jsx'
import syntaxTypescript from '@babel/plugin-syntax-typescript'
import stylexBabelPlugin from '@stylexjs/babel-plugin'
import { transform as minifyCss } from 'lightningcss'
import type { Rolldown } from 'tsdown'
import type { FontAssets } from './fonts.ts'

/** The CSS file the panel ships as `niway-admin-kit/admin.css`. */
export const STYLESHEET = 'admin.css'

/**
 * Every class the kit emits starts with this. A host that also uses StyleX
 * hashes with the default `x` prefix, so the two never share a class name.
 */
export const CLASS_PREFIX = 'ak-'

export type StylexPluginOptions = {
  /**
   * Root the file paths are hashed against. Variable and class names depend on
   * it, so it must be the same for the build and for the tests.
   */
  rootDir: string
  /** Emit `STYLESHEET` into the bundle. Tests transform the code and skip the CSS. */
  emitCss?: boolean
  /**
   * Self-hosted fonts. Their `@font-face` rules go first in the stylesheet and
   * the files are emitted next to it, so the relative URLs resolve for a consumer.
   */
  fonts?: FontAssets
}

type Rule = Parameters<typeof stylexBabelPlugin.processStylexRules>[0][number]

const SOURCE_FILE = /\.[cm]?[jt]sx?$/
const STYLEX_IMPORT = /['"]@stylexjs\/stylex['"]/

/** Whether a module has to go through `compileStylex`. */
export const usesStylex = (code: string) => STYLEX_IMPORT.test(code)

/**
 * The one StyleX compile. The build, Vitest and `bun test` all run it, so they
 * produce the same class and variable names.
 */
export function compileStylex(code: string, file: string, rootDir: string) {
  return transformAsync(code, {
    babelrc: false,
    configFile: false,
    filename: file,
    plugins: [
      [syntaxTypescript, { isTSX: true }],
      syntaxJsx,
      [
        stylexBabelPlugin,
        {
          // `dev: false` and `runtimeInjection: false` are one decision:
          // class names are the short hashed form and no style is injected
          // at runtime, so the stylesheet is the only source of CSS.
          dev: false,
          runtimeInjection: false,
          classNamePrefix: CLASS_PREFIX,
          importSources: ['@stylexjs/stylex'],
          treeshakeCompensation: true,
          unstable_moduleResolution: { type: 'commonJS', rootDir },
        },
      ],
    ],
    caller: { name: 'admin-kit:stylex', supportsStaticESM: true },
    sourceMaps: true,
  })
}

/**
 * Compiles StyleX at build time, with the Babel plugin directly. The plugin
 * turns `stylex.create` into plain class names and hands back the CSS rules;
 * this collects them from every module and writes one stylesheet.
 *
 * It replaces `@stylexjs/unplugin` on purpose: that one discovers StyleX
 * packages from `process.cwd()` and shares rules through a global, which makes
 * the output depend on where the build was started. Here the same settings are
 * used for every module, so a class name in the JS always matches the CSS.
 */
export function stylexPlugin({
  rootDir,
  emitCss = true,
  fonts,
}: StylexPluginOptions): Rolldown.Plugin {
  const rulesByFile = new Map<string, Rule[]>()

  // `enforce` is a Vite option (vitest uses it); Rolldown ignores it.
  const plugin: Rolldown.Plugin & { enforce: 'pre' } = {
    name: 'admin-kit:stylex',
    enforce: 'pre',

    buildStart() {
      rulesByFile.clear()
    },

    async transform(code, id) {
      const file = id.split('?')[0]!
      if (!SOURCE_FILE.test(file) || file.includes('/node_modules/')) return null
      if (!usesStylex(code)) return null

      const result = await compileStylex(code, file, rootDir)
      if (!result?.code) return null

      const rules = (result.metadata as { stylex?: Rule[] }).stylex ?? []
      if (rules.length > 0) rulesByFile.set(file, rules)
      else rulesByFile.delete(file)
      return { code: result.code, map: result.map ?? null }
    },

    generateBundle() {
      if (!emitCss) return
      for (const file of fonts?.files ?? []) {
        this.emitFile({ type: 'asset', fileName: file.fileName, source: file.source })
      }
      this.emitFile({
        type: 'asset',
        fileName: STYLESHEET,
        source: buildStylesheet(rulesByFile, fonts?.css ?? ''),
      })
    },
  }
  return plugin
}

function buildStylesheet(rulesByFile: Map<string, Rule[]>, prelude: string): string {
  // A stable order keeps the file identical between builds, which keeps the
  // diff of a published version readable.
  const rules = [...rulesByFile.entries()]
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .flatMap(([, fileRules]) => fileRules)
  const css = stylexBabelPlugin.processStylexRules(rules, { useLayers: false })
  const { code } = minifyCss({
    filename: STYLESHEET,
    code: Buffer.from(prelude + css),
    minify: true,
    // Evergreen browsers from the last two years: the panel is a new product.
    targets: { chrome: 111 << 16, safari: (16 << 16) | (4 << 8), firefox: 113 << 16 },
  })
  return code.toString()
}
