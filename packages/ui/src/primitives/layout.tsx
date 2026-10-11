import * as stylex from '@stylexjs/stylex'
import type { ComponentProps, ReactNode } from 'react'
import { color, font, radius, space } from '../tokens.stylex'

const styles = stylex.create({
  stack: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  cluster: {
    display: 'flex',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    minWidth: 0,
  },
  gapXs: { gap: space.xs },
  gapSm: { gap: space.sm },
  gapMd: { gap: space.md },
  gapLg: { gap: space.lg },
  gapXl: { gap: space.xl },
  between: { justifyContent: 'space-between' },
  end: { justifyContent: 'flex-end' },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
    gap: space.md,
  },
  page: {
    boxSizing: 'border-box',
    minHeight: '100%',
    padding: space.xl,
    backgroundColor: color.bg,
    '@media (max-width: 640px)': { padding: space.lg },
  },
  padded: { padding: space.lg },
  logo: { width: 32, height: 32, objectFit: 'contain', borderRadius: radius.sm },
  tile: {
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    gap: space.xs,
    padding: space.lg,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: color.border,
    borderRadius: radius.lg,
    backgroundColor: color.surface,
  },
  tileLabel: {
    fontSize: font.xs,
    color: color.textMuted,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
  },
  tileValue: { fontSize: font.xxl, fontWeight: 600, lineHeight: 1.1 },
})

type Gap = 'xs' | 'sm' | 'md' | 'lg' | 'xl'
const gaps = {
  xs: styles.gapXs,
  sm: styles.gapSm,
  md: styles.gapMd,
  lg: styles.gapLg,
  xl: styles.gapXl,
}

type Plain = Omit<ComponentProps<'div'>, 'className' | 'style'>

/** Children one under the other. */
export function Stack({
  gap = 'md',
  children,
  ...rest
}: { gap?: Gap; children: ReactNode } & Plain) {
  return (
    <div {...rest} {...stylex.props(styles.stack, gaps[gap])}>
      {children}
    </div>
  )
}

/** Children side by side, wrapping onto the next line when they do not fit. */
export function Cluster({
  gap = 'sm',
  justify,
  children,
  ...rest
}: { gap?: Gap; justify?: 'between' | 'end'; children: ReactNode } & Plain) {
  return (
    <div {...rest} {...stylex.props(styles.cluster, gaps[gap], justify && styles[justify])}>
      {children}
    </div>
  )
}

/** Equal tiles that fill the row and wrap by width. */
export function Grid({ children, ...rest }: { children: ReactNode } & Plain) {
  return (
    <div {...rest} {...stylex.props(styles.grid)}>
      {children}
    </div>
  )
}

/** The panel's outer frame: the page background and its padding. */
export function Page({ children, ...rest }: { children: ReactNode } & Plain) {
  return (
    <div {...rest} {...stylex.props(styles.page)}>
      {children}
    </div>
  )
}

/** Inner padding for a `Card`. */
export function Padded({ children, ...rest }: { children: ReactNode } & Plain) {
  return (
    <div {...rest} {...stylex.props(styles.padded)}>
      {children}
    </div>
  )
}

export function Logo({ src }: { src: string }) {
  return <img src={src} alt="" {...stylex.props(styles.logo)} />
}

export function StatTile({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div {...stylex.props(styles.tile)}>
      <span {...stylex.props(styles.tileLabel)}>{label}</span>
      <span {...stylex.props(styles.tileValue)}>{value}</span>
    </div>
  )
}
