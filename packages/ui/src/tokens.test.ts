import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

// The palettes are plain object literals at the top of the StyleX file. StyleX
// cannot export them, so the test reads the source.
const source = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), 'tokens.stylex.ts'),
  'utf8',
)

function palette(name: string): Record<string, string> {
  const block = new RegExp(`const ${name}[^=]*= \\{([\\s\\S]*?)\\n\\}`).exec(source)?.[1] ?? ''
  const values: Record<string, string> = {}
  for (const [, key, value] of block.matchAll(/^\s+(\w+): '([^']*)',?$/gm)) {
    if (key && value !== undefined) values[key] = value
  }
  return values
}

const light = palette('light')
const dark = palette('dark')

function rgba(value: string, backdrop?: [number, number, number]): [number, number, number] {
  const hex = /^#([0-9a-f]{6})$/i.exec(value)?.[1]
  if (hex)
    return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number]
  const fn = /^rgb\((\d+) (\d+) (\d+)(?: \/ ([\d.]+))?\)$/.exec(value)
  if (!fn) throw new Error(`Cannot read the color ${value}`)
  const alpha = fn[4] === undefined ? 1 : Number(fn[4])
  const channels = [Number(fn[1]), Number(fn[2]), Number(fn[3])]
  return channels.map((c, i) => Math.round(c * alpha + (backdrop?.[i] ?? 255) * (1 - alpha))) as [
    number,
    number,
    number,
  ]
}

function luminance([r, g, b]: [number, number, number]) {
  const [lr = 0, lg = 0, lb = 0] = [r, g, b].map((c) => {
    const s = c / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
}

function contrast(
  colors: Record<string, string>,
  foreground: string,
  background: string,
  over = 'surfaceCard',
) {
  const base = rgba(colors[over]!)
  const a = luminance(rgba(colors[foreground]!, base))
  const b = luminance(rgba(colors[background]!, base))
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

const schemes = { light, dark }

describe('palettes', () => {
  it('define the same tokens for both schemes', () => {
    expect(Object.keys(dark).toSorted()).toEqual(Object.keys(light).toSorted())
    expect(Object.keys(light).length).toBeGreaterThan(40)
  })
})

describe.each(Object.entries(schemes))('WCAG AA text contrast, %s scheme', (_, scheme) => {
  it.each(['surfacePage', 'surfaceCard', 'surfaceSecondary', 'surfaceQuiet'])(
    'primary and secondary text are readable on %s',
    (surface) => {
      expect(contrast(scheme, 'textPrimary', surface)).toBeGreaterThanOrEqual(4.5)
      expect(contrast(scheme, 'textSecondary', surface)).toBeGreaterThanOrEqual(4.5)
    },
  )

  it.each([
    ['positiveText', 'positiveQuiet'],
    ['warningText', 'warningQuiet'],
    ['dangerText', 'dangerQuiet'],
    ['neutral', 'neutralQuiet'],
    ['textAccent', 'accentQuiet'],
    ['textAccent', 'surfaceCard'],
    ['accentText', 'accent'],
  ])('%s on %s', (foreground, background) => {
    expect(contrast(scheme, foreground, background)).toBeGreaterThanOrEqual(4.5)
  })

  it('white text on the solid danger button, resting and hovered', () => {
    expect(contrast(scheme, 'accentText', 'dangerSolid')).toBeGreaterThanOrEqual(4.5)
    expect(contrast(scheme, 'accentText', 'dangerSolidHover')).toBeGreaterThanOrEqual(4.5)
  })
})
