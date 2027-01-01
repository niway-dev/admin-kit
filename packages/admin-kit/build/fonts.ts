import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

/**
 * Newsreader, Commissioner and Geist Mono (SIL OFL 1.1), self-hosted. The panel
 * never calls Google Fonts or any CDN: the woff2 files ship inside the package,
 * next to `admin.css`, and the stylesheet points at them with relative URLs,
 * which every bundler resolves from the stylesheet's own location.
 */

/**
 * The families are registered under names of our own, so a host page that loads
 * its own "Newsreader", "Commissioner" or "Geist Mono" (another version,
 * another subset) can never replace ours or be replaced by it. Keep in sync with
 * `font` in `packages/ui/src/tokens.stylex.ts`.
 */
export const FONT_FAMILIES = {
  display: 'AdminKit Newsreader',
  core: 'AdminKit Commissioner',
  mono: 'AdminKit Geist Mono',
} as const

/** Latin and Latin Extended cover English, Spanish and the other Western languages. */
const SUBSETS = ['latin', 'latin-ext'] as const

type Source = { pkg: string; family: string; css: string; axis: string }

const SOURCES: readonly Source[] = [
  {
    pkg: '@fontsource-variable/newsreader',
    family: FONT_FAMILIES.display,
    css: 'opsz.css',
    axis: 'opsz',
  },
  {
    pkg: '@fontsource-variable/commissioner',
    family: FONT_FAMILIES.core,
    css: 'flar.css',
    axis: 'flar',
  },
  {
    pkg: '@fontsource-variable/geist-mono',
    family: FONT_FAMILIES.mono,
    css: 'wght.css',
    axis: 'wght',
  },
]

export type FontAssets = {
  /** `@font-face` rules, ready to put in front of the stylesheet. */
  css: string
  /** Files to emit, by path relative to the stylesheet. */
  files: { fileName: string; source: Uint8Array | string }[]
}

const FACE = /@font-face\s*\{[^}]*\}/g

export function buildFontAssets(): FontAssets {
  const require = createRequire(import.meta.url)
  const css: string[] = []
  const files: FontAssets['files'] = []

  for (const { pkg, family, css: cssFile, axis } of SOURCES) {
    const name = pkg.split('/')[1]!
    const root = dirname(require.resolve(`${pkg}/package.json`))
    const source = readFileSync(join(root, cssFile), 'utf8')
    for (const [face] of source.matchAll(FACE)) {
      const file = /url\(\.\/files\/([^)]+\.woff2)\)/.exec(face)?.[1]
      if (!file) continue
      // Compare the whole name: `latin` is a prefix of `latin-ext`.
      const subset = SUBSETS.find((s) => file === `${name}-${s}-${axis}-normal.woff2`)
      if (!subset) continue
      files.push({ fileName: `fonts/${file}`, source: readFileSync(join(root, 'files', file)) })
      css.push(
        face
          .replace(/font-family:[^;]+;/, `font-family:'${family}';`)
          .replace(/url\(\.\/files\//, 'url(./fonts/')
          .replace("format('woff2-variations')", "format('woff2')"),
      )
    }
    files.push({
      fileName: `fonts/${name}.LICENSE`,
      source: readFileSync(join(root, 'LICENSE'), 'utf8'),
    })
  }
  if (css.length !== SOURCES.length * SUBSETS.length) {
    throw new Error(`Expected ${SOURCES.length * SUBSETS.length} font faces, found ${css.length}`)
  }
  return { css: css.join('\n'), files }
}
