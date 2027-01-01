import * as stylex from '@stylexjs/stylex'
import { createContext, useContext, useState, type ReactNode } from 'react'
import {
  color,
  darkScheme,
  font,
  glassSurface,
  lightScheme,
  solidSurface,
  typeScale,
  weight,
} from './tokens.stylex'

const styles = stylex.create({
  root: {
    boxSizing: 'border-box',
    color: color.textPrimary,
    fontFamily: font.core,
    fontSize: typeScale.bodySmSize,
    fontWeight: weight.regular,
    lineHeight: typeScale.bodySmLine,
    letterSpacing: typeScale.bodySmTracking,
    fontOpticalSizing: 'auto',
    fontVariationSettings: "'FLAR' 100",
    WebkitTextSizeAdjust: '100%',
    WebkitFontSmoothing: 'antialiased',
    MozOsxFontSmoothing: 'grayscale',
    textAlign: 'start',
  },
  system: { colorScheme: 'light dark' },
  light: { colorScheme: 'light' },
  dark: { colorScheme: 'dark' },
  // Branding is the only runtime styling. It sets the accent variables inline on
  // the root, so every primitive picks them up and nothing else changes. The
  // accent drives the rest (see `deriveAccent`); the derived values refer to
  // the root's own `mixTarget`, `quietPercent` and `surfaceCard`, so they follow
  // the scheme in force without a second pass.
  brand: (values: AccentValues) => ({
    [color.accent]: values.accent,
    [color.accentText]: values.accentText,
    [color.accentHover]: values.accentHover,
    [color.accentQuiet]: values.accentQuiet,
    [color.textAccent]: values.textAccent,
    [color.borderAccent]: values.accent,
    [color.focusRing]: values.focusRing,
  }),
})

const SAFE_COLOR =
  /^(#[0-9a-f]{3,8}|[a-z]{3,20}|(?:rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\([0-9a-z%.,/\s+-]*\))$/i

/** Whether `value` is a plain CSS color the panel is willing to put in a style. */
export function isSafeColor(value: string | undefined): value is string {
  return value !== undefined && SAFE_COLOR.test(value.trim())
}

type RGB = [number, number, number]

function parseHex(accent: string): RGB | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(accent.trim())?.[1]
  if (!hex) return null
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as RGB
}

function luminanceOf([r, g, b]: RGB): number {
  const [lr = 0, lg = 0, lb = 0] = [r, g, b].map((value) => {
    const channel = value / 255
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
}

const TEXT_ON_LIGHT = '#111111'
const TEXT_ON_DARK = '#ffffff'
const DARK_TEXT_LUMINANCE = luminanceOf([0x11, 0x11, 0x11])

/**
 * `#111111` or white, whichever contrasts better with `accent`. Anything but a
 * hex color gets white: its luminance cannot be measured here.
 */
export function readableOn(accent: string): string {
  const rgb = parseHex(accent)
  if (!rgb) return TEXT_ON_DARK
  const luminance = luminanceOf(rgb)
  const againstWhite = 1.05 / (luminance + 0.05)
  const againstDark = (luminance + 0.05) / (DARK_TEXT_LUMINANCE + 0.05)
  return againstDark > againstWhite ? TEXT_ON_LIGHT : TEXT_ON_DARK
}

// `darkFlag` is 0 in light and 1 in dark: it picks the substitute in dark only,
// with no media query, so it also works when the scheme is forced.
const pick = (inDark: string, inLight: string) =>
  `color-mix(in srgb, ${inDark} calc(${color.darkFlag} * 100%), ${inLight})`

/** In the dark scheme an accent this dark would vanish into the page. */
const DARK_ACCENT_FLOOR = 0.03
const DARK_ACCENT_FALLBACK = '#f4f4f4'

type AccentValues = {
  accent: string
  accentText: string
  accentHover: string
  accentQuiet: string
  textAccent: string
  focusRing: string
}

/**
 * Everything the panel needs from one accent: its text color, hover, quiet
 * tint, link color and focus ring. The mixes are CSS (`color-mix`), so they
 * react to the scheme the root is in: `mixTarget` is black in light and white
 * in dark, `quietPercent` is 10% and 18%.
 */
export function deriveAccent(accent: string): AccentValues {
  const rgb = parseHex(accent)
  const tooDarkForDark = rgb !== null && luminanceOf(rgb) < DARK_ACCENT_FLOOR
  const base = tooDarkForDark ? pick(DARK_ACCENT_FALLBACK, accent) : accent
  const text = tooDarkForDark
    ? pick(readableOn(DARK_ACCENT_FALLBACK), readableOn(accent))
    : readableOn(accent)
  // The derived values read the accent back from the root, where it is set.
  const own = color.accent
  return {
    accent: base,
    accentText: text,
    accentHover: `color-mix(in oklch, ${own} 86%, ${color.mixTarget})`,
    accentQuiet: `color-mix(in oklch, ${own} ${color.quietPercent}, ${color.surfaceCard})`,
    textAccent: `color-mix(in oklch, ${own} 72%, ${color.mixTarget})`,
    focusRing: `0 0 0 3px color-mix(in srgb, ${own} 30%, transparent)`,
  }
}

const PortalContext = createContext<HTMLElement | null>(null)
const InsidePortalRootContext = createContext(false)

/**
 * Where popups render. Portals go inside the themed root, not `document.body`,
 * so a dialog keeps the branding and the tokens of the panel it belongs to.
 */
export function usePortalContainer() {
  return useContext(PortalContext)
}

/**
 * Whether this is inside a `ThemeRoot`. A component that portals can tell "the
 * root is still mounting" apart from "there is no root here".
 */
export function useInsidePortalRoot() {
  return useContext(InsidePortalRootContext)
}

export type ThemeMode = 'system' | 'light' | 'dark'

/** Whether surfaces inside the root are opaque or translucent. */
export type SurfaceMode = 'solid' | 'glass'

export type ThemeRootProps = {
  /** A CSS color. Anything else is ignored. */
  accent?: string
  /**
   * `system` follows the visitor's `prefers-color-scheme`; `light` and `dark`
   * force a scheme for this panel only. Nothing outside the root is touched.
   */
  theme?: ThemeMode
  /** `glass` is for `AdminPanel`; everything else stays opaque. */
  surface?: SurfaceMode
  children: ReactNode
}

export function ThemeRoot({
  accent,
  theme = 'system',
  surface = 'solid',
  children,
}: ThemeRootProps) {
  const [node, setNode] = useState<HTMLElement | null>(null)
  const valid = isSafeColor(accent) ? accent.trim() : null
  const mode: ThemeMode = theme === 'light' || theme === 'dark' ? theme : 'system'
  return (
    <PortalContext.Provider value={node}>
      <InsidePortalRootContext.Provider value={true}>
        <div
          ref={setNode}
          data-admin-kit=""
          data-theme={mode}
          {...stylex.props(
            styles.root,
            styles[mode],
            mode === 'light' && lightScheme,
            mode === 'dark' && darkScheme,
            surface === 'glass' ? glassSurface : solidSurface,
            valid ? styles.brand(deriveAccent(valid)) : null,
          )}
        >
          {children}
        </div>
      </InsidePortalRootContext.Provider>
    </PortalContext.Provider>
  )
}
