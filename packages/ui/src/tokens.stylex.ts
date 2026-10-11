import * as stylex from '@stylexjs/stylex'

// Design tokens. Light is the default; dark follows the visitor's system
// setting. The panel has no theme switch of its own: it is a static product.
// StyleX hashes every variable name, so none of these can clash with the
// host's `--background` or `--primary`.

const DARK = '@media (prefers-color-scheme: dark)'

export const color = stylex.defineVars({
  bg: { default: '#f5f6f8', [DARK]: '#0b0c0f' },
  surface: { default: '#ffffff', [DARK]: '#14161a' },
  surfaceMuted: { default: '#eff1f4', [DARK]: '#1b1e24' },
  surfaceHover: { default: '#e8eaee', [DARK]: '#222630' },
  border: { default: '#e0e3e8', [DARK]: '#2a2e37' },
  borderStrong: { default: '#c4c8d0', [DARK]: '#3d424e' },
  text: { default: '#14161a', [DARK]: '#eceef2' },
  textMuted: { default: '#566070', [DARK]: '#9aa2b1' },
  // The branding accent replaces these two at runtime (see ThemeRoot).
  accent: { default: '#4f46e5', [DARK]: '#8b84f5' },
  accentText: { default: '#ffffff', [DARK]: '#0b0c0f' },
  danger: { default: '#c4261d', [DARK]: '#f87971' },
  success: { default: '#17794a', [DARK]: '#4cd08a' },
  warning: { default: '#9a5b00', [DARK]: '#f0b84a' },
  overlay: { default: 'rgb(10 12 16 / 0.45)', [DARK]: 'rgb(0 0 0 / 0.65)' },
  shadow: { default: 'rgb(16 24 40 / 0.14)', [DARK]: 'rgb(0 0 0 / 0.5)' },
})

export const radius = stylex.defineVars({
  sm: '6px',
  md: '8px',
  lg: '12px',
  pill: '999px',
})

export const space = stylex.defineVars({
  xs: '4px',
  sm: '8px',
  md: '12px',
  lg: '16px',
  xl: '24px',
  xxl: '32px',
})

export const font = stylex.defineVars({
  family:
    "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, 'Noto Sans', sans-serif",
  mono: "ui-monospace, SFMono-Regular, Menlo, Consolas, 'Liberation Mono', monospace",
  xs: '12px',
  sm: '13px',
  md: '14px',
  lg: '16px',
  xl: '20px',
  xxl: '24px',
})
