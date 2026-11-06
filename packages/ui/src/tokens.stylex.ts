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

const light = {
  surfacePage: '#ffffff',
  surfaceCard: '#ffffff',
  surfaceSecondary: '#f5f5f7',
  surfaceQuiet: '#f2f2f2',
  surfaceHover: '#f2f2f2',
  surfaceInverse: '#111111',
  scrim: 'rgb(17 17 17 / 0.32)',

  textPrimary: '#111111',
  textSecondary: '#6e6e73',
  // Icons and decoration only: it is below 4.5:1 on white, so never body text.
  textTertiary: '#8e8e93',
  textInverse: '#ffffff',
  textAccent: '#6c2bff',

  borderSubtle: '#e5e5e5',
  borderStrong: '#d2d2d7',
  borderAccent: '#6c2bff',

  accent: '#6c2bff',
  accentHover: '#5a1fe0',
  accentQuiet: '#f4efff',
  accentText: '#ffffff',

  positive: '#0bae7b',
  positiveQuiet: '#e7faf3',
  positiveText: '#067a55',
  warning: '#d98a00',
  warningQuiet: '#fff6e5',
  warningText: '#8a5a00',
  danger: '#e5484d',
  dangerQuiet: '#ffefef',
  dangerText: '#c62a2f',
  dangerSolid: '#c62a2f',
  dangerSolidHover: '#a52226',
  neutral: '#6e6e73',
  neutralQuiet: '#f2f2f2',

  focusRing: '0 0 0 3px rgb(108 43 255 / 0.2)',

  shadowXs: '0 1px 2px rgb(17 17 17 / 0.04)',
  shadowSm: '0 1px 3px rgb(17 17 17 / 0.06), 0 1px 1px rgb(17 17 17 / 0.03)',
  shadowMd: '0 4px 16px rgb(17 17 17 / 0.07)',
  shadowLg: '0 12px 32px rgb(17 17 17 / 0.1), 0 2px 6px rgb(17 17 17 / 0.04)',
  shadowOverlay: '0 24px 64px rgb(17 17 17 / 0.14), 0 2px 8px rgb(17 17 17 / 0.06)',
  // Switch track while off.
  track: '#d2d2d7',

  // Inputs of the accent derivation (see `ThemeRoot`): what the accent is mixed
  // with to make its hover and text colors, and how strong its quiet tint is.
  mixTarget: '#000000',
  quietPercent: '10%',
  // 0 in light, 1 in dark. Lets a branding accent pick a dark-scheme variant.
  darkFlag: '0',
}

const dark: typeof light = {
  surfacePage: '#0b0b0d',
  surfaceCard: '#151518',
  surfaceSecondary: '#111114',
  surfaceQuiet: '#1c1c20',
  surfaceHover: '#1c1c20',
  surfaceInverse: '#f4f4f6',
  scrim: 'rgb(0 0 0 / 0.6)',

  textPrimary: '#f4f4f6',
  textSecondary: '#a1a1aa',
  textTertiary: '#7c7c86',
  textInverse: '#0b0b0d',
  textAccent: '#a98bff',

  borderSubtle: 'rgb(255 255 255 / 0.08)',
  borderStrong: 'rgb(255 255 255 / 0.14)',
  borderAccent: '#6c2bff',

  accent: '#6c2bff',
  accentHover: 'color-mix(in oklch, #6c2bff 86%, white)',
  accentQuiet: 'rgb(108 43 255 / 0.18)',
  accentText: '#ffffff',

  positive: '#34e0a8',
  positiveQuiet: 'rgb(22 211 151 / 0.14)',
  positiveText: '#34e0a8',
  warning: '#ffc04d',
  warningQuiet: 'rgb(255 176 32 / 0.14)',
  warningText: '#ffc04d',
  danger: '#ff6b70',
  dangerQuiet: 'rgb(229 72 77 / 0.16)',
  dangerText: '#ff6b70',
  dangerSolid: '#c62a2f',
  dangerSolidHover: '#b3262b',
  neutral: '#a1a1aa',
  neutralQuiet: '#1c1c20',

  focusRing: '0 0 0 3px rgb(108 43 255 / 0.2)',

  shadowXs: 'none',
  shadowSm: '0 1px 2px rgb(0 0 0 / 0.4)',
  shadowMd: '0 4px 16px rgb(0 0 0 / 0.4)',
  shadowLg: '0 12px 32px rgb(0 0 0 / 0.5), 0 2px 6px rgb(0 0 0 / 0.3)',
  shadowOverlay: '0 24px 64px rgb(0 0 0 / 0.6), 0 2px 8px rgb(0 0 0 / 0.4)',
  track: '#3a3a40',

  mixTarget: '#ffffff',
  quietPercent: '18%',
  darkFlag: '1',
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
})

/** Forces the light scheme on the element it is applied to, whatever the system says. */
export const lightScheme = stylex.createTheme(color, { ...light })

/** Forces the dark scheme on the element it is applied to, whatever the system says. */
export const darkScheme = stylex.createTheme(color, { ...dark })

export const radius = stylex.defineVars({
  xs: '4px',
  sm: '6px',
  md: '8px',
  lg: '12px',
  xl: '16px',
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
 * The font names are our own: a host that loads its own "Geist" can neither
 * replace nor be replaced by ours. The `@font-face` rules live in
 * `packages/admin-kit/build/fonts.ts`; keep the two in sync. The system fonts
 * after them cover the moment before the files load and a blocked request.
 */
export const font = stylex.defineVars({
  core: "'AdminKit Geist', 'SF Pro Text', -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif",
  display:
    "'AdminKit Geist', 'SF Pro Display', -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif",
  mono: "'AdminKit Geist Mono', 'SF Mono', ui-monospace, Menlo, monospace",
  // Kept for the first version of the panel.
  family:
    "'AdminKit Geist', 'SF Pro Text', -apple-system, BlinkMacSystemFont, 'Helvetica Neue', sans-serif",
})

/** Type scale. Size, line height and tracking of one step share a name. */
export const typeScale = stylex.defineVars({
  title1Size: '26px',
  title1Line: '1.18',
  title1Tracking: '-0.016em',
  title2Size: '20px',
  title2Line: '1.25',
  title2Tracking: '-0.012em',
  title3Size: '17px',
  title3Line: '1.35',
  title3Tracking: '-0.008em',
  bodySize: '15px',
  bodyLine: '1.55',
  bodyTracking: '-0.003em',
  bodySmSize: '14px',
  bodySmLine: '1.5',
  bodySmTracking: '0em',
  captionSize: '13px',
  captionLine: '1.45',
  captionTracking: '0em',
  microSize: '11px',
  microLine: '1.3',
  microTracking: '0.06em',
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
