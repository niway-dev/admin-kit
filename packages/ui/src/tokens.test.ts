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

function ratio(a: [number, number, number], b: [number, number, number]) {
  const one = luminance(a)
  const two = luminance(b)
  return (Math.max(one, two) + 0.05) / (Math.min(one, two) + 0.05)
}

function contrast(
  colors: Record<string, string>,
  foreground: string,
  background: string,
  over = 'surfaceCard',
) {
  const base = rgba(colors[over]!)
  return ratio(rgba(colors[foreground]!, base), rgba(colors[background]!, base))
}

/** The backdrop stops, lightest and darkest first, for the scheme. */
function backdropExtremes(colors: Record<string, string>) {
  const keys = Object.keys(colors).filter((key) => key.startsWith('backdrop'))
  const sorted = keys.toSorted((a, b) => luminance(rgba(colors[a]!)) - luminance(rgba(colors[b]!)))
  return { darkest: sorted[0]!, lightest: sorted[sorted.length - 1]! }
}

function glassContrast(
  colors: Record<string, string>,
  foreground: string,
  glass: string,
  stop: string,
  tint?: string,
) {
  const backdrop = rgba(colors[stop]!)
  let surface = rgba(colors[glass]!, backdrop)
  if (tint) surface = rgba(colors[tint]!, surface)
  return ratio(rgba(colors[foreground]!, surface), surface)
}

const schemes = { light, dark }
const backdropStops = Object.keys(light).filter((key) => key.startsWith('backdrop'))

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

  it('dangerSolidText on the solid danger button, resting and hovered', () => {
    expect(contrast(scheme, 'dangerSolidText', 'dangerSolid')).toBeGreaterThanOrEqual(4.5)
    expect(contrast(scheme, 'dangerSolidText', 'dangerSolidHover')).toBeGreaterThanOrEqual(4.5)
  })

  it('primary and secondary text are readable on every backdrop stop', () => {
    expect(backdropStops.length).toBe(9)
    for (const stop of backdropStops) {
      expect(contrast(scheme, 'textPrimary', stop), stop).toBeGreaterThanOrEqual(4.5)
      expect(contrast(scheme, 'textSecondary', stop), stop).toBeGreaterThanOrEqual(4.5)
    }
  })

  it.each(['glassCard', 'glassOverlay'])(
    'primary and secondary text are readable on %s over the backdrop',
    (glass) => {
      const { darkest, lightest } = backdropExtremes(scheme)
      for (const stop of [darkest, lightest]) {
        expect(glassContrast(scheme, 'textPrimary', glass, stop), stop).toBeGreaterThanOrEqual(4.5)
        expect(glassContrast(scheme, 'textSecondary', glass, stop), stop).toBeGreaterThanOrEqual(
          4.5,
        )
      }
    },
  )

  it.each(['glassCard', 'glassOverlay'])(
    'selected rows (accentQuiet) over %s stay readable',
    (glass) => {
      const { darkest, lightest } = backdropExtremes(scheme)
      for (const stop of [darkest, lightest]) {
        for (const foreground of ['textPrimary', 'textSecondary', 'textAccent']) {
          expect(
            glassContrast(scheme, foreground, glass, stop, 'accentQuiet'),
            `${foreground} over accentQuiet on ${stop}`,
          ).toBeGreaterThanOrEqual(4.5)
        }
      }
    },
  )

  it.each(['glassCard', 'glassOverlay'])(
    'status text on its quiet tint over %s stays readable',
    (glass) => {
      const { darkest, lightest } = backdropExtremes(scheme)
      const pairs = [
        ['positiveText', 'positiveQuiet'],
        ['warningText', 'warningQuiet'],
        ['dangerText', 'dangerQuiet'],
        ['neutral', 'neutralQuiet'],
      ] as const
      for (const stop of [darkest, lightest]) {
        for (const [foreground, tint] of pairs) {
          expect(
            glassContrast(scheme, foreground, glass, stop, tint),
            `${foreground} on ${tint} over ${stop}`,
          ).toBeGreaterThanOrEqual(4.5)
        }
      }
    },
  )
})
