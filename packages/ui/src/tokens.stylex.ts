import * as stylex from '@stylexjs/stylex'

// The Niway design tokens. Light is the default; `@media (prefers-color-scheme:
// dark)` makes the panel follow the visitor's system. `ThemeRoot` can force
// either scheme with `lightScheme` / `darkScheme` below, scoped to the panel.
//
// StyleX hashes every variable name, so none of these can clash with a host's
// own `--background` or `--primary`. Contrast of the text pairs is checked in
// `tokens.test.ts`, which reads the `light` and `dark` palettes below.

const DARK = '@media (prefers-color-scheme: dark)'
const REDUCED_MOTION = '@media (prefers-reduced-motion: reduce)'
const REDUCED_TRANSPARENCY = '@media (prefers-reduced-transparency: reduce)'

const light = {
  surfacePage: '#f1f1f0',
  surfaceCard: '#ffffff',
  surfaceSecondary: '#f6f6f5',
  surfaceQuiet: '#e9e9e8',
  surfaceHover: '#f4f4f3',
  surfaceInverse: '#111111',
  scrim: 'rgb(17 17 17 / 0.34)',

  textPrimary: '#111111',
  textSecondary: '#565656',
  // Icons and decoration only: it is below 4.5:1 on white, so never body text.
  textTertiary: '#8a8a8a',
  textInverse: '#ffffff',
  textAccent: '#111111',

  borderSubtle: '#dededd',
  borderStrong: '#bcbcba',
  borderAccent: '#111111',

  accent: '#111111',
  accentHover: '#333333',
  accentQuiet: '#ebebea',
  accentText: '#ffffff',

  positive: '#1f8f63',
  positiveQuiet: '#e3f3ec',
  positiveText: '#12633f',
  warning: '#b9852a',
  warningQuiet: '#f7eedc',
  warningText: '#73500c',
  danger: '#d6493f',
  dangerQuiet: '#fcebe9',
  dangerText: '#a62a21',
  dangerSolid: '#b3302a',
  dangerSolidHover: '#962620',
  dangerSolidText: '#ffffff',
  neutral: '#565656',
  neutralQuiet: '#ebebea',

  focusRing: '0 0 0 3px rgb(17 17 17 / 0.24)',

  shadowXs: 'inset 0 1px 0 #ffffff, 0 1px 2px rgb(17 17 17 / 0.05)',
  shadowSm: '0 1px 3px rgb(17 17 17 / 0.1)',
  shadowMd: '0 8px 24px rgb(17 17 17 / 0.09)',
  shadowLg: 'inset 0 1px 0 #ffffff, 0 16px 40px rgb(17 17 17 / 0.14)',
  shadowOverlay: 'inset 0 1px 0 #ffffff, 0 32px 80px rgb(17 17 17 / 0.22)',
  // Switch track while off.
  track: '#b4b4b2',

  // Inputs of the accent derivation (see `ThemeRoot`): what the accent is mixed
  // with to make its hover and text colors, and how strong its quiet tint is.
  mixTarget: '#000000',
  quietPercent: '10%',
  // 0 in light, 1 in dark. Lets a branding accent pick a dark-scheme variant.
  darkFlag: '0',

  // Translucent surfaces, painted over the backdrop drawing inside AdminPanel.
  glassCard: 'rgb(255 255 255 / 0.74)',
  glassOverlay: 'rgb(255 255 255 / 0.88)',

  // The backdrop drawing's gradient stops: three gradients of three stops each.
  backdropA: '#ffffff',
  backdropB: '#fbfbfb',
  backdropC: '#eeeeed',
  backdropD: '#cccccc',
  backdropE: '#e6e6e4',
  backdropF: '#f1f1f0',
  backdropG: '#dadad8',
  backdropH: '#ededec',
  backdropI: '#f1f1f0',
}

const dark: typeof light = {
  surfacePage: '#000000',
  surfaceCard: '#131313',
  surfaceSecondary: '#0c0c0c',
  surfaceQuiet: '#242424',
  surfaceHover: '#1d1d1d',
  surfaceInverse: '#f4f4f4',
  scrim: 'rgb(0 0 0 / 0.62)',

  textPrimary: '#f4f4f4',
  textSecondary: '#c2c2c2',
  textTertiary: '#858585',
  textInverse: '#0a0a0a',
  textAccent: '#f4f4f4',

  borderSubtle: 'rgb(255 255 255 / 0.11)',
  borderStrong: 'rgb(255 255 255 / 0.24)',
  borderAccent: '#f4f4f4',

  accent: '#f4f4f4',
  accentHover: '#d9d9d9',
  accentQuiet: 'rgb(255 255 255 / 0.12)',
  accentText: '#0a0a0a',

  positive: '#7fd6ad',
  positiveQuiet: 'rgb(127 214 173 / 0.14)',
  positiveText: '#9be3c1',
  warning: '#e0bd7a',
  warningQuiet: 'rgb(224 189 122 / 0.14)',
  warningText: '#ecd09a',
  danger: '#ff9b90',
  dangerQuiet: 'rgb(255 155 144 / 0.15)',
  dangerText: '#ffb3aa',
  dangerSolid: '#ff9b90',
  dangerSolidHover: '#ffb3aa',
  dangerSolidText: '#0a0a0a',
  neutral: '#c2c2c2',
  neutralQuiet: '#262626',

  focusRing: '0 0 0 3px rgb(255 255 255 / 0.32)',

  shadowXs: 'inset 0 1px 0 rgb(255 255 255 / 0.22)',
  shadowSm: '0 1px 3px rgb(0 0 0 / 0.5)',
  shadowMd: '0 8px 24px rgb(0 0 0 / 0.5)',
  shadowLg: 'inset 0 1px 0 rgb(255 255 255 / 0.3), 0 16px 40px rgb(0 0 0 / 0.6)',
  shadowOverlay: 'inset 0 1px 0 rgb(255 255 255 / 0.34), 0 32px 80px rgb(0 0 0 / 0.7)',
  track: '#4d4d4d',

  mixTarget: '#ffffff',
  quietPercent: '18%',
  darkFlag: '1',

  glassCard: 'rgb(14 14 14 / 0.72)',
  glassOverlay: 'rgb(26 26 26 / 0.86)',

  backdropA: '#4d4d4d',
  backdropB: '#3d3d3d',
  backdropC: '#1c1c1c',
  backdropD: '#4a4a4a',
  backdropE: '#1c1c1c',
  backdropF: '#0b0b0b',
  backdropG: '#262626',
  backdropH: '#0d0d0d',
  backdropI: '#020202',
}

export const color = stylex.defineVars({
  surfacePage: { default: light.surfacePage, [DARK]: dark.surfacePage },
  surfaceCard: { default: light.surfaceCard, [DARK]: dark.surfaceCard },
  surfaceSecondary: { default: light.surfaceSecondary, [DARK]: dark.surfaceSecondary },
  surfaceQuiet: { default: light.surfaceQuiet, [DARK]: dark.surfaceQuiet },
  surfaceHover: { default: light.surfaceHover, [DARK]: dark.surfaceHover },
  surfaceInverse: { default: light.surfaceInverse, [DARK]: dark.surfaceInverse },
  scrim: { default: light.scrim, [DARK]: dark.scrim },

  textPrimary: { default: light.textPrimary, [DARK]: dark.textPrimary },
  textSecondary: { default: light.textSecondary, [DARK]: dark.textSecondary },
  textTertiary: { default: light.textTertiary, [DARK]: dark.textTertiary },
  textInverse: { default: light.textInverse, [DARK]: dark.textInverse },
  textAccent: { default: light.textAccent, [DARK]: dark.textAccent },

  borderSubtle: { default: light.borderSubtle, [DARK]: dark.borderSubtle },
  borderStrong: { default: light.borderStrong, [DARK]: dark.borderStrong },
  borderAccent: { default: light.borderAccent, [DARK]: dark.borderAccent },

  // The branding accent replaces the accent* group at runtime (see ThemeRoot).
  accent: { default: light.accent, [DARK]: dark.accent },
  accentHover: { default: light.accentHover, [DARK]: dark.accentHover },
  accentQuiet: { default: light.accentQuiet, [DARK]: dark.accentQuiet },
  accentText: { default: light.accentText, [DARK]: dark.accentText },

  positive: { default: light.positive, [DARK]: dark.positive },
  positiveQuiet: { default: light.positiveQuiet, [DARK]: dark.positiveQuiet },
  positiveText: { default: light.positiveText, [DARK]: dark.positiveText },
  warning: { default: light.warning, [DARK]: dark.warning },
  warningQuiet: { default: light.warningQuiet, [DARK]: dark.warningQuiet },
  warningText: { default: light.warningText, [DARK]: dark.warningText },
  danger: { default: light.danger, [DARK]: dark.danger },
  dangerQuiet: { default: light.dangerQuiet, [DARK]: dark.dangerQuiet },
  dangerText: { default: light.dangerText, [DARK]: dark.dangerText },
  dangerSolid: { default: light.dangerSolid, [DARK]: dark.dangerSolid },
  dangerSolidHover: { default: light.dangerSolidHover, [DARK]: dark.dangerSolidHover },
  dangerSolidText: { default: light.dangerSolidText, [DARK]: dark.dangerSolidText },
  neutral: { default: light.neutral, [DARK]: dark.neutral },
  neutralQuiet: { default: light.neutralQuiet, [DARK]: dark.neutralQuiet },

  focusRing: { default: light.focusRing, [DARK]: dark.focusRing },

  shadowXs: { default: light.shadowXs, [DARK]: dark.shadowXs },
  shadowSm: { default: light.shadowSm, [DARK]: dark.shadowSm },
  shadowMd: { default: light.shadowMd, [DARK]: dark.shadowMd },
  shadowLg: { default: light.shadowLg, [DARK]: dark.shadowLg },
  shadowOverlay: { default: light.shadowOverlay, [DARK]: dark.shadowOverlay },
  track: { default: light.track, [DARK]: dark.track },

  mixTarget: { default: light.mixTarget, [DARK]: dark.mixTarget },
  quietPercent: { default: light.quietPercent, [DARK]: dark.quietPercent },
  darkFlag: { default: light.darkFlag, [DARK]: dark.darkFlag },

  glassCard: { default: light.glassCard, [DARK]: dark.glassCard },
  glassOverlay: { default: light.glassOverlay, [DARK]: dark.glassOverlay },

  backdropA: { default: light.backdropA, [DARK]: dark.backdropA },
  backdropB: { default: light.backdropB, [DARK]: dark.backdropB },
  backdropC: { default: light.backdropC, [DARK]: dark.backdropC },
  backdropD: { default: light.backdropD, [DARK]: dark.backdropD },
  backdropE: { default: light.backdropE, [DARK]: dark.backdropE },
  backdropF: { default: light.backdropF, [DARK]: dark.backdropF },
  backdropG: { default: light.backdropG, [DARK]: dark.backdropG },
  backdropH: { default: light.backdropH, [DARK]: dark.backdropH },
  backdropI: { default: light.backdropI, [DARK]: dark.backdropI },
})

/** Forces the light scheme on the element it is applied to, whatever the system says. */
export const lightScheme = stylex.createTheme(color, { ...light })

/** Forces the dark scheme on the element it is applied to, whatever the system says. */
export const darkScheme = stylex.createTheme(color, { ...dark })

/**
 * Surfaces switch between opaque and translucent in one step: `AdminPanel`
 * applies `glassSurface`, everything else keeps `solidSurface`. Both refer to
 * the scheme's colors, so they are applied on the same element as the scheme.
 */
export const surface = stylex.defineVars({
  card: color.surfaceCard,
  overlay: color.surfaceCard,
  cardBlur: 'none',
  overlayBlur: 'none',
})

export const solidSurface = stylex.createTheme(surface, {
  card: color.surfaceCard,
  overlay: color.surfaceCard,
  cardBlur: 'none',
  overlayBlur: 'none',
})

export const glassSurface = stylex.createTheme(surface, {
  card: { default: color.glassCard, [REDUCED_TRANSPARENCY]: color.surfaceCard },
  overlay: { default: color.glassOverlay, [REDUCED_TRANSPARENCY]: color.surfaceCard },
  cardBlur: { default: 'blur(32px)', [REDUCED_TRANSPARENCY]: 'none' },
  overlayBlur: { default: 'blur(48px)', [REDUCED_TRANSPARENCY]: 'none' },
})

export const radius = stylex.defineVars({
  xs: '6px',
  sm: '9px',
  md: '12px',
  lg: '18px',
  xl: '24px',
  pill: '999px',
})

// The 2 / 4 / 6 / 8 / 12 / 16 / 20 / 24 / 32 / 40 / 48 / 64 / 80 / 96 scale, plus
// the short names the panel was first built with.
export const space = stylex.defineVars({
  s1: '2px',
  s2: '4px',
  s3: '6px',
  s4: '8px',
  s5: '12px',
  s6: '16px',
  s7: '20px',
  s8: '24px',
  s9: '32px',
  s10: '40px',
  s11: '48px',
  s12: '64px',
  s13: '80px',
  s14: '96px',
  xs: '4px',
  sm: '8px',
  md: '12px',
  lg: '16px',
  xl: '24px',
  xxl: '32px',
})

/**
 * Newsreader for titles, Commissioner for text, Geist Mono for data. The font
 * names are our own: a host that loads its own "Newsreader" can neither replace
 * nor be replaced by ours. The `@font-face` rules live in
 * `packages/admin-kit/build/fonts.ts`; keep the two in sync. The system fonts
 * after them cover the moment before the files load and a blocked request.
 */
export const font = stylex.defineVars({
  core: "'AdminKit Commissioner', Optima, system-ui, sans-serif",
  display: "'AdminKit Newsreader', Georgia, serif",
  mono: "'AdminKit Geist Mono', ui-monospace, Menlo, monospace",
  // Kept for the first version of the panel.
  family: "'AdminKit Commissioner', Optima, system-ui, sans-serif",
})

/** Type scale. Size, line height and tracking of one step share a name. */
export const typeScale = stylex.defineVars({
  title1Size: '38px',
  title1Line: '1.12',
  title1Tracking: '-0.015em',
  title2Size: '27px',
  title2Line: '1.18',
  title2Tracking: '-0.012em',
  title3Size: '22px',
  title3Line: '1.25',
  title3Tracking: '-0.01em',
  bodySize: '16px',
  bodyLine: '1.5',
  bodyTracking: '0em',
  bodySmSize: '16px',
  bodySmLine: '1.5',
  bodySmTracking: '0em',
  captionSize: '15px',
  captionLine: '1.5',
  captionTracking: '0em',
  microSize: '14px',
  microLine: '1.5',
  microTracking: '0em',
})

export const weight = stylex.defineVars({
  regular: '400',
  medium: '500',
  semibold: '600',
})

/** Durations drop to zero for visitors who ask for less motion. */
export const motion = stylex.defineVars({
  instant: { default: '80ms', [REDUCED_MOTION]: '0ms' },
  fast: { default: '140ms', [REDUCED_MOTION]: '0ms' },
  base: { default: '200ms', [REDUCED_MOTION]: '0ms' },
  slow: { default: '280ms', [REDUCED_MOTION]: '0ms' },
  easeOut: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
  easeEntrance: 'cubic-bezier(0.16, 1, 0.3, 1)',
  easeExit: 'cubic-bezier(0.4, 0, 1, 1)',
})

/** Stacking, from the page up. Each popup layer sits above the one before. */
export const layer = stylex.defineConsts({
  toolbar: 40,
  drawer: 55,
  dialog: 60,
  popover: 70,
  toast: 80,
  tooltip: 90,
})
